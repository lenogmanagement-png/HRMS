import type { Lesson } from "../types";
import { DEMO_CLEVEL } from "../fixtures/recruitment";
import { dialogText, norm, readStep, rules, t } from "./helpers";

const PAGE = "/hrms/recruitment";
const LESB = 900001;
const TECHNICAL = 900005;
const ACTION = (name: string) => new RegExp(`^/api/hrms/recruitment/rrf-workflow/requests/\\d+/actions/${name}$`);

/** Raising a Recruitment Request Form and taking it through approval to the first candidate. */
export const recruitmentLesson: Lesson = {
  id: "recruitment-request",
  module: "recruitment",
  title: t("Raise and approve a recruitment request", "Buat dan luluskan permohonan pengambilan"),
  summary: t(
    "Read the request register, raise an RRF, take it through C-Level approval and HR acknowledgement, and add the first candidate.",
    "Baca daftar permohonan, buat RRF, bawa melalui kelulusan C-Level dan pengakuan HR, dan tambah calon pertama.",
  ),
  minutes: 6,
  startPath: PAGE,
  steps: [
    readStep(
      "intro",
      t("Every hire starts with an RRF", "Setiap pengambilan bermula dengan RRF"),
      t(
        "A Recruitment Request Form (RRF) asks for headcount. It moves through seven stages: request, C-Level approval and HR acknowledgement, candidates, interviews, the hiring decision, onboarding, and finally the Staff Directory. Each stage belongs to a named person; here you play each of them.",
        "Borang Permohonan Pengambilan (RRF) memohon tambahan pekerja. Ia melalui tujuh peringkat: permohonan, kelulusan C-Level dan pengakuan HR, calon, temu duga, keputusan pengambilan, orientasi, dan akhirnya Staff Directory. Setiap peringkat milik seorang yang dinamakan; di sini anda memainkan setiap peranan.",
      ),
    ),
    {
      id: "q-open",
      title: t("Read the register", "Baca daftar"),
      body: t("How many requests are still open?", "Berapa banyak permohonan yang masih dibuka?"),
      page: PAGE,
      check: { kind: "choice", options: [t("25", "25"), t("3", "3"), t("34", "34")], correct: 1 },
      hint: t("34 is every request ever raised; 25 are completed.", "34 ialah semua permohonan; 25 telah selesai."),
      answer: t("3, on the Open tile.", "3, pada jubin Open."),
    },
    {
      id: "open-new",
      title: t("Raise a request", "Buat permohonan"),
      body: t("Technical needs two instrument technicians. Click New RRF.", "Technical memerlukan dua juruteknik instrumen. Klik New RRF."),
      target: { selector: "button", text: "New RRF" },
      page: PAGE,
      check: { kind: "dom", test: () => dialogText().includes("Stage 1") },
    },
    {
      id: "create",
      title: t("Fill in the request", "Isi permohonan"),
      body: t(
        "Hiring company LESB, Department Technical, RRF number RRF-2026-901, Position Instrument Technician, Work location Kerteh, employment type Contract, Headcount 2, and C-Level Approver DEMO Rosli Ahmad. Then Create RRF.",
        "Syarikat LESB, Jabatan Technical, nombor RRF RRF-2026-901, Jawatan Instrument Technician, Lokasi kerja Kerteh, jenis pekerjaan Contract, Headcount 2, dan C-Level Approver DEMO Rosli Ahmad. Kemudian Create RRF.",
      ),
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hrms\/recruitment\/rrf-workflow\/requests$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [b.companyId === LESB, t("The hiring company is LESB.", "Syarikat pengambilan ialah LESB.")],
            [b.departmentId === TECHNICAL, t("The department is Technical.", "Jabatannya ialah Technical.")],
            [norm(b.rrfNo) === "RRF-2026-901", t("The RRF number is RRF-2026-901.", "Nombor RRF ialah RRF-2026-901.")],
            [norm(b.position) === "INSTRUMENT TECHNICIAN", t("The position is Instrument Technician.", "Jawatannya ialah Instrument Technician.")],
            [norm(b.workLocation) === "KERTEH", t("The work location is Kerteh.", "Lokasi kerja ialah Kerteh.")],
            [b.employmentType === "Contract", t("The employment type is Contract.", "Jenis pekerjaan ialah Contract.")],
            [b.headcount === 2, t("Headcount is 2.", "Headcount ialah 2.")],
            [b.approverId === DEMO_CLEVEL.id, t("The approver is DEMO Rosli Ahmad, the department's C-Level. You cannot approve your own request.", "Pelulus ialah DEMO Rosli Ahmad, C-Level jabatan. Anda tidak boleh meluluskan permohonan sendiri.")],
          );
        },
      },
    },
    {
      id: "approve",
      title: t("C-Level approval", "Kelulusan C-Level"),
      body: t(
        "The request now waits for DEMO Rosli Ahmad. On the real system only he sees Approve request; in this practice you act for him. Click Approve request.",
        "Permohonan kini menunggu DEMO Rosli Ahmad. Dalam sistem sebenar hanya dia yang melihat Approve request; dalam latihan ini anda bertindak bagi pihaknya. Klik Approve request.",
      ),
      target: { selector: "button", text: "Approve request" },
      page: PAGE,
      check: { kind: "request", method: "POST", path: ACTION("approve-request") },
    },
    {
      id: "acknowledge",
      title: t("HR acknowledgement", "Pengakuan HR"),
      body: t(
        "Approval alone does not start hiring: HR must acknowledge it. Click Acknowledge (HR).",
        "Kelulusan sahaja tidak memulakan pengambilan: HR mesti mengakuinya. Klik Acknowledge (HR).",
      ),
      target: { selector: "button", text: "Acknowledge (HR)" },
      page: PAGE,
      check: { kind: "request", method: "POST", path: ACTION("acknowledge") },
    },
    {
      id: "add-candidate",
      title: t("Add the first candidate", "Tambah calon pertama"),
      body: t(
        "Stage 3 is unlocked. Click 3 Candidates & Documents on the left, then add DEMO Nur Hidayah, email nur.hidayah@example.test, phone 012-345 6789, source JobStreet, then Add candidate.",
        "Peringkat 3 telah dibuka. Klik 3 Candidates & Documents di sebelah kiri, kemudian tambah DEMO Nur Hidayah, e-mel nur.hidayah@example.test, telefon 012-345 6789, sumber JobStreet, kemudian Add candidate.",
      ),
      target: [{ selector: "label", text: "Candidate full name" }, { selector: 'nav[aria-label="Recruitment stages"] button', text: "Candidates & Documents" }],
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: ACTION("add-candidate"),
        validate: (req) => {
          const i = ((req.body?.input ?? {}) as Record<string, unknown>);
          return rules(
            [norm(i.fullName) === "DEMO NUR HIDAYAH", t("The candidate is DEMO Nur Hidayah.", "Calonnya ialah DEMO Nur Hidayah.")],
            [norm(i.email) === "NUR.HIDAYAH@EXAMPLE.TEST", t("The email is nur.hidayah@example.test.", "E-melnya nur.hidayah@example.test.")],
            [norm(i.source) === "JOBSTREET", t("The source is JobStreet.", "Sumbernya JobStreet.")],
          );
        },
      },
    },
    {
      id: "q-next",
      title: t("Before the interview", "Sebelum temu duga"),
      body: t(
        "What must happen before DEMO Nur Hidayah can move to interview?",
        "Apakah yang mesti berlaku sebelum DEMO Nur Hidayah boleh ke temu duga?",
      ),
      page: PAGE,
      check: {
        kind: "choice",
        options: [
          t("Her CV and application form are uploaded and verified by HR", "CV dan borang permohonannya dimuat naik dan disahkan oleh HR"),
          t("The CEO signs her offer letter", "CEO menandatangani surat tawarannya"),
          t("Nothing: interviews can start at once", "Tiada: temu duga boleh bermula serta-merta"),
        ],
        correct: 0,
      },
      hint: t("Read the Candidate documents panel.", "Baca panel Candidate documents."),
      answer: t(
        "The CV and Employment Application Form must be uploaded and verified first.",
        "CV dan Borang Permohonan Pekerjaan mesti dimuat naik dan disahkan dahulu.",
      ),
    },
    readStep(
      "wrap-up",
      t("Request under way", "Permohonan sedang berjalan"),
      t(
        "Request, approval, acknowledgement, candidates. From here HR verifies documents, the requester arranges interviews, the hiring decision is signed, and onboarding ends with the person in the Staff Directory. My recruitment actions lists whatever is waiting on you.",
        "Permohonan, kelulusan, pengakuan, calon. Dari sini HR mengesahkan dokumen, pemohon mengatur temu duga, keputusan pengambilan ditandatangani, dan orientasi berakhir dengan orang itu dalam Staff Directory. My recruitment actions menyenaraikan apa sahaja yang menunggu anda.",
      ),
    ),
  ],
};
