import type { Lesson } from "../types";
import { dialogText, goStep, norm, readStep, rules, t, tabSelected } from "./helpers";

const AMIR_ID = 900001; // DEMO Amir Yusof
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/** People who work through the company but are not on the staff register. */
export const externalLesson: Lesson = {
  id: "external-manpower",
  module: "external",
  title: t("External manpower and document submissions", "Tenaga kerja luar dan penghantaran dokumen"),
  summary: t(
    "Register a project location, add an external worker to it, terminate a leaver, check who is expiring, and track a monthly document submission.",
    "Daftar lokasi projek, tambah pekerja luar kepadanya, tamatkan pekerja yang berhenti, semak siapa yang hampir tamat kontrak, dan jejak penghantaran dokumen bulanan.",
  ),
  minutes: 8,
  startPath: "/hr-administration/external/project-locations",
  steps: [
    readStep(
      "intro",
      t("The master list for outside hires", "Senarai induk untuk pekerja luar"),
      t(
        "External Administration holds contract, freelance and other outside workers who are not on the HRMS staff register. It is the master copy: on the real system every change here is sent to ODOS automatically. In the tutorial nothing is sent.",
        "External Administration menyimpan pekerja kontrak, bebas dan pekerja luar lain yang tiada dalam daftar kakitangan HRMS. Ia ialah salinan induk: dalam sistem sebenar setiap perubahan di sini dihantar ke ODOS secara automatik. Dalam tutorial tiada apa yang dihantar.",
      ),
    ),
    {
      id: "open-new-location",
      title: t("Register a location", "Daftar lokasi"),
      body: t("A new job starts at Kemaman. Click Register location.", "Satu kerja baharu bermula di Kemaman. Klik Register location."),
      target: { selector: "button", text: "Register location" },
      page: "/hr-administration/external/project-locations",
      check: { kind: "dom", test: () => /location/i.test(dialogText()) },
    },
    {
      id: "save-location",
      title: t("Name it", "Namakannya"),
      body: t(
        "Enter DEMO Kemaman Supply Base as the name and Vessel support as the remark, then save.",
        "Masukkan DEMO Kemaman Supply Base sebagai nama dan Vessel support sebagai catatan, kemudian simpan.",
      ),
      page: "/hr-administration/external/project-locations",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hr-administration\/external\/locations$/,
        validate: (req) =>
          rules([norm(req.body?.name) === "DEMO KEMAMAN SUPPLY BASE", t("The name is DEMO Kemaman Supply Base.", "Namanya DEMO Kemaman Supply Base.")]),
        onPass: (_req, res, memory) => {
          memory.locationId = (res as { id: number }).id;
        },
      },
    },
    goStep(
      "open-manpower",
      t("Open the Manpower Database", "Buka Manpower Database"),
      t(
        "In the menu, under HR Administration, open External Administration, then Manpower Database.",
        "Dalam menu, di bawah HR Administration, buka External Administration, kemudian Manpower Database.",
      ),
      /^\/hr-administration\/external\/manpower$/,
      {
        target: [
          '[data-tour="nav:/hr-administration/external/manpower"]',
          '[data-tour="nav-group:External Administration"]',
        ],
      },
    ),
    {
      id: "open-add",
      title: t("Add a worker", "Tambah pekerja"),
      body: t("Click Add manpower.", "Klik Add manpower."),
      target: { selector: "button", text: "Add manpower" },
      page: "/hr-administration/external/manpower",
      check: { kind: "dom", test: () => dialogText().includes("Add manpower") },
    },
    {
      id: "save-manpower",
      title: t("Fill in the worker", "Isi maklumat pekerja"),
      body: t(
        "Enter: Name DEMO Faizal Rahim, Attached To DEMO Kemaman Supply Base, Contract Term CTR, IC Number 900101-88-1234, Position Rigger, Level Non Executive, Current Basic Salary 2200, a Contract Start Date and an End Date six months later. Save.",
        "Masukkan: Name DEMO Faizal Rahim, Attached To DEMO Kemaman Supply Base, Contract Term CTR, IC Number 900101-88-1234, Position Rigger, Level Non Executive, Current Basic Salary 2200, Contract Start Date dan End Date enam bulan kemudian. Simpan.",
      ),
      page: "/hr-administration/external/manpower",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hr-administration\/external\/manpower$/,
        validate: (req, memory) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.name) === "DEMO FAIZAL RAHIM", t("The name is DEMO Faizal Rahim.", "Namanya DEMO Faizal Rahim.")],
            [b.projectLocationId === memory.locationId, t("Attach him to DEMO Kemaman Supply Base, the location you just registered.", "Lampirkan dia kepada DEMO Kemaman Supply Base, lokasi yang baru anda daftar.")],
            [b.contractTerm === "CTR", t("Contract Term is CTR.", "Contract Term ialah CTR.")],
            [String(b.icNumber ?? "").replace(/\D/g, "") === "900101881234", t("IC Number is 900101-88-1234.", "IC Number ialah 900101-88-1234.")],
            [norm(b.position) === "RIGGER", t("Position is Rigger.", "Position ialah Rigger.")],
            [Number(b.basicSalary) === 2200, t("Current Basic Salary is 2200.", "Current Basic Salary ialah 2200.")],
            [!!b.contractStartDate && !!b.contractEndDate, t("Enter both contract dates.", "Masukkan kedua-dua tarikh kontrak.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory.faizalId = (res as { id: number }).id;
        },
      },
      hint: t("The age fills itself in from the IC number.", "Umur diisi sendiri daripada nombor IC."),
    },
    {
      id: "open-terminate",
      title: t("When someone leaves", "Apabila seseorang berhenti"),
      body: t(
        "People who leave are terminated, never deleted: their record and history stay, and ODOS keeps them on their contracts for every month they worked. DEMO Faizal Rahim has resigned. Click the Terminate button on his row.",
        "Pekerja yang berhenti ditamatkan, bukan dipadam: rekod dan sejarah mereka kekal, dan ODOS mengekalkan mereka dalam kontrak bagi setiap bulan mereka bekerja. DEMO Faizal Rahim telah meletak jawatan. Klik butang Terminate pada barisnya.",
      ),
      target: 'button[aria-label="Terminate DEMO Faizal Rahim"]',
      page: "/hr-administration/external/manpower",
      check: { kind: "dom", test: () => dialogText().includes("Terminate DEMO Faizal Rahim") },
    },
    {
      id: "save-terminate",
      title: t("Record the last working day", "Rekod hari bekerja terakhir"),
      body: t(
        "He is serving notice. Set his Last working day to a date later this month or next month, choose Resignation as the reason, and click Terminate. He reads Leaving until that day, then Terminated by himself.",
        "Dia sedang menjalani notis. Tetapkan Last working day kepada tarikh lewat bulan ini atau bulan depan, pilih Resignation sebagai sebab, dan klik Terminate. Statusnya Leaving sehingga hari itu, kemudian Terminated dengan sendiri.",
      ),
      page: "/hr-administration/external/manpower",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hr-administration\/external\/manpower\/terminate$/,
        validate: (req, memory) => {
          const b = req.body ?? {};
          const ids = Array.isArray(b.people) ? b.people.map((p: { id: number }) => p.id) : [];
          const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
          return rules(
            [ids.length === 1 && ids[0] === memory.faizalId, t("Terminate DEMO Faizal Rahim only.", "Tamatkan DEMO Faizal Rahim sahaja.")],
            [b.reason === "resignation", t("The reason is Resignation.", "Sebabnya Resignation.")],
            [typeof b.lastWorkingDay === "string" && b.lastWorkingDay >= today, t("He is serving notice: pick a last working day from today onwards.", "Dia menjalani notis: pilih hari bekerja terakhir mulai hari ini.")],
          );
        },
      },
      hint: t(
        "The box under the reason says which month he drops off the ODOS contracts.",
        "Kotak di bawah sebab menunjukkan bulan dia keluar daripada kontrak ODOS.",
      ),
    },
    {
      id: "expiring",
      title: t("Who is expiring?", "Siapa yang hampir tamat?"),
      body: t(
        "Contracts ending soon need a decision before they lapse. Click the Expiring Soon tab.",
        "Kontrak yang hampir tamat memerlukan keputusan sebelum luput. Klik tab Expiring Soon.",
      ),
      target: { selector: '[role="tab"]', text: "Expiring Soon" },
      page: "/hr-administration/external/manpower",
      check: { kind: "dom", test: () => tabSelected("Expiring Soon") },
    },
    goStep(
      "open-tracker",
      t("Open the Document Submission Tracker", "Buka Document Submission Tracker"),
      t(
        "Each month every worker's documents (timesheet, claims) are tracked. Open Document Submission Tracker from the menu.",
        "Setiap bulan dokumen setiap pekerja (timesheet, tuntutan) dijejak. Buka Document Submission Tracker dari menu.",
      ),
      /^\/hr-administration\/external\/document-submissions$/,
      {
        target: [
          '[data-tour="nav:/hr-administration/external/document-submissions"]',
          '[data-tour="nav-group:External Administration"]',
        ],
      },
    ),
    {
      id: "mark-received",
      title: t("Record a submission", "Rekod penghantaran"),
      body: t(
        "The tracker is grouped by ODOS contract. DEMO Amir Yusof works on DEMO Kerteh Yard Maintenance, and his documents for this month have arrived. Open that contract and set his cell for this month to Received.",
        "Penjejak dikumpulkan mengikut kontrak ODOS. DEMO Amir Yusof bekerja di DEMO Kerteh Yard Maintenance, dan dokumennya untuk bulan ini telah tiba. Buka kontrak itu dan tetapkan petaknya bagi bulan ini kepada Received.",
      ),
      target: [
        'select[aria-label^="Submission status for DEMO Amir Yusof"]',
        { selector: "button", text: "DEMO Kerteh Yard Maintenance" },
      ],
      page: "/hr-administration/external/document-submissions",
      check: {
        kind: "request",
        method: "PUT",
        path: /^\/api\/hr-administration\/external\/document-submissions\/\d+\/\d{4}-\d{2}$/,
        validate: (req) =>
          rules(
            [req.path.includes(`/${AMIR_ID}/`), t("Change DEMO Amir Yusof's row.", "Ubah baris DEMO Amir Yusof.")],
            [req.path.endsWith(`/${thisMonth()}`), t("Use this month's column, not last month's.", "Gunakan lajur bulan ini, bukan bulan lepas.")],
            [req.body?.status === "Received", t("Received: it arrived but is not checked yet. Approved comes after checking.", "Received: ia sudah tiba tetapi belum disemak. Approved selepas disemak.")],
          ),
      },
      hint: t("The right-hand column is this month.", "Lajur paling kanan ialah bulan ini."),
    },
    readStep(
      "wrap-up",
      t("Outside hires covered", "Pekerja luar diuruskan"),
      t(
        "A location first, then the people attached to it, then their monthly paperwork. Once the documents are checked, set the cell to Approved; Returned sends them back for correction.",
        "Lokasi dahulu, kemudian orang yang dilampirkan padanya, kemudian dokumen bulanan mereka. Selepas dokumen disemak, tetapkan petak kepada Approved; Returned menghantarnya semula untuk pembetulan.",
      ),
    ),
  ],
};
