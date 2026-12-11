import type { Lesson, LessonStep, SandboxRequest } from "../types";
import { DEMO_SIGNERS, localToday } from "../fixtures/payroll";
import { dialogText, norm, readStep, rules, t, tabSelected } from "./helpers";

const PAGE = "/hr-administration/independant-contractor-payroll";
/** October entries of DEMO Aina Rahman and DEMO Daniel Lim. */
const ENTRIES = [900010, 900020];
const SIGN = /^\/api\/hr-administration\/payroll\/batches\/\d+\/sign$/;

const ticked = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"][aria-label^="Select payroll "]'))
    .filter((el) => el.checked)
    .map((el) => Number(el.getAttribute("aria-label")!.replace("Select payroll ", "")))
    .sort();

const signStep = (step: "prepared" | "reviewed" | "approved", label: string, title: ReturnType<typeof t>, body: ReturnType<typeof t>): LessonStep => ({
  id: `sign-${step}`,
  title,
  body,
  target: { selector: "button", text: `Sign as ${label}` },
  page: PAGE,
  check: {
    kind: "request",
    method: "POST",
    path: SIGN,
    validate: (req: SandboxRequest) =>
      rules([req.body?.step === step, t(`Sign the ${label} step.`, `Tandatangani langkah ${label}.`)]),
  },
});

/** Paying outside contractors: from register entries to a signed, paid batch report. */
export const payrollLesson: Lesson = {
  id: "contractor-payroll",
  module: "payroll",
  title: t("Pay independent contractors", "Bayar kontraktor bebas"),
  summary: t(
    "Put a month's contractor entries into a batch report, sign it through Prepared, Reviewed and Approved, send it for payment and confirm the payment.",
    "Masukkan entri kontraktor sebulan ke dalam laporan kelompok, tandatangan melalui Prepared, Reviewed dan Approved, hantar untuk bayaran dan sahkan bayaran.",
  ),
  minutes: 7,
  startPath: PAGE,
  steps: [
    readStep(
      "intro",
      t("How contractors get paid", "Bagaimana kontraktor dibayar"),
      t(
        "Each month's contractor pay is keyed into the Payroll Register. Nothing is paid from the register itself: entries are grouped into a batch report, which three people sign before HR sends it for payment. Every contractor, NRIC and bank account here is invented.",
        "Gaji kontraktor setiap bulan dimasukkan ke dalam Payroll Register. Tiada bayaran dibuat terus dari daftar: entri dikumpulkan ke dalam laporan kelompok, yang ditandatangani oleh tiga orang sebelum HR menghantarnya untuk bayaran. Semua kontraktor, NRIC dan akaun bank di sini adalah rekaan.",
      ),
    ),
    {
      id: "open-register",
      title: t("Open the register", "Buka daftar"),
      body: t("Click the Payroll Register tab.", "Klik tab Payroll Register."),
      target: { selector: '[role="tab"]', text: "Payroll Register" },
      page: PAGE,
      check: { kind: "dom", test: () => tabSelected("Payroll Register") },
    },
    {
      id: "filter-month",
      title: t("Show one month", "Papar satu bulan"),
      body: t(
        "A batch usually covers one month. Choose October in the Payroll month filter.",
        "Satu kelompok biasanya meliputi satu bulan. Pilih October dalam penapis Payroll month.",
      ),
      target: 'select[aria-label="Payroll month filter"]',
      page: PAGE,
      check: {
        kind: "dom",
        test: () => document.querySelector<HTMLSelectElement>('select[aria-label="Payroll month filter"]')?.value === "10",
      },
    },
    {
      id: "tick-entries",
      title: t("Pick the entries", "Pilih entri"),
      body: t(
        "This batch is for two people only. Tick the boxes for DEMO - Aina Rahman and DEMO - Daniel Lim, and no one else.",
        "Kelompok ini untuk dua orang sahaja. Tandakan kotak untuk DEMO - Aina Rahman dan DEMO - Daniel Lim, dan tiada orang lain.",
      ),
      target: 'input[aria-label="Select payroll 900010"]',
      page: PAGE,
      check: { kind: "dom", test: () => ticked().join() === ENTRIES.join() },
      hint: t(
        "The tick boxes are in the first column. They are at the bottom of the October list.",
        "Kotak tanda berada di lajur pertama. Ia di bahagian bawah senarai October.",
      ),
    },
    {
      id: "open-create",
      title: t("Make the batch report", "Buat laporan kelompok"),
      body: t("Click Create batch report (2).", "Klik Create batch report (2)."),
      target: { selector: "button", text: "Create batch report" },
      page: PAGE,
      check: { kind: "dom", test: () => dialogText().includes("Create payroll batch report") },
    },
    {
      id: "save-batch",
      title: t("Name the signers", "Namakan penandatangan"),
      body: t(
        "Keep the suggested name. Choose yourself as Approver and as Reviewer, then Save batch report. At work these are two other people: the Approver must hold the Management role, and only the people named here can sign.",
        "Kekalkan nama yang dicadangkan. Pilih diri anda sebagai Approver dan Reviewer, kemudian Save batch report. Di tempat kerja mereka ialah dua orang lain: Approver mesti mempunyai peranan Management, dan hanya orang yang dinamakan di sini boleh menandatangan.",
      ),
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hr-administration\/payroll\/batches$/,
        validate: (req) => {
          const b = req.body ?? {};
          const ids = ((b.entries as { id: number }[] | undefined) ?? []).map((e) => Number(e.id)).sort();
          const demo = DEMO_SIGNERS.map((s) => s.id);
          return rules(
            [ids.join() === ENTRIES.join(), t("Only the October entries of DEMO - Aina Rahman and DEMO - Daniel Lim.", "Hanya entri October bagi DEMO - Aina Rahman dan DEMO - Daniel Lim.")],
            [norm(b.name) !== "", t("Give the report a name.", "Berikan nama kepada laporan.")],
            [b.approverId != null && !demo.includes(Number(b.approverId)), t("Choose yourself as Approver, so you can sign that step in this practice.", "Pilih diri anda sebagai Approver, supaya anda boleh menandatangan langkah itu dalam latihan ini.")],
            [b.reviewerId != null && !demo.includes(Number(b.reviewerId)), t("Choose yourself as Reviewer too. With no reviewer the review step is left out.", "Pilih diri anda sebagai Reviewer juga. Tanpa reviewer, langkah semakan ditinggalkan.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory.batchId = (res as { id: number }).id;
        },
      },
      hint: t("Your own name is the first in each list.", "Nama anda sendiri yang pertama dalam setiap senarai."),
    },
    {
      id: "open-report",
      title: t("Open the report", "Buka laporan"),
      body: t(
        "The batch is saved under Payroll Batch Reports. Click Show report on it.",
        "Kelompok disimpan di bawah Payroll Batch Reports. Klik Show report padanya.",
      ),
      target: 'button[aria-label^="Show report IC-"]',
      page: PAGE,
      check: { kind: "dom", test: () => dialogText().includes("Report flows") },
    },
    signStep(
      "prepared",
      "Prepared by",
      t("Sign as preparer", "Tandatangan sebagai penyedia"),
      t(
        "Check the names and amounts in the report, then click Sign as Prepared by. Your registered signature goes on the report.",
        "Semak nama dan jumlah dalam laporan, kemudian klik Sign as Prepared by. Tandatangan berdaftar anda diletakkan pada laporan.",
      ),
    ),
    signStep(
      "reviewed",
      "Reviewed by",
      t("Sign as reviewer", "Tandatangan sebagai penyemak"),
      t(
        "The report moves to the reviewer by itself. You are the reviewer here, so click Sign as Reviewed by.",
        "Laporan berpindah kepada penyemak dengan sendirinya. Anda penyemak di sini, jadi klik Sign as Reviewed by.",
      ),
    ),
    signStep(
      "approved",
      "Approved by",
      t("Approve", "Luluskan"),
      t(
        "Last signature: click Sign as Approved by. If something were wrong, Reject with a reason would stop the batch instead.",
        "Tandatangan terakhir: klik Sign as Approved by. Jika ada kesilapan, Reject dengan sebab akan menghentikan kelompok.",
      ),
    ),
    {
      id: "which-status",
      title: t("Is it paid now?", "Adakah ia sudah dibayar?"),
      body: t(
        "The report has all three signatures. What is the payroll status of these two entries now?",
        "Laporan mempunyai ketiga-tiga tandatangan. Apakah status gaji bagi dua entri ini sekarang?",
      ),
      page: PAGE,
      check: {
        kind: "choice",
        options: [
          t("Done, because it is approved", "Done, kerana ia telah diluluskan"),
          t("Pending, until HR confirms the completed payment date", "Pending, sehingga HR mengesahkan tarikh bayaran selesai"),
          t("Back with the preparer for changes", "Kembali kepada penyedia untuk perubahan"),
        ],
        correct: 1,
      },
      hint: t("Approval allows the payment; it does not make it.", "Kelulusan membenarkan bayaran; ia tidak membuat bayaran."),
      answer: t(
        "Pending. It becomes Done only when HR confirms the date the money actually went out.",
        "Pending. Ia menjadi Done hanya apabila HR mengesahkan tarikh wang sebenarnya dibayar.",
      ),
    },
    {
      id: "send-payment",
      title: t("Send for payment", "Hantar untuk bayaran"),
      body: t(
        "The Finalisation flow is open. Enter an Expected payment date of today or later, then click Send for Payment.",
        "Aliran Finalisation telah dibuka. Masukkan Expected payment date hari ini atau kemudian, kemudian klik Send for Payment.",
      ),
      target: 'input[aria-label="Expected payment date"]',
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hr-administration\/payroll\/batches\/\d+\/finalise$/,
        validate: (req) =>
          rules([
            String(req.body?.expectedPaymentDate ?? "") >= localToday(),
            t("The expected payment date cannot be in the past.", "Tarikh jangkaan bayaran tidak boleh pada masa lalu."),
          ]),
      },
    },
    {
      id: "confirm-payment",
      title: t("Confirm the payment", "Sahkan bayaran"),
      body: t(
        "Finance tells you the money went out today. Enter today as the Completed payment date and click Confirm Payment.",
        "Kewangan memberitahu wang telah dibayar hari ini. Masukkan hari ini sebagai Completed payment date dan klik Confirm Payment.",
      ),
      target: 'input[aria-label="Completed payment date"]',
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hr-administration\/payroll\/batches\/\d+\/confirm-payment$/,
        validate: (req) =>
          rules([
            req.body?.paymentDate === localToday(),
            t("Use today's date: the day the money went out.", "Gunakan tarikh hari ini: hari wang dibayar."),
          ]),
      },
    },
    readStep(
      "wrap-up",
      t("Batch paid", "Kelompok dibayar"),
      t(
        "Register, batch, three signatures, send for payment, confirm. Each entry can sit in one active batch only, so it cannot be paid twice. On the real system each signer is emailed when it is their turn.",
        "Daftar, kelompok, tiga tandatangan, hantar untuk bayaran, sahkan. Setiap entri hanya boleh berada dalam satu kelompok aktif, jadi ia tidak boleh dibayar dua kali. Dalam sistem sebenar setiap penandatangan menerima e-mel apabila tiba giliran mereka.",
      ),
    ),
  ],
};
