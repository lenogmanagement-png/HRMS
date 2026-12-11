import type { Lesson } from "../types";
import { norm, readStep, rules, t, tabSelected } from "./helpers";

const LMSB_ID = 900002; // DEMO Lenog Marine Services Sdn Bhd
const TECHNICAL_ID = 900005;

/** The lists every form's drop-downs come from, and why they are retired, not deleted. */
export const referenceLesson: Lesson = {
  id: "reference-lists",
  module: "staff",
  title: t("Reference Lists", "Senarai Rujukan"),
  summary: t(
    "Register a company, retire one that no longer hires, add a team under a department, and read the grades.",
    "Daftar syarikat, bersarakan syarikat yang tidak lagi mengambil pekerja, tambah pasukan di bawah jabatan, dan baca gred.",
  ),
  minutes: 5,
  startPath: "/hrms/reference",
  steps: [
    readStep(
      "intro",
      t("One list, used everywhere", "Satu senarai, digunakan di mana-mana"),
      t(
        "Companies, departments, sub-departments and grades are kept here once, and every form picks from them. A rename here reaches every record at once. Something that is no longer used is set Retired, not deleted, because old records still point at it.",
        "Syarikat, jabatan, sub-jabatan dan gred disimpan di sini sekali, dan setiap borang memilih daripadanya. Penukaran nama di sini sampai ke setiap rekod serentak. Item yang tidak lagi digunakan ditetapkan Retired, bukan dipadam, kerana rekod lama masih merujuk kepadanya.",
      ),
    ),
    {
      id: "add-company",
      title: t("Register a company", "Daftar syarikat"),
      body: t(
        "Click the Companies tab. Enter DEMO Lenog Offshore Sdn Bhd as the legal name, LOSB as the code and 202601099999 as the registration number, then click Add.",
        "Klik tab Companies. Masukkan DEMO Lenog Offshore Sdn Bhd sebagai nama sah, LOSB sebagai kod dan 202601099999 sebagai nombor pendaftaran, kemudian klik Add.",
      ),
      target: ['input[placeholder="Registered legal name"]', { selector: '[role="tab"]', text: "Companies" }],
      page: "/hrms/reference",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/companies$/,
        validate: (req) =>
          rules(
            [norm(req.body?.name) === "DEMO LENOG OFFSHORE SDN BHD", t("The name is DEMO Lenog Offshore Sdn Bhd.", "Nama ialah DEMO Lenog Offshore Sdn Bhd.")],
            [norm(req.body?.code) === "LOSB", t("The code is LOSB.", "Kod ialah LOSB.")],
            [norm(req.body?.registrationNo) === "202601099999", t("The registration number is 202601099999.", "Nombor pendaftaran ialah 202601099999.")],
          ),
      },
      answer: t(
        "Type the three values into the boxes in the top row, in order, then click Add.",
        "Taip tiga nilai itu dalam kotak di baris atas, mengikut urutan, kemudian klik Add.",
      ),
    },
    {
      id: "which-remove",
      title: t("A company stops hiring", "Syarikat berhenti mengambil pekerja"),
      body: t(
        "DEMO Lenog Marine Services no longer hires, but past recruitment requests name it. What do you do?",
        "DEMO Lenog Marine Services tidak lagi mengambil pekerja, tetapi permohonan pengambilan lama menamakannya. Apa yang anda lakukan?",
      ),
      page: "/hrms/reference",
      check: {
        kind: "choice",
        options: [
          t("Delete it with the bin icon", "Padam dengan ikon tong sampah"),
          t("Set it Retired", "Tetapkan Retired"),
          t("Rename it to something else", "Tukar namanya"),
        ],
        correct: 1,
        why: t(
          "Not that. Old records must keep the company they named, so it stays in the list, just not offered on new forms.",
          "Bukan itu. Rekod lama mesti mengekalkan syarikat yang dinamakan, jadi ia kekal dalam senarai, cuma tidak ditawarkan pada borang baharu.",
        ),
      },
    },
    {
      id: "retire-company",
      title: t("Retire it", "Bersarakannya"),
      body: t(
        "Click the Active button on the DEMO Lenog Marine Services row. It turns to Retired.",
        "Klik butang Active pada baris DEMO Lenog Marine Services. Ia bertukar kepada Retired.",
      ),
      page: "/hrms/reference",
      target: { selector: "div.flex.items-center.gap-2.p-2", text: "DEMO Lenog Marine Services", then: "button" },
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/companies\/\d+$/,
        when: (req) => "active" in (req.body ?? {}),
        validate: (req) =>
          rules(
            [req.path.endsWith(`/${LMSB_ID}`), t("Retire DEMO Lenog Marine Services, not another company.", "Bersarakan DEMO Lenog Marine Services, bukan syarikat lain.")],
            [req.body?.active === 0, t("It should end up Retired.", "Ia sepatutnya menjadi Retired.")],
          ),
      },
    },
    {
      id: "open-teams",
      title: t("Open Sub-Departments", "Buka Sub-Departments"),
      body: t("Click the Sub-Departments tab.", "Klik tab Sub-Departments."),
      target: { selector: '[role="tab"]', text: "Sub-Department" },
      page: "/hrms/reference",
      check: { kind: "dom", test: () => tabSelected("Sub-Department") },
    },
    {
      id: "add-team",
      title: t("Add a team", "Tambah pasukan"),
      body: t(
        "Technical has a new Instrumentation team. Pick Technical as the department, type Instrumentation, and click Add.",
        "Technical mempunyai pasukan Instrumentation baharu. Pilih Technical sebagai jabatan, taip Instrumentation, dan klik Add.",
      ),
      target: 'input[placeholder="New sub-department name"]',
      page: "/hrms/reference",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hrms\/sub-departments$/,
        validate: (req) =>
          rules(
            [req.body?.departmentId === TECHNICAL_ID, t("It belongs to Technical.", "Ia di bawah Technical.")],
            [norm(req.body?.name) === "INSTRUMENTATION", t("The name is Instrumentation.", "Namanya Instrumentation.")],
          ),
      },
      hint: t(
        "A team belongs to one department, and a staff member's department and team must agree.",
        "Pasukan dimiliki oleh satu jabatan, dan jabatan serta pasukan kakitangan mesti sepadan.",
      ),
    },
    {
      id: "grades",
      title: t("Read the grades", "Baca gred"),
      body: t("Open the Grades tab. Which level is grade G9?", "Buka tab Grades. Apakah tahap gred G9?"),
      target: { selector: '[role="tab"]', text: "Grade" },
      page: "/hrms/reference",
      check: {
        kind: "choice",
        options: [t("Non Executive", "Non Executive"), t("Executive", "Executive"), t("Management", "Management")],
        correct: 1,
      },
      answer: t("Executive.", "Executive."),
    },
    readStep(
      "wrap-up",
      t("Lists kept tidy", "Senarai kekal kemas"),
      t(
        "New companies and teams are now offered on every form, and the retired company stays on old records. On the real system, changes here need HRMS edit access.",
        "Syarikat dan pasukan baharu kini ditawarkan pada setiap borang, dan syarikat yang bersara kekal pada rekod lama. Dalam sistem sebenar, perubahan di sini memerlukan akses edit HRMS.",
      ),
    ),
  ],
};
