import type { Lesson } from "../types";
import { dialogText, norm, readStep, rules, t, tabSelected } from "./helpers";

const WORKING_AT_HEIGHT_ID = 900002; // SF-02
const DANIEL_ID = 900054; // LEN-0010
const KUMAR_ID = 900034; // LEN-0006

/** A training session from scheduling to the competency matrix. */
export const trainingLesson: Lesson = {
  id: "training-sessions",
  module: "training",
  title: t("Training sessions and the competency matrix", "Sesi latihan dan matriks kompetensi"),
  summary: t(
    "Record a completed course, mark who attended, and see it land on the competency matrix.",
    "Rekod kursus yang telah selesai, tandakan siapa yang hadir, dan lihat ia masuk ke matriks kompetensi.",
  ),
  minutes: 6,
  startPath: "/hrms/training",
  steps: [
    readStep(
      "intro",
      t("Courses, sessions and people", "Kursus, sesi dan orang"),
      t(
        "A course is what is taught (from the Course Catalogue). A session is one run of it on a date. Attendance links real staff to the session, and the competency matrix then shows who holds what and who is missing a required course.",
        "Kursus ialah apa yang diajar (daripada Course Catalogue). Sesi ialah satu pelaksanaan kursus pada satu tarikh. Kehadiran menghubungkan kakitangan sebenar dengan sesi, dan matriks kompetensi kemudian menunjukkan siapa memiliki apa dan siapa yang belum menghadiri kursus wajib.",
      ),
    ),
    {
      id: "open-new",
      title: t("Start a session", "Mulakan sesi"),
      body: t("Click New Session at the top right.", "Klik New Session di bahagian atas kanan."),
      target: { selector: "button", text: "New Session" },
      page: "/hrms/training",
      check: { kind: "dom", test: () => dialogText().includes("New Training Session") },
    },
    {
      id: "create-session",
      title: t("Record a completed course", "Rekod kursus yang telah selesai"),
      body: t(
        "Last week NIOSH ran Working at Height. Enter Title Working at Height — DEMO batch, Course SF-02 Working at Height, any Date, Status Completed, Trainer NIOSH (External), Hours 8 and Cost 2400. Click Create.",
        "Minggu lepas NIOSH mengendalikan Working at Height. Masukkan Title Working at Height — DEMO batch, Course SF-02 Working at Height, sebarang Date, Status Completed, Trainer NIOSH (External), Hours 8 dan Cost 2400. Klik Create.",
      ),
      page: "/hrms/training",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hrms\/training\/sessions$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.title).startsWith("WORKING AT HEIGHT"), t("The title starts with Working at Height.", "Tajuk bermula dengan Working at Height.")],
            [b.courseId === WORKING_AT_HEIGHT_ID, t("The course is SF-02 Working at Height.", "Kursus ialah SF-02 Working at Height.")],
            [!!b.sessionDate, t("Enter the date it ran.", "Masukkan tarikh ia dijalankan.")],
            [
              b.status === "completed",
              t("It has already happened, so the status is Completed. That also turns Budget into Cost.", "Ia sudah berlangsung, jadi statusnya Completed. Ini juga menukar Budget kepada Cost."),
            ],
            [norm(b.trainer).includes("NIOSH"), t("The trainer is NIOSH (External).", "Jurulatih ialah NIOSH (External).")],
            [Number(b.hours) === 8, t("Hours is 8.", "Hours ialah 8.")],
            [Number(b.cost) === 2400, t("Cost is 2400.", "Cost ialah 2400.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory.sessionId = (res as { id: number }).id;
        },
      },
      hint: t("Set Status before typing the money: the last box is Budget until the status is Completed.", "Tetapkan Status sebelum menaip jumlah wang: kotak terakhir ialah Budget sehingga status menjadi Completed."),
      answer: t(
        "Working at Height — DEMO batch · SF-02 · any date · Completed · NIOSH (External) · 8 · 2400 · Create.",
        "Working at Height — DEMO batch · SF-02 · sebarang tarikh · Completed · NIOSH (External) · 8 · 2400 · Create.",
      ),
    },
    {
      id: "open-sessions",
      title: t("Open Sessions", "Buka Sessions"),
      body: t("Click the Sessions tab. Your session is at the top.", "Klik tab Sessions. Sesi anda berada di atas."),
      target: { selector: '[role="tab"]', text: "Sessions" },
      page: "/hrms/training",
      check: { kind: "dom", test: () => tabSelected("Sessions") },
    },
    {
      id: "attendance",
      title: t("Record who attended", "Rekod siapa yang hadir"),
      body: t(
        "Click Attendance on Working at Height — DEMO batch. Tick DEMO Daniel Wong and DEMO Kumar Krishnan, then click Record.",
        "Klik Attendance pada Working at Height — DEMO batch. Tandakan DEMO Daniel Wong dan DEMO Kumar Krishnan, kemudian klik Record.",
      ),
      target: { selector: "tr", text: "DEMO batch", then: "button" },
      page: "/hrms/training",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hrms\/training\/sessions\/\d+\/attendance$/,
        validate: (req, memory) => {
          const ids = ((req.body?.employeeIds as unknown[]) ?? []).map(Number);
          return rules(
            [req.path.includes(`/${String(memory.sessionId)}/`), t("Record it on Working at Height — DEMO batch.", "Rekod pada Working at Height — DEMO batch.")],
            [ids.includes(DANIEL_ID) && ids.includes(KUMAR_ID), t("Tick both DEMO Daniel Wong and DEMO Kumar Krishnan.", "Tandakan DEMO Daniel Wong dan DEMO Kumar Krishnan.")],
            [ids.length === 2, t("Only those two attended.", "Hanya dua orang itu yang hadir.")],
          );
        },
      },
      hint: t("Attendees are picked from the directory, never typed, so the hours land on a real record.", "Peserta dipilih daripada direktori, tidak ditaip, supaya jam latihan masuk ke rekod sebenar."),
    },
    {
      id: "open-matrix",
      title: t("See the matrix", "Lihat matriks"),
      body: t("Click the Competency Matrix tab.", "Klik tab Competency Matrix."),
      target: { selector: '[role="tab"]', text: "Competency Matrix" },
      page: "/hrms/training",
      check: { kind: "dom", test: () => tabSelected("Competency Matrix") },
    },
    {
      id: "q-matrix",
      title: t("Read the matrix", "Baca matriks"),
      body: t(
        "Each row is a person, each column a course. What does a red ! in a cell mean?",
        "Setiap baris ialah seorang, setiap lajur satu kursus. Apakah maksud ! merah dalam petak?",
      ),
      page: "/hrms/training",
      check: {
        kind: "choice",
        options: [
          t("The course is required but the person has no record", "Kursus wajib tetapi tiada rekod bagi orang itu"),
          t("The course is in progress", "Kursus sedang berjalan"),
          t("The course is not assigned to this person", "Kursus tidak ditetapkan kepada orang ini"),
        ],
        correct: 0,
      },
      hint: t("Point at a cell: its label says what it means.", "Letakkan tetikus pada petak: labelnya menerangkan maksudnya."),
      answer: t("Required, no record: a gap to close. A dash means not assigned.", "Wajib, tiada rekod: jurang yang perlu ditutup. Sengkang bermaksud tidak ditetapkan."),
    },
    readStep(
      "wrap-up",
      t("Training recorded", "Latihan direkodkan"),
      t(
        "The two attendees now show Working at Height as completed. Courses with a validity period also raise the Expiring within 90 days list at the top, so renewals are not missed.",
        "Kedua-dua peserta kini menunjukkan Working at Height sebagai selesai. Kursus yang mempunyai tempoh sah juga dipaparkan dalam senarai Expiring within 90 days di atas, supaya pembaharuan tidak terlepas.",
      ),
    ),
  ],
};
