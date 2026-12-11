import type { Lesson } from "../types";
import { dialogText, goStep, norm, readStep, rules, t, visibleText } from "./helpers";

// DEMO staff in the dummy data (fixtures/data/captured.json).
const MEI_LING_ID = 900019; // LEN-0003, DEMO Mei Ling Tan, Clerk, Sales
const TECHNICAL_ID = 900005;
const G7_ID = 900005;

const onEmployees = () => window.location.pathname === "/hrms/employees";

/** Adding a staff member, keeping the record current, and recording an exit. */
export const employeesLesson: Lesson = {
  id: "employee-records",
  module: "staff",
  title: t("Employee records", "Rekod pekerja"),
  summary: t(
    "Add a contract staff member, update a work location, read the employment history, and record a resignation the right way.",
    "Tambah kakitangan kontrak, kemas kini lokasi kerja, baca sejarah pekerjaan, dan rekod peletakan jawatan dengan betul.",
  ),
  minutes: 8,
  startPath: "/hrms/employees",
  steps: [
    readStep(
      "intro",
      t("One record per person", "Satu rekod bagi setiap orang"),
      t(
        "The Employee Directory holds one record for each person for their whole time here. When someone leaves, the record is kept with an exit date, never deleted, so headcount history stays correct. In this lesson a new contract technician joins and a clerk resigns.",
        "Employee Directory menyimpan satu rekod bagi setiap orang sepanjang tempoh mereka di sini. Apabila seseorang keluar, rekodnya disimpan dengan tarikh keluar, tidak dipadam, supaya sejarah bilangan pekerja kekal tepat. Dalam pelajaran ini seorang juruteknik kontrak baharu menyertai syarikat dan seorang kerani meletak jawatan.",
      ),
    ),
    {
      id: "open-add",
      title: t("Add an employee", "Tambah pekerja"),
      body: t("Click Add Employee at the top right.", "Klik Add Employee di bahagian atas kanan."),
      target: { selector: "button", text: "Add Employee" },
      page: "/hrms/employees",
      check: { kind: "dom", test: () => dialogText().includes("Add Employee") },
    },
    {
      id: "save-new",
      title: t("Fill in the new technician", "Isi maklumat juruteknik baharu"),
      body: t(
        "Enter: Employee Code LEN-9001, Full Name DEMO Nur Aina, Department Technical, Grade G7, Position Technician, Employment Type ICS, a Join Date, and the Contract End Date one year later. Then click the Add Employee button at the bottom of the form.",
        "Masukkan: Employee Code LEN-9001, Full Name DEMO Nur Aina, Department Technical, Grade G7, Position Technician, Employment Type ICS, Join Date, dan Contract End Date setahun kemudian. Kemudian klik butang Add Employee di bahagian bawah borang.",
      ),
      page: "/hrms/employees",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hrms\/employees$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.empCode) === "LEN-9001", t("Employee Code must be LEN-9001.", "Employee Code mestilah LEN-9001.")],
            [norm(b.fullName) === "DEMO NUR AINA", t("Full Name must be DEMO Nur Aina.", "Full Name mestilah DEMO Nur Aina.")],
            [b.departmentId === TECHNICAL_ID, t("Department must be Technical.", "Department mestilah Technical.")],
            [b.gradeId === G7_ID, t("Grade must be G7.", "Grade mestilah G7.")],
            [norm(b.position) === "TECHNICIAN", t("Position must be Technician.", "Position mestilah Technician.")],
            [
              b.employmentType === "ICS",
              t(
                "She is on a fixed-term contract, so Employment Type is ICS, not FTE.",
                "Dia berkontrak tempoh tetap, jadi Employment Type ialah ICS, bukan FTE.",
              ),
            ],
            [!!b.joinDate, t("Enter a Join Date.", "Masukkan Join Date.")],
            [
              !!b.contractEndDate && String(b.contractEndDate) > String(b.joinDate ?? ""),
              t("Contract End Date must be after the Join Date.", "Contract End Date mestilah selepas Join Date."),
            ],
          );
        },
        onPass: (_req, res, memory) => {
          memory.newId = (res as { id: number }).id;
        },
      },
      hint: t(
        "Employment Type is a drop-down near Position. Picking ICS makes the Contract End Date box appear.",
        "Employment Type ialah senarai pilihan berhampiran Position. Memilih ICS akan memaparkan kotak Contract End Date.",
      ),
      answer: t(
        "LEN-9001 · DEMO Nur Aina · Technical · G7 — Executive · Technician · ICS · Join Date today · Contract End Date the same day next year · Add Employee.",
        "LEN-9001 · DEMO Nur Aina · Technical · G7 — Executive · Technician · ICS · Join Date hari ini · Contract End Date tarikh sama tahun hadapan · Add Employee.",
      ),
    },
    {
      id: "find-new",
      title: t("Find her in the list", "Cari dia dalam senarai"),
      body: t("Search for LEN-9001 so only the new record shows.", "Cari LEN-9001 supaya hanya rekod baharu dipaparkan."),
      target: '[data-tour="employee-search"]',
      page: "/hrms/employees",
      check: {
        kind: "dom",
        test: () => onEmployees() && /^1 of \d+/.test(visibleText('[data-tour="employee-count"]').trim()) && document.body.innerText.includes("DEMO Nur Aina"),
      },
    },
    {
      id: "work-location",
      title: t("Set her work location", "Tetapkan lokasi kerjanya"),
      body: t(
        "She will work at the Kerteh yard. Click Not Specified in the Work Location column, type Kerteh, and click Save.",
        "Dia akan bekerja di limbungan Kerteh. Klik Not Specified dalam lajur Work Location, taip Kerteh, dan klik Save.",
      ),
      target: { selector: "button[aria-label^='Edit Work Location']", text: "Not Specified" },
      page: "/hrms/employees",
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hrms\/employees\/\d+\/work-based$/,
        validate: (req, memory) =>
          rules(
            [req.path.includes(`/${String(memory.newId)}/`), t("Change DEMO Nur Aina's row, LEN-9001.", "Ubah baris DEMO Nur Aina, LEN-9001.")],
            [norm(req.body?.workBased) === "KERTEH", t("The work location is Kerteh.", "Lokasi kerja ialah Kerteh.")],
          ),
      },
      answer: t("In the LEN-9001 row, click Not Specified, type Kerteh, click Save.", "Dalam baris LEN-9001, klik Not Specified, taip Kerteh, klik Save."),
    },
    {
      id: "history",
      title: t("Open the employment history", "Buka sejarah pekerjaan"),
      body: t(
        "The clock icon at the end of a row opens that person's employment history. A move from ICS to FTE later becomes a new period here, not a second employee. Open it for DEMO Nur Aina.",
        "Ikon jam di hujung baris membuka sejarah pekerjaan orang itu. Pertukaran daripada ICS ke FTE kemudian menjadi tempoh baharu di sini, bukan pekerja kedua. Bukanya untuk DEMO Nur Aina.",
      ),
      target: { selector: "tr", text: "LEN-9001", then: 'button[title="Employment history"]' },
      page: "/hrms/employees",
      check: { kind: "dom", test: () => dialogText().includes("Employment History — DEMO Nur Aina") },
    },
    {
      id: "which-exit",
      title: t("Two ways out", "Dua cara keluar"),
      body: t(
        "Close the history. Each row has two exit buttons. A resignation counts as attrition; a contract that simply ran to its agreed end date does not. An ICS contract ends on its agreed date and is not renewed. Which button do you use?",
        "Tutup sejarah. Setiap baris mempunyai dua butang keluar. Peletakan jawatan dikira sebagai attrition; kontrak yang tamat pada tarikh yang dipersetujui tidak dikira. Kontrak ICS tamat pada tarikh yang dipersetujui dan tidak diperbaharui. Butang mana yang anda gunakan?",
      ),
      page: "/hrms/employees",
      check: {
        kind: "choice",
        options: [
          t("Record exit (resignation)", "Record exit (peletakan jawatan)"),
          t("End of tenure", "End of tenure (tamat tempoh)"),
          t("Delete permanently", "Delete permanently (padam terus)"),
        ],
        correct: 1,
        why: t(
          "Not that one. A contract reaching its agreed end is not a loss, and a record is never deleted when someone leaves.",
          "Bukan itu. Kontrak yang tamat pada tarikhnya bukan satu kehilangan, dan rekod tidak dipadam apabila seseorang keluar.",
        ),
      },
      answer: t("End of tenure: they leave headcount without counting as attrition.", "End of tenure: mereka keluar daripada bilangan pekerja tanpa dikira sebagai attrition."),
    },
    {
      id: "record-resignation",
      title: t("Record a resignation", "Rekod peletakan jawatan"),
      body: t(
        "DEMO Mei Ling Tan (LEN-0003, Clerk) has resigned. Find her row and click the Record exit button (the person with a minus sign), then confirm.",
        "DEMO Mei Ling Tan (LEN-0003, Kerani) telah meletak jawatan. Cari barisnya dan klik butang Record exit (ikon orang dengan tanda tolak), kemudian sahkan.",
      ),
      target: { selector: "tr", text: "LEN-0003", then: 'button[title^="Record exit"]' },
      page: "/hrms/employees",
      check: {
        kind: "request",
        method: "DELETE",
        path: /^\/api\/hrms\/employees\/\d+$/,
        validate: (req) =>
          rules(
            [req.path.endsWith(`/${MEI_LING_ID}`), t("Record the exit for DEMO Mei Ling Tan, LEN-0003.", "Rekod keluar untuk DEMO Mei Ling Tan, LEN-0003.")],
            [
              (req.body?.exitType ?? "resignation") === "resignation",
              t("She resigned, so use Record exit, not End of tenure.", "Dia meletak jawatan, jadi gunakan Record exit, bukan End of tenure."),
            ],
          ),
      },
      hint: t("Clear the search box first so every row shows again.", "Kosongkan kotak carian dahulu supaya semua baris dipaparkan semula."),
      answer: t("Search LEN-0003, click the person-minus icon at the end of the row, click OK.", "Cari LEN-0003, klik ikon orang-tolak di hujung baris, klik OK."),
    },
    goStep(
      "open-attrition",
      t("Open Resigned & Attrition", "Buka Resigned & Attrition"),
      t(
        "She has left the directory but not the system. Open Staff Directory, then Resigned & Attrition.",
        "Dia sudah keluar dari direktori tetapi tidak dari sistem. Buka Staff Directory, kemudian Resigned & Attrition.",
      ),
      /^\/hrms\/attrition$/,
      { target: ['[data-tour="nav:/hrms/attrition"]', '[data-tour="nav-group:Staff Directory"]'] },
    ),
    {
      id: "see-resignation",
      title: t("She is in the register", "Dia ada dalam daftar"),
      body: t(
        "DEMO Mei Ling Tan now heads the resignation register, and the Resignations tile went up by one. Which screen lists contracts that ran their course?",
        "DEMO Mei Ling Tan kini berada di atas daftar peletakan jawatan, dan jubin Resignations bertambah satu. Skrin mana yang menyenaraikan kontrak yang tamat tempoh?",
      ),
      page: "/hrms/attrition",
      check: {
        kind: "choice",
        options: [t("End of Contract", "End of Contract"), t("Resigned & Attrition", "Resigned & Attrition"), t("HRMS Dashboard", "HRMS Dashboard")],
        correct: 0,
      },
      answer: t("End of Contract, under Staff Directory.", "End of Contract, di bawah Staff Directory."),
    },
    readStep(
      "wrap-up",
      t("Records kept right", "Rekod disimpan dengan betul"),
      t(
        "You added a contract staff member with an end date, kept a detail current, and recorded an exit without losing history. On the real system, HR super admins can also import staff from Excel with the Import button.",
        "Anda telah menambah kakitangan kontrak dengan tarikh tamat, mengemas kini butiran, dan merekod keluar tanpa kehilangan sejarah. Dalam sistem sebenar, HR super admin juga boleh mengimport kakitangan dari Excel menggunakan butang Import.",
      ),
    ),
  ],
};
