import type { Lesson } from "../types";
import { dialogText, norm, readStep, rules, t, visibleText } from "./helpers";

const PAGE = "/hrms/satisfaction";
const SALES = 900004;
const OPEN_ROUND = 900004;

/** The confidential staff survey: reading it, recording an answer, running a round. */
export const satisfactionLesson: Lesson = {
  id: "employee-satisfaction",
  module: "satisfaction",
  title: t("Employee satisfaction surveys", "Tinjauan kepuasan pekerja"),
  summary: t(
    "Read the eNPS and ESI scores, see why some departments are withheld, record a paper response and start a new survey round.",
    "Baca skor eNPS dan ESI, fahami mengapa sesetengah jabatan disembunyikan, rekod jawapan bertulis dan mulakan pusingan tinjauan baharu.",
  ),
  minutes: 5,
  startPath: PAGE,
  steps: [
    readStep(
      "intro",
      t("Two scores, one survey", "Dua skor, satu tinjauan"),
      t(
        "Each survey round gives two numbers. eNPS asks how likely staff are to recommend the company, from 0 to 10: the share of promoters (9 and 10) minus the share of detractors (0 to 6). ESI is overall satisfaction, as a percentage. Answers are anonymous: only the department is kept.",
        "Setiap pusingan tinjauan memberi dua nombor. eNPS bertanya sejauh mana kakitangan akan mengesyorkan syarikat, dari 0 hingga 10: peratus promoter (9 dan 10) tolak peratus detractor (0 hingga 6). ESI ialah kepuasan keseluruhan, dalam peratus. Jawapan adalah tanpa nama: hanya jabatan disimpan.",
      ),
    ),
    {
      id: "q-enps",
      title: t("Read the score", "Baca skor"),
      body: t("The open round is Q4 2026. What is its overall eNPS?", "Pusingan yang dibuka ialah Q4 2026. Berapakah eNPS keseluruhannya?"),
      page: PAGE,
      check: { kind: "choice", options: [t("46", "46"), t("67", "67"), t("84.1", "84.1")], correct: 1 },
      hint: t(
        "84.1% is the ESI, the other tile. 46 was the previous round, on the trend chart.",
        "84.1% ialah ESI, jubin yang satu lagi. 46 ialah pusingan sebelumnya, pada carta trend.",
      ),
      answer: t("67, on the Overall eNPS Advocacy tile.", "67, pada jubin Overall eNPS Advocacy."),
    },
    {
      id: "q-withheld",
      title: t("Withheld departments", "Jabatan yang disembunyikan"),
      body: t(
        "In Scores by Department, Technical shows withheld. Why?",
        "Dalam Scores by Department, Technical menunjukkan withheld. Mengapa?",
      ),
      page: PAGE,
      check: {
        kind: "choice",
        options: [
          t("Nobody in Technical answered", "Tiada sesiapa dalam Technical menjawab"),
          t("Fewer than 4 answered, so a score could point to a person", "Kurang daripada 4 menjawab, jadi skor boleh menunjuk kepada seseorang"),
          t("Technical staff are left out of surveys", "Kakitangan Technical dikecualikan daripada tinjauan"),
        ],
        correct: 1,
      },
      hint: t("Read the Respondent confidentiality note at the top.", "Baca nota Respondent confidentiality di bahagian atas."),
      answer: t(
        "With fewer than 4 answers a team score could identify someone, so the server withholds it.",
        "Dengan kurang daripada 4 jawapan, skor pasukan boleh mengenal pasti seseorang, jadi pelayan menyembunyikannya.",
      ),
    },
    {
      id: "open-record",
      title: t("Record a paper answer", "Rekod jawapan bertulis"),
      body: t(
        "Some staff answer on paper. HR keys those in. Click Record Response.",
        "Sesetengah kakitangan menjawab di atas kertas. HR memasukkannya. Klik Record Response.",
      ),
      target: { selector: "button", text: "Record Response" },
      page: PAGE,
      check: { kind: "dom", test: () => dialogText().includes("Record Response") },
    },
    {
      id: "record",
      title: t("Key it in", "Masukkannya"),
      body: t(
        "The form is from Sales and scored 9 for recommending the company. Choose Sales, enter 9, then click Record. Leave the other questions as they are.",
        "Borang itu dari Sales dan memberi skor 9 untuk mengesyorkan syarikat. Pilih Sales, masukkan 9, kemudian klik Record. Biarkan soalan lain seperti sedia ada.",
      ),
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hrms\/survey\/responses$/,
        validate: (req) =>
          rules(
            [req.body?.roundId === OPEN_ROUND, t("Record it in the open Q4 2026 round.", "Rekod dalam pusingan Q4 2026 yang dibuka.")],
            [req.body?.departmentId === SALES, t("The department is Sales.", "Jabatannya ialah Sales.")],
            [req.body?.npsScore === 9, t("The recommendation score is 9.", "Skor cadangan ialah 9.")],
          ),
      },
      hint: t("There is no name field, on purpose.", "Tiada ruangan nama, dengan sengaja."),
    },
    {
      id: "q-promoter",
      title: t("How it counts", "Bagaimana ia dikira"),
      body: t("How does the survey count a 9?", "Bagaimanakah tinjauan mengira skor 9?"),
      page: PAGE,
      check: {
        kind: "choice",
        options: [t("Promoter", "Promoter"), t("Passive", "Passive"), t("Detractor", "Detractor")],
        correct: 0,
      },
      hint: t("Look at the ranges beside the bars: 9 to 10, 7 to 8, 0 to 6.", "Lihat julat di sebelah bar: 9 hingga 10, 7 hingga 8, 0 hingga 6."),
      answer: t("Promoter: 9 and 10 raise the eNPS.", "Promoter: 9 dan 10 menaikkan eNPS."),
    },
    {
      id: "open-new-round",
      title: t("Plan the next round", "Rancang pusingan seterusnya"),
      body: t("Click New Round.", "Klik New Round."),
      target: { selector: "button", text: "New Round" },
      page: PAGE,
      check: { kind: "dom", test: () => dialogText().includes("New Survey Round") },
    },
    {
      id: "create-round",
      title: t("Name the round", "Namakan pusingan"),
      body: t(
        "Enter DEMO Pulse Survey Q1 2027 as the Name and Q1 2027 as the Period Label, then Create. The period label is what the trend chart shows.",
        "Masukkan DEMO Pulse Survey Q1 2027 sebagai Name dan Q1 2027 sebagai Period Label, kemudian Create. Period label ialah apa yang ditunjukkan pada carta trend.",
      ),
      page: PAGE,
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hrms\/survey\/rounds$/,
        validate: (req) =>
          rules(
            [norm(req.body?.name) === "DEMO PULSE SURVEY Q1 2027", t("The name is DEMO Pulse Survey Q1 2027.", "Namanya DEMO Pulse Survey Q1 2027.")],
            [norm(req.body?.periodLabel) === "Q1 2027", t("The period label is Q1 2027.", "Period label ialah Q1 2027.")],
          ),
        onPass: (_req, res, memory) => {
          memory.roundId = (res as { id: number }).id;
        },
      },
    },
    {
      id: "pick-round",
      title: t("Select it", "Pilihnya"),
      body: t(
        "A new round starts as a draft, closed to answers. Choose Q1 2027 in the round list at the top.",
        "Pusingan baharu bermula sebagai draf, tertutup kepada jawapan. Pilih Q1 2027 dalam senarai pusingan di atas.",
      ),
      target: '[data-tour="survey-round"]',
      page: PAGE,
      check: { kind: "dom", test: () => visibleText('[data-tour="survey-round"]').includes("Q1 2027") },
    },
    {
      id: "open-round",
      title: t("Open it", "Bukanya"),
      body: t("When the survey goes out, click Open for responses.", "Apabila tinjauan diedarkan, klik Open for responses."),
      target: { selector: "button", text: "Open for responses" },
      page: PAGE,
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hrms\/survey\/rounds\/\d+$/,
        validate: (req, memory) =>
          rules(
            [req.path.endsWith(`/${memory.roundId}`), t("Open the round you just created.", "Buka pusingan yang baru anda cipta.")],
            [req.body?.status === "open", t("Set it to open.", "Tetapkan kepada open.")],
          ),
      },
    },
    readStep(
      "wrap-up",
      t("Survey covered", "Tinjauan diuruskan"),
      t(
        "Read eNPS and ESI, respect the withheld rows, key in paper answers without names, and open a round when the survey goes out. Written comments are kept private and never shown in reports.",
        "Baca eNPS dan ESI, hormati baris yang disembunyikan, masukkan jawapan bertulis tanpa nama, dan buka pusingan apabila tinjauan diedarkan. Komen bertulis disimpan secara peribadi dan tidak pernah dipaparkan dalam laporan.",
      ),
    ),
  ],
};
