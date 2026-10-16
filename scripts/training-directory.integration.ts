/** Run via an esbuild bundle. Clones source rows into an isolated temporary schema; always drops it. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const apiRequire = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const dbRequire = createRequire(process.cwd() + "/lib/db/package.json");
const express = apiRequire("express");
const { Client } = dbRequire("pg");
async function main() {
  const originalUrl = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  if (!originalUrl) throw new Error("A workspace database is required");
  const admin = new Client({ connectionString: originalUrl });
  await admin.connect();
  const schema = `training_directory_test_${process.pid}`;
  let pool: any;
  let server: any;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    const tables = [
      "employees",
      "hrms_departments",
      "hrms_courses",
      "hrms_training_sessions",
      "hrms_training_records",
      "hrms_training_targets",
      "hrms_training_documents",
    ];
    for (const table of tables) {
      await admin.query(
        `CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`,
      );
      await admin.query(
        `INSERT INTO ${schema}.${table} SELECT * FROM public.${table}`,
      );
      if (table !== "hrms_training_documents") {
        const { rows } = await admin.query(
          `SELECT coalesce(max(id),0)+1 AS next FROM ${schema}.${table}`,
        );
        await admin.query(
          `CREATE SEQUENCE ${schema}.${table}_test_id START ${rows[0].next}`,
        );
        await admin.query(
          `ALTER TABLE ${schema}.${table} ALTER COLUMN id SET DEFAULT nextval('${schema}.${table}_test_id')`,
        );
      }
    }
    await admin.query(
      `ALTER TABLE ${schema}.hrms_training_documents ADD FOREIGN KEY (record_id) REFERENCES ${schema}.hrms_training_records(id) ON DELETE CASCADE`,
    );
    const url = new URL(originalUrl);
    url.searchParams.set("options", `-c search_path=${schema},public`);
    process.env.APP_DATABASE_URL = url.toString();
    const dbModule = await import("../lib/db/src/index");
    pool = dbModule.pool;
    const { default: directory } =
      await import("../artifacts/api-server/src/routes/hrmsTrainingDirectory");
    const { default: training } =
      await import("../artifacts/api-server/src/routes/hrmsTraining");
    function start() {
      const app = express();
      app.use(express.json());
      app.use((req: any, _res: any, next: any) => {
        const role = req.headers["x-test-role"];
        if (role !== "anonymous")
          req.user = {
            role: role === "hr" ? "hr_super_admin" : "user",
            moduleAccess: role === "denied" ? [] : ["hrms"],
            moduleViewOnly: role === "viewer" ? ["hrms"] : [],
          };
        next();
      });
      app.use(directory);
      app.use(training);
      app.use((err: any, _req: any, res: any, _next: any) =>
        res.status(500).json({ error: err.message }),
      );
      return new Promise<any>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
    }
    server = await start();
    let base = `http://127.0.0.1:${server.address().port}`;
    async function call(path: string, method = "GET", body?: any, role = "hr") {
      const response = await fetch(base + path, {
        method,
        headers: { "content-type": "application/json", "x-test-role": role },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: response.status,
        body: response.status === 204 ? null : await response.json(),
      };
    }
    const root = "/hrms/training/directory";
    assert.equal((await call(root, "GET", undefined, "anonymous")).status, 401);
    assert.equal((await call(root, "GET", undefined, "denied")).status, 403);
    const initial = await call(root + "?year=2026");
    assert.equal(initial.status, 200);
    const {
      rows: [{ count }],
    } = await admin.query(
      "SELECT count(*)::int AS count FROM public.employees",
    );
    assert.equal(initial.body.employees.length, count);
    assert.equal(initial.body.canEdit, true);
    assert.equal(
      (await call(root, "GET", undefined, "viewer")).body.canEdit,
      false,
    );
    assert.equal((await call(root + "?year=bad")).status, 400);
    const employee = initial.body.employees[0];
    assert.ok(employee);
    const body = {
      employeeId: employee.id,
      courseId: null,
      trainingName: "Directory integration test",
      completedDate: "2026-01-05",
      hours: 2.75,
      certificateRequired: true,
      certificateReceived: false,
    };
    for (const method of ["POST", "PATCH", "DELETE", "PUT"]) {
      const path =
        root +
        (method === "POST"
          ? "/records"
          : "/records/1" + (method === "PUT" ? "/document" : ""));
      assert.equal((await call(path, method, body, "viewer")).status, 403);
    }
    const created = await call(root + "/records", "POST", body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id;
    assert.equal((await call(root + "/records", "POST", body)).status, 409);
    assert.equal(
      (await call(root + "/records", "POST", { ...body, hours: -1 })).status,
      400,
    );
    assert.equal(
      (
        await call(root + "/records", "POST", {
          ...body,
          completedDate: "2026-02-30",
        })
      ).status,
      400,
    );
    let read = (await call(root + "?year=2026")).body.employees.find(
      (e: any) => e.id === employee.id,
    );
    assert.equal(read.completedHours, employee.completedHours + 2.75);
    assert.ok(read.history.find((r: any) => r.id === id));
    assert.equal(read.certificateStatus, "No");
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
    const filePath = root + `/records/${id}/document`;
    const upload = (
      data: Buffer,
      name = "certificate.png",
      type = "image/png",
    ) =>
      fetch(base + filePath + `?name=${name}&type=${type}`, {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "x-test-role": "hr",
        },
        body: data,
      });
    assert.equal((await upload(png)).status, 200);
    let doc = await fetch(base + filePath, {
      headers: { "x-test-role": "viewer" },
    });
    assert.equal(doc.status, 200);
    assert.equal(doc.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await doc.arrayBuffer()), png);
    assert.equal((await upload(Buffer.from("fake"))).status, 400);
    assert.equal((await upload(Buffer.alloc(5242881))).status, 413);
    const pdf = Buffer.from("%PDF-1.7\nIntegration test");
    assert.equal(
      (await upload(pdf, "certificate.pdf", "application/pdf")).status,
      200,
    );
    doc = await fetch(base + filePath + "?download=1", {
      headers: { "x-test-role": "hr" },
    });
    assert.match(doc.headers.get("content-disposition")!, /^attachment/);
    assert.deepEqual(Buffer.from(await doc.arrayBuffer()), pdf);
    assert.equal(
      (
        await call(root + `/records/${id}`, "PATCH", {
          ...body,
          hours: 3.5,
          certificateReceived: true,
        })
      ).status,
      200,
    );
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = await start();
    base = `http://127.0.0.1:${server.address().port}`;
    read = (await call(root + "?year=2026")).body.employees.find(
      (e: any) => e.id === employee.id,
    );
    assert.equal(read.completedHours, employee.completedHours + 3.5);
    assert.equal(
      read.history.find((r: any) => r.id === id).fileName,
      "certificate.pdf",
    );
    assert.equal(
      (await call(root + "?year=2025")).body.employees.find(
        (e: any) => e.id === employee.id,
      ).completedHours,
      initial.body.employees
        .find((e: any) => e.id === employee.id)
        .history.filter(
          (r: any) =>
            r.status === "completed" && r.completedDate?.startsWith("2025"),
        )
        .reduce((s: number, r: any) => s + Number(r.hours ?? 0), 0),
    );
    const course = await call("/hrms/courses", "POST", {
      code: `TEST-${process.pid}`,
      name: "Attendance duplication test",
      hours: 2,
    });
    assert.equal(course.status, 201);
    const session = await call("/hrms/training/sessions", "POST", {
      courseId: course.body.id,
      title: "Attendance duplication test",
      status: "completed",
      sessionDate: "2026-01-10",
      hours: "2.00",
    });
    assert.equal(session.status, 201);
    const attendancePath = `/hrms/training/sessions/${session.body.id}/attendance`;
    const attempts = await Promise.all([
      call(attendancePath, "POST", { employeeIds: [employee.id, employee.id] }),
      call(attendancePath, "POST", { employeeIds: [employee.id] }),
    ]);
    assert.equal(
      attempts.reduce((s, r) => s + r.body.added, 0),
      1,
    );
    const sessionRead = (await call(root + "?year=2026")).body.employees.find(
      (e: any) => e.id === employee.id,
    );
    assert.equal(sessionRead.completedHours, employee.completedHours + 5.5);
    const attendance = sessionRead.history.find(
      (r: any) => r.sessionId === session.body.id,
    );
    assert.equal(
      (
        await call(root + `/records/${attendance.id}`, "DELETE", {
          confirm: true,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await call(root + "/records", "POST", {
          ...body,
          courseId: course.body.id,
          completedDate: "2026-01-10",
        })
      ).status,
      409,
    );
    assert.equal(
      (await call(root + `/records/${id}`, "DELETE", {})).status,
      400,
    );
    assert.equal(
      (await call(root + `/records/${id}`, "DELETE", { confirm: true })).status,
      204,
    );
    assert.equal(
      (await fetch(base + filePath, { headers: { "x-test-role": "hr" } }))
        .status,
      404,
    );
    const planned = await call("/hrms/training/sessions", "POST", {
      courseId: course.body.id,
      title: "Planned completion transition",
      status: "planned",
      sessionDate: "2026-01-11",
      hours: "1.25",
    });
    const plannedAttendance = `/hrms/training/sessions/${planned.body.id}/attendance`;
    assert.equal(
      (await call(plannedAttendance, "POST", { employeeIds: [employee.id] }))
        .body.added,
      1,
    );
    await call(`/hrms/training/sessions/${planned.body.id}`, "PATCH", {
      status: "completed",
    });
    assert.equal(
      (await call(plannedAttendance, "POST", { employeeIds: [employee.id] }))
        .body.added,
      0,
    );
    const afterCompletion = (
      await call(root + "?year=2026")
    ).body.employees.find((e: any) => e.id === employee.id);
    assert.equal(
      afterCompletion.history.filter(
        (r: any) => r.sessionId === planned.body.id,
      ).length,
      1,
    );
    assert.equal(
      afterCompletion.history.find((r: any) => r.sessionId === planned.body.id)
        .status,
      "completed",
    );
    assert.equal(
      afterCompletion.completedHours,
      employee.completedHours + 3.25,
    );
    assert.equal((await call("/hrms/training/matrix")).status, 200);
    assert.equal((await call("/hrms/training/sessions")).status, 200);
    assert.equal((await call("/hrms/courses")).status, 200);
    console.log(
      `PASS: ${count} actual employees; save/edit/remove, refresh/restart persistence, certificates, protected uploads, reporting year, view-only/access denial, concurrent attendance deduplication, and existing tabs' APIs.`,
    );
  } finally {
    if (server)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    if (pool) await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
