import { formatFteRm, fteReference } from "@workspace/db/fte-ics";
import type { Lesson, LessonStep, Text } from "../types";
import {
  DEMO_HR,
  DEMO_MISSING,
  DEMO_REVIEWERS,
  DEMO_STAFF,
  DEMO_WARNING_CODE,
  FTE_CYCLE_IDS,
  FTE_LESSON_IDS,
  demoFigures,
  demoTotals,
  fteThisMonth,
} from "../fixtures/fteIcs";
import { goStep, readStep, rules, t } from "./helpers";

/* FTE & ICS payroll, one lesson per role: HR prepares and sends each
   department, the department's reviewer signs or returns it, and the CEO
   approves the company report or rejects it naming departments. Each lesson
   plays its role on invented payroll (fixtures/fteIcs.ts), and they are
   listed only for people with FTE & ICS access. */

const PAGE = "/fte-ics";
const cyclePage = (id: number) => `${PAGE}/cycles/${id}`;
const cycleApi = (id: number, rest = "") => new RegExp(`^/api/fte-ics/cycles/${id}${rest}$`);
const rm = (sen: number) => `RM ${formatFteRm(sen)}`;

/** A question on the card, worked from what the screen shows. */
const choice = (id: string, title: Text, body: Text, options: Text[], correct: number, why: Text, extra: Partial<LessonStep> = {}): LessonStep => ({
  id,
  title,
  body,
  check: { kind: "choice", options, correct, why },
  ...extra,
});

const nav = (href: string) => [`[data-tour="nav:${href}"]`, '[data-tour="nav-group:FTE & ICS Administration"]'];

/* ─── HR: prepare and send a department ─── */

const OPENED = FTE_CYCLE_IDS.opened;
const opsReviewer = DEMO_REVIEWERS.operation.name;
const warned = DEMO_STAFF.find((s) => s.code === DEMO_WARNING_CODE)!;
const aina = DEMO_STAFF.find((s) => s.code === "DEMO-101")!;
const ainaFigures = demoFigures(aina);

export const fteHrLesson: Lesson = {
  id: FTE_LESSON_IDS.hr,
  module: "fte",
  title: t("Prepare FTE & ICS payroll (HR)", "Sediakan gaji FTE & ICS (HR)"),
  summary: t(
    "Open a company's payroll month, upload a department's Infotech Excel, check its warnings and send it to the department reviewer. Then check who is not paid yet and find approved payroll.",
    "Buka bulan gaji sebuah syarikat, muat naik Excel Infotech sebuah jabatan, semak amarannya dan hantar kepada penyemak jabatan. Kemudian semak siapa yang belum dibayar dan cari gaji yang telah diluluskan.",
  ),
  minutes: 8,
  startPath: PAGE,
  steps: [
    readStep(
      "intro",
      t("How FTE & ICS payroll moves", "Bagaimana gaji FTE & ICS bergerak"),
      t(
        "Each month has one payroll cycle per company: Lenog Sdn Bhd (LSB) and Lenog Plant Services (LPS). A cycle has five departments. HR uploads each department's Infotech Excel and sends it to that department's one reviewer. When every department is reviewed or not applicable, the company report goes to the CEO to approve. In this lesson you are HR. Every person and figure here is invented.",
        "Setiap bulan ada satu kitaran gaji bagi setiap syarikat: Lenog Sdn Bhd (LSB) dan Lenog Plant Services (LPS). Satu kitaran ada lima jabatan. HR memuat naik Excel Infotech setiap jabatan dan menghantarnya kepada seorang penyemak jabatan itu. Apabila setiap jabatan telah disemak atau tidak berkenaan, laporan syarikat dihantar kepada CEO untuk diluluskan. Dalam pelajaran ini anda ialah HR. Semua orang dan angka di sini adalah rekaan.",
      ),
    ),
    {
      id: "open-cycle",
      title: t("Open this month for LSB", "Buka bulan ini untuk LSB"),
      body: t(
        "Under Open a payroll cycle, the form is already set to Lenog Sdn Bhd (LSB) and this month. Press Open cycle.",
        "Di bawah Open a payroll cycle, borang sudah ditetapkan kepada Lenog Sdn Bhd (LSB) dan bulan ini. Tekan Open cycle.",
      ),
      target: { selector: "button", text: "Open cycle" },
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/fte-ics\/cycles$/,
        validate: (req) =>
          rules(
            [req.body?.company === "LSB", t("Choose Lenog Sdn Bhd (LSB) as the company.", "Pilih Lenog Sdn Bhd (LSB) sebagai syarikat.")],
            [req.body?.period === fteThisMonth(), t("Keep the payroll month on this month.", "Kekalkan bulan gaji pada bulan ini.")],
          ),
      },
    },
    readStep(
      "departments",
      t("Five departments", "Lima jabatan"),
      t(
        `The cycle shows a tab for each department, each with its status. Operation is open. Its reviewer is ${opsReviewer}. One Excel per department covers its FTE and ICS staff together.`,
        `Kitaran ini menunjukkan tab bagi setiap jabatan, masing-masing dengan statusnya. Operation sedang dibuka. Penyemaknya ialah ${opsReviewer}. Satu Excel bagi setiap jabatan merangkumi kakitangan FTE dan ICS bersama.`,
      ),
      { target: '[role="tablist"]', page: cyclePage(OPENED) },
    ),
    {
      id: "upload",
      title: t("Upload the Infotech Excel", "Muat naik Excel Infotech"),
      body: t(
        "Press Upload Infotech Excel. At work you choose the department's Monthly PayRoll Summary (Format 2) file. In this lesson a demo file loads instead, and nothing is read from your computer.",
        "Tekan Upload Infotech Excel. Di tempat kerja anda memilih fail Monthly PayRoll Summary (Format 2) jabatan itu. Dalam pelajaran ini fail demo dimuatkan, dan tiada apa dibaca dari komputer anda.",
      ),
      target: { selector: "button", text: "Upload Infotech Excel" },
      page: cyclePage(OPENED),
      check: { kind: "request", method: "POST", path: cycleApi(OPENED, "/departments/operation/upload") },
    },
    choice(
      "q-warning",
      t("A warning", "Satu amaran"),
      t(
        `The file was read, with one warning: ${warned.name}'s Nett Wages is RM 50.00 more than the formula gives. Errors stop a file; warnings don't. What should you do?`,
        `Fail telah dibaca, dengan satu amaran: Nett Wages ${warned.name} RM 50.00 lebih daripada formula. Ralat menghalang fail; amaran tidak. Apakah yang patut anda lakukan?`,
      ),
      [
        t("Ignore it and send the file on.", "Abaikan dan hantar fail."),
        t(
          "Check the figure with Infotech. If the file is right, tick the box to confirm it. If not, upload a corrected file.",
          "Semak angka itu dengan Infotech. Jika fail betul, tandakan kotak untuk mengesahkannya. Jika tidak, muat naik fail yang dibetulkan.",
        ),
        t("Leave it for the CEO to correct.", "Biarkan CEO membetulkannya."),
      ],
      1,
      t(
        "A warning means something looks unusual. HR checks it before sending; the reviewer and CEO see that HR confirmed it.",
        "Amaran bermaksud sesuatu kelihatan luar biasa. HR menyemaknya sebelum menghantar; penyemak dan CEO melihat bahawa HR telah mengesahkannya.",
      ),
      { target: { selector: "li", text: "Nett Wages" }, page: cyclePage(OPENED) },
    ),
    {
      id: "accept-warnings",
      title: t("Confirm the warning", "Sahkan amaran"),
      body: t(
        "Say Infotech confirmed the RM 50.00 is a back pay adjustment. Tick I checked the warnings and the file is right.",
        "Katakan Infotech mengesahkan RM 50.00 itu ialah pelarasan tunggakan gaji. Tandakan I checked the warnings and the file is right.",
      ),
      target: { selector: "label", text: "I checked the warnings" },
      page: cyclePage(OPENED),
      check: {
        kind: "request",
        method: "PUT",
        path: cycleApi(OPENED, "/departments/operation"),
        validate: (req) =>
          rules([req.body?.warningsAccepted === true, t("Tick the box, don't clear it.", "Tandakan kotak, jangan kosongkannya.")]),
      },
    },
    {
      id: "send",
      title: t("Send it to the reviewer", "Hantar kepada penyemak"),
      body: t(
        `The send button is ready now. Press Send to ${opsReviewer}. They receive an email asking them to review.`,
        `Butang hantar kini sedia. Tekan Send to ${opsReviewer}. Mereka menerima e-mel meminta mereka menyemak.`,
      ),
      target: { selector: "button", text: `Send to ${opsReviewer}` },
      page: cyclePage(OPENED),
      check: {
        kind: "request",
        method: "POST",
        path: cycleApi(OPENED, "/departments/operation/actions"),
        validate: (req) => rules([req.body?.action === "send", t("Send the department to its reviewer.", "Hantar jabatan kepada penyemaknya.")]),
      },
    },
    choice(
      "q-where",
      t("Where is it now?", "Di manakah ia sekarang?"),
      t("Operation now shows With reviewer. What happens next?", "Operation kini menunjukkan With reviewer. Apakah yang berlaku seterusnya?"),
      [
        t("The CEO approves it straight away.", "CEO terus meluluskannya."),
        t(
          `${opsReviewer} signs the review, or returns it to HR with a reason. The CEO gets the company report only once all five departments are reviewed or not applicable.`,
          `${opsReviewer} menandatangani semakan, atau memulangkannya kepada HR dengan sebab. CEO hanya menerima laporan syarikat apabila kelima-lima jabatan telah disemak atau tidak berkenaan.`,
        ),
        t("It is paid now.", "Ia dibayar sekarang."),
      ],
      1,
      t("Each department has its own reviewer first. The CEO sees one combined report per company.", "Setiap jabatan ada penyemaknya sendiri dahulu. CEO melihat satu laporan gabungan bagi setiap syarikat."),
      { page: cyclePage(OPENED) },
    ),
    goStep(
      "open-tracker",
      t("Who is not paid yet?", "Siapa yang belum dibayar?"),
      t(
        "At the top of the cycle, a line counts the active people in the Employee Directory who are in no payroll file this month. Click Open the staff tracker.",
        "Di bahagian atas kitaran, satu baris mengira orang aktif dalam Employee Directory yang tiada dalam mana-mana fail gaji bulan ini. Klik Open the staff tracker.",
      ),
      /^\/fte-ics\/tracker$/,
      { target: { selector: "a", text: "Open the staff tracker" }, page: cyclePage(OPENED) },
    ),
    choice(
      "q-missing",
      t("Not included", "Tidak dimasukkan"),
      t(
        `${DEMO_MISSING.name} (${DEMO_MISSING.department}) shows Not included, though you just sent Operation. The other LSB departments are not uploaded yet, so their staff show it too. What do you do about ${DEMO_MISSING.name}?`,
        `${DEMO_MISSING.name} (${DEMO_MISSING.department}) menunjukkan Not included, walaupun anda baru menghantar Operation. Jabatan LSB lain belum dimuat naik, jadi kakitangan mereka juga menunjukkannya. Apakah yang anda lakukan tentang ${DEMO_MISSING.name}?`,
      ),
      [
        t("Nothing. The system blocks the payroll until he is added.", "Tiada apa. Sistem menghalang gaji sehingga dia ditambah."),
        t(
          "Check with Infotech or his manager. If he should be paid, recall Operation and upload a corrected file. The tracker only warns; it never blocks.",
          "Semak dengan Infotech atau pengurusnya. Jika dia patut dibayar, tarik balik Operation dan muat naik fail yang dibetulkan. Penjejak hanya memberi amaran; ia tidak pernah menghalang.",
        ),
        t("Ask the CEO to add him to the company report.", "Minta CEO menambahnya ke laporan syarikat."),
      ],
      1,
      t(
        "The tracker compares the payroll files with the Employee Directory and only warns. HR decides, and corrects the file if needed.",
        "Penjejak membandingkan fail gaji dengan Employee Directory dan hanya memberi amaran. HR membuat keputusan, dan membetulkan fail jika perlu.",
      ),
      { target: { selector: "tr", text: DEMO_MISSING.name }, page: `${PAGE}/tracker` },
    ),
    goStep(
      "open-approved",
      t("Approved Payroll", "Gaji Diluluskan"),
      t(
        "In the menu, under FTE & ICS Administration, open Approved Payroll.",
        "Dalam menu, di bawah FTE & ICS Administration, buka Approved Payroll.",
      ),
      /^\/fte-ics\/approved$/,
      { target: nav(`${PAGE}/approved`) },
    ),
    {
      id: "search-approved",
      title: t("Find one person", "Cari seorang"),
      body: t(
        `Every employee line of each approved company report is listed here. Type ${aina.code} in the Code or name box and press Search.`,
        `Setiap baris pekerja daripada setiap laporan syarikat yang diluluskan disenaraikan di sini. Taip ${aina.code} dalam kotak Code or name dan tekan Search.`,
      ),
      target: 'input[placeholder="LENOG001"]',
      page: `${PAGE}/approved`,
      check: {
        kind: "request",
        method: "GET",
        path: /^\/api\/fte-ics\/approved$/,
        when: (req) => !!req.query.get("q"),
        validate: (req) =>
          rules([
            (req.query.get("q") ?? "").trim().toUpperCase() === aina.code,
            t(`Search for ${aina.code}.`, `Cari ${aina.code}.`),
          ]),
      },
    },
    choice(
      "q-nett",
      t("Read the line", "Baca baris itu"),
      t(`What Nett Wages was ${aina.name} paid last month?`, `Berapakah Nett Wages yang dibayar kepada ${aina.name} bulan lepas?`),
      [
        t(rm(ainaFigures.totSal), rm(ainaFigures.totSal)),
        t(rm(ainaFigures.nett), rm(ainaFigures.nett)),
        t(rm(ainaFigures.totalCost), rm(ainaFigures.totalCost)),
      ],
      1,
      t(
        "Nett Wages is the column after the employee's deductions. Tot Sal is the salary before them, and Total Cost adds the employer's share.",
        "Nett Wages ialah lajur selepas potongan pekerja. Tot Sal ialah gaji sebelum potongan, dan Total Cost menambah bahagian majikan.",
      ),
      { page: `${PAGE}/approved` },
    ),
    readStep(
      "wrap-up",
      t("Done", "Selesai"),
      t(
        "You opened a cycle, uploaded and checked a department's file, and sent it for review. If a reviewer or the CEO returns a department, it shows Returned to HR with their reason: upload a corrected file and send it again. Approved Payroll can be exported to Excel.",
        "Anda telah membuka kitaran, memuat naik dan menyemak fail jabatan, dan menghantarnya untuk semakan. Jika penyemak atau CEO memulangkan jabatan, ia menunjukkan Returned to HR dengan sebab mereka: muat naik fail yang dibetulkan dan hantar semula. Approved Payroll boleh dieksport ke Excel.",
      ),
    ),
  ],
};

/* ─── Reviewer: sign a department's review ─── */

const LPS = FTE_CYCLE_IDS.lpsThis;
const lpsOps = () => demoTotals("LPS", fteThisMonth(), ["operation"]);

export const fteReviewerLesson: Lesson = {
  id: FTE_LESSON_IDS.reviewer,
  module: "fte",
  title: t("Review a department's payroll", "Semak gaji jabatan"),
  summary: t(
    "As a department reviewer, open the payroll HR sent you, check its totals and sign the review, or know when to return it.",
    "Sebagai penyemak jabatan, buka gaji yang dihantar HR kepada anda, semak jumlahnya dan tandatangan semakan, atau tahu bila perlu memulangkannya.",
  ),
  minutes: 4,
  startPath: PAGE,
  steps: [
    readStep(
      "intro",
      t("You are a reviewer", "Anda seorang penyemak"),
      t(
        `In this lesson you are the Operation Department reviewer. Each department has one reviewer, and you see only your own department. ${DEMO_HR.name} from HR has sent you this month's Lenog Plant Services payroll.`,
        `Dalam pelajaran ini anda ialah penyemak Operation Department. Setiap jabatan ada seorang penyemak, dan anda hanya melihat jabatan anda sendiri. ${DEMO_HR.name} dari HR telah menghantar gaji Lenog Plant Services bulan ini kepada anda.`,
      ),
    ),
    goStep(
      "open-review",
      t("Open what waits for you", "Buka yang menunggu anda"),
      t("Under Waiting for you, press Open beside Review Operation Department.", "Di bawah Waiting for you, tekan Open di sebelah Review Operation Department."),
      new RegExp(`^${cyclePage(LPS)}$`),
      { target: { selector: "li", text: "Review Operation Department", then: "a" }, page: PAGE },
    ),
    choice(
      "q-totals",
      t("Check the totals", "Semak jumlah"),
      t(
        "The strip above the table totals the department. Each employee line is below it. What is Operation's Nett Wages total?",
        "Jalur di atas jadual menjumlahkan jabatan. Setiap baris pekerja ada di bawahnya. Berapakah jumlah Nett Wages Operation?",
      ),
      [
        t(rm(lpsOps().figures.totSal), rm(lpsOps().figures.totSal)),
        t(rm(lpsOps().figures.totalCost), rm(lpsOps().figures.totalCost)),
        t(rm(lpsOps().figures.nett), rm(lpsOps().figures.nett)),
      ],
      2,
      t("Nett Wages is what the staff receive, after their own deductions.", "Nett Wages ialah apa yang diterima kakitangan, selepas potongan mereka sendiri."),
      { target: '[aria-label="Operation Department totals"]', page: cyclePage(LPS) },
    ),
    choice(
      "q-return",
      t("Sign or return", "Tandatangan atau pulangkan"),
      t("When should you press Return to HR instead of signing?", "Bilakah anda patut menekan Return to HR dan bukannya menandatangani?"),
      [
        t(
          "When a figure looks wrong or someone is missing. Write the reason in the note; HR corrects the file and sends a new version.",
          "Apabila angka kelihatan salah atau seseorang tiada. Tulis sebab dalam nota; HR membetulkan fail dan menghantar versi baharu.",
        ),
        t("Never. Reviewers must always sign.", "Tidak pernah. Penyemak mesti sentiasa menandatangani."),
        t("When you are busy this week.", "Apabila anda sibuk minggu ini."),
      ],
      0,
      t("Return needs a reason HR can act on. Your signature means you checked the figures.", "Pulangan memerlukan sebab yang boleh diambil tindakan oleh HR. Tandatangan anda bermaksud anda telah menyemak angka."),
      { target: { selector: "button", text: "Return to HR" }, page: cyclePage(LPS) },
    ),
    {
      id: "sign",
      title: t("Sign the review", "Tandatangan semakan"),
      body: t(
        "The figures are right. Press Sign review, then OK to confirm. Your name and the time go on the department and company reports.",
        "Angka-angka betul. Tekan Sign review, kemudian OK untuk mengesahkan. Nama anda dan masanya dicatat pada laporan jabatan dan syarikat.",
      ),
      target: { selector: "button", text: "Sign review" },
      page: cyclePage(LPS),
      check: {
        kind: "request",
        method: "POST",
        path: cycleApi(LPS, "/departments/operation/actions"),
        validate: (req) => rules([req.body?.action === "sign", t("Sign the review.", "Tandatangan semakan.")]),
      },
    },
    readStep(
      "wrap-up",
      t("Done", "Selesai"),
      t(
        "Operation now shows Reviewed. When every department of the company is reviewed or not applicable, the company report goes to the CEO by itself. You can't sign a department you sent yourself, and if the CEO rejects your department it comes back to HR, then to you again.",
        "Operation kini menunjukkan Reviewed. Apabila setiap jabatan syarikat telah disemak atau tidak berkenaan, laporan syarikat dihantar kepada CEO dengan sendirinya. Anda tidak boleh menandatangani jabatan yang anda hantar sendiri, dan jika CEO menolak jabatan anda ia kembali kepada HR, kemudian kepada anda semula.",
      ),
    ),
  ],
};

/* ─── CEO: approve, or reject naming departments ─── */

const LSB = FTE_CYCLE_IDS.lsbThis;
const lsbAll = () => demoTotals("LSB", fteThisMonth(), ["operation", "hr", "finance", "project", "smt"]);
const reference = (company: "LPS" | "LSB") => fteReference(company, fteThisMonth());

export const fteCeoLesson: Lesson = {
  id: FTE_LESSON_IDS.ceo,
  module: "fte",
  title: t("Approve the company payroll (CEO)", "Luluskan gaji syarikat (CEO)"),
  summary: t(
    "As the CEO, read a company report, reject it naming the department that must be corrected, and approve and sign the other company's report.",
    "Sebagai CEO, baca laporan syarikat, tolak dengan menamakan jabatan yang mesti dibetulkan, dan luluskan serta tandatangan laporan syarikat yang lain.",
  ),
  minutes: 5,
  startPath: PAGE,
  steps: [
    readStep(
      "intro",
      t("You are the CEO", "Anda ialah CEO"),
      t(
        "In this lesson you are the CEO. Each month you receive two company reports, one for Lenog Sdn Bhd (LSB) and one for Lenog Plant Services (LPS). Each combines every department, already signed by its reviewer, with one grand total.",
        "Dalam pelajaran ini anda ialah CEO. Setiap bulan anda menerima dua laporan syarikat, satu untuk Lenog Sdn Bhd (LSB) dan satu untuk Lenog Plant Services (LPS). Setiap laporan menggabungkan semua jabatan, yang telah ditandatangani oleh penyemaknya, dengan satu jumlah besar.",
      ),
    ),
    goStep(
      "open-lsb",
      t("Open the LSB report", "Buka laporan LSB"),
      t("Under Payroll cycles, click the LSB reference for this month.", "Di bawah Payroll cycles, klik rujukan LSB untuk bulan ini."),
      new RegExp(`^${cyclePage(LSB)}$`),
      { target: () => ({ selector: "a", text: reference("LSB") }), page: PAGE },
    ),
    choice(
      "q-grand",
      t("Read the grand total", "Baca jumlah besar"),
      t(
        "The company report lists each department with its reviewer, and the grand total at the bottom. What is the grand total Nett Wages?",
        "Laporan syarikat menyenaraikan setiap jabatan dengan penyemaknya, dan jumlah besar di bawah. Berapakah jumlah besar Nett Wages?",
      ),
      [
        t(rm(lsbAll().figures.nett), rm(lsbAll().figures.nett)),
        t(rm(lsbAll().costWithHrdf), rm(lsbAll().costWithHrdf)),
        t(rm(lsbAll().figures.totSal), rm(lsbAll().figures.totSal)),
      ],
      0,
      t("Nett Wages is the third money column. Total Cost + HRDF is what the company pays in all.", "Nett Wages ialah lajur wang ketiga. Total Cost + HRDF ialah jumlah keseluruhan yang dibayar syarikat."),
      { target: { selector: "tr", text: "Grand total" }, page: cyclePage(LSB) },
    ),
    {
      id: "reject",
      title: t("Reject one department", "Tolak satu jabatan"),
      body: t(
        "Say Finance's figures need correcting. Under Your decision, write the reason in the note (for example: Finance overtime is missing), tick Finance Department, and press Reject and return the chosen departments.",
        "Katakan angka Finance perlu dibetulkan. Di bawah Your decision, tulis sebab dalam nota (contohnya: Finance overtime is missing), tandakan Finance Department, dan tekan Reject and return the chosen departments.",
      ),
      target: { selector: "label", text: "Finance Department" },
      page: cyclePage(LSB),
      check: {
        kind: "request",
        method: "POST",
        path: cycleApi(LSB, "/actions"),
        validate: (req) => {
          const chosen = Array.isArray(req.body?.departments) ? (req.body.departments as string[]) : [];
          return rules(
            [req.body?.action === "reject", t("Reject this report; you approve the other company's later.", "Tolak laporan ini; anda meluluskan laporan syarikat lain kemudian.")],
            [chosen.length === 1 && chosen[0] === "finance", t("Tick Finance Department only.", "Tandakan Finance Department sahaja.")],
            [String(req.body?.comment ?? "").trim().length >= 3, t("Write the reason HR will see.", "Tulis sebab yang akan dilihat HR.")],
          );
        },
      },
    },
    choice(
      "q-after",
      t("What happens now?", "Apa yang berlaku sekarang?"),
      t("You rejected the report naming Finance. What happens next?", "Anda menolak laporan dengan menamakan Finance. Apakah yang berlaku seterusnya?"),
      [
        t(
          "Only Finance goes back to HR with your reason. The other departments stay reviewed. Once HR corrects Finance and its reviewer signs again, you receive company report 2.",
          "Hanya Finance kembali kepada HR dengan sebab anda. Jabatan lain kekal disemak. Selepas HR membetulkan Finance dan penyemaknya menandatangani semula, anda menerima laporan syarikat 2.",
        ),
        t("Every department starts again from HR.", "Setiap jabatan bermula semula daripada HR."),
        t("The month's payroll is cancelled.", "Gaji bulan itu dibatalkan."),
      ],
      0,
      t("A rejection returns only the departments you name, so the rest isn't redone.", "Penolakan hanya memulangkan jabatan yang anda namakan, jadi yang lain tidak perlu dibuat semula."),
      { target: { selector: '[role="tab"]', text: "Finance" }, page: cyclePage(LSB) },
    ),
    goStep(
      "back",
      t("Back to the list", "Kembali ke senarai"),
      t("Click Payroll cycles above the report to go back.", "Klik Payroll cycles di atas laporan untuk kembali."),
      /^\/fte-ics$/,
      { target: { selector: "a", text: "Payroll cycles" }, page: cyclePage(LSB) },
    ),
    goStep(
      "open-lps",
      t("Open the LPS report", "Buka laporan LPS"),
      t("Now click the LPS reference for this month.", "Sekarang klik rujukan LPS untuk bulan ini."),
      new RegExp(`^${cyclePage(LPS)}$`),
      { target: () => ({ selector: "a", text: reference("LPS") }), page: PAGE },
    ),
    {
      id: "approve",
      title: t("Approve and sign", "Luluskan dan tandatangan"),
      body: t(
        "This report is right. Press Approve and sign, then OK to confirm. The signed PDF is produced and every line is listed in Approved Payroll.",
        "Laporan ini betul. Tekan Approve and sign, kemudian OK untuk mengesahkan. PDF yang ditandatangani dihasilkan dan setiap baris disenaraikan dalam Approved Payroll.",
      ),
      target: { selector: "button", text: "Approve and sign" },
      page: cyclePage(LPS),
      check: {
        kind: "request",
        method: "POST",
        path: cycleApi(LPS, "/actions"),
        validate: (req) => rules([req.body?.action === "approve", t("Approve this report.", "Luluskan laporan ini.")]),
      },
    },
    readStep(
      "wrap-up",
      t("Done", "Selesai"),
      t(
        "The LPS payroll is approved and HR is emailed. You can't approve a report with a department you sent yourself. Approved Payroll and the Staff Payroll Tracker in the menu show what was paid and who is missing.",
        "Gaji LPS telah diluluskan dan HR dimaklumkan melalui e-mel. Anda tidak boleh meluluskan laporan yang mengandungi jabatan yang anda hantar sendiri. Approved Payroll dan Staff Payroll Tracker dalam menu menunjukkan apa yang telah dibayar dan siapa yang tiada.",
      ),
    ),
  ],
};
