import type { Lesson } from "../types";
import { readStep, t, tabSelected, visibleText } from "./helpers";

const filterShows = (label: string, value: string) => visibleText(`[data-tour="filter:${label}"]`).trim() === value;

/** Reading the HR Analytics Dashboard: tiles, filters and tabs. */
export const dashboardLesson: Lesson = {
  id: "hr-dashboard",
  module: "staff",
  title: t("HR Analytics Dashboard", "Papan Pemuka Analitik HR"),
  summary: t(
    "Read the headline figures, filter to one department, and move between the dashboard's tabs.",
    "Baca angka utama, tapis kepada satu jabatan, dan bergerak antara tab papan pemuka.",
  ),
  minutes: 5,
  startPath: "/hrms/dashboard",
  steps: [
    readStep(
      "intro",
      t("The whole workforce on one page", "Seluruh tenaga kerja dalam satu halaman"),
      t(
        "The dashboard is worked out from the Employee Directory, training, recruitment and survey records, so it is only ever as current as they are. Nothing here is typed in by hand.",
        "Papan pemuka dikira daripada Employee Directory, rekod latihan, pengambilan dan kaji selidik, jadi ia hanya terkini sejauh rekod tersebut. Tiada apa di sini ditaip secara manual.",
      ),
    ),
    {
      id: "q-headcount",
      title: t("Read a tile", "Baca jubin"),
      body: t(
        "Look at the Main HR Summary. How many people are in the total headcount?",
        "Lihat Main HR Summary. Berapakah jumlah bilangan pekerja (Total Headcount)?",
      ),
      page: "/hrms/dashboard",
      check: { kind: "choice", options: [t("58", "58"), t("68", "68"), t("71", "71")], correct: 1 },
      hint: t("Total Headcount is the first tile: Active FTE plus ICS.", "Total Headcount ialah jubin pertama: FTE aktif tambah ICS."),
      answer: t("68: 58 FTE plus 10 ICS. Interns are counted separately.", "68: 58 FTE tambah 10 ICS. Pelatih dikira berasingan."),
    },
    {
      id: "filter-department",
      title: t("Filter to one department", "Tapis kepada satu jabatan"),
      body: t(
        "Every tile and chart follows the filters at the top. Choose Technical in the Department filter.",
        "Setiap jubin dan carta mengikut penapis di atas. Pilih Technical dalam penapis Department.",
      ),
      target: '[data-tour="filter:Department"]',
      page: "/hrms/dashboard",
      check: { kind: "dom", test: () => filterShows("Department", "Technical") },
    },
    {
      id: "q-technical-attrition",
      title: t("Read the filtered figure", "Baca angka yang ditapis"),
      body: t(
        "With Technical selected, what is the attrition rate?",
        "Dengan Technical dipilih, berapakah kadar attrition?",
      ),
      page: "/hrms/dashboard",
      check: { kind: "choice", options: [t("2.9%", "2.9%"), t("9.1%", "9.1%"), t("18.2%", "18.2%")], correct: 1 },
      hint: t(
        "2.9% is the whole company's rate, from before you filtered.",
        "2.9% ialah kadar seluruh syarikat, sebelum anda menapis.",
      ),
      answer: t("9.1%, on the Attrition Rate tile.", "9.1%, pada jubin Attrition Rate."),
    },
    {
      id: "reset",
      title: t("Clear the filter", "Kosongkan penapis"),
      body: t(
        "A filter stays on until you clear it, so a figure read later can still be a department's. Click Reset at the right of the filter bar.",
        "Penapis kekal sehingga anda mengosongkannya, jadi angka yang dibaca kemudian mungkin masih milik satu jabatan. Klik Reset di sebelah kanan bar penapis.",
      ),
      target: '[data-tour="filter-reset"]',
      page: "/hrms/dashboard",
      check: { kind: "dom", test: () => filterShows("Department", "All Departments") },
    },
    {
      id: "demographics",
      title: t("Open Demographics", "Buka Demographics"),
      body: t(
        "The tabs under the filters split the dashboard by topic. Click Demographics.",
        "Tab di bawah penapis membahagikan papan pemuka mengikut topik. Klik Demographics.",
      ),
      target: { selector: '[role="tab"]', text: "Demographics" },
      page: "/hrms/dashboard",
      check: { kind: "dom", test: () => tabSelected("Demographics") },
    },
    {
      id: "hiring",
      title: t("Open Hiring Pipeline", "Buka Hiring Pipeline"),
      body: t(
        "Hiring Pipeline comes from Recruitment Requests: how many are open, filled and delayed. Click it.",
        "Hiring Pipeline datang daripada Recruitment Requests: berapa yang dibuka, diisi dan tertangguh. Klik tab itu.",
      ),
      target: { selector: '[role="tab"]', text: "Hiring Pipeline" },
      page: "/hrms/dashboard",
      check: { kind: "dom", test: () => tabSelected("Hiring Pipeline") },
    },
    {
      id: "training",
      title: t("Open Training", "Buka Training"),
      body: t(
        "Training shows hours, budget and sessions for a year. Click Training.",
        "Training menunjukkan jam, bajet dan sesi bagi satu tahun. Klik Training.",
      ),
      target: { selector: '[role="tab"]', text: "Training" },
      page: "/hrms/dashboard",
      check: { kind: "dom", test: () => tabSelected("Training") },
    },
    readStep(
      "wrap-up",
      t("Reading it right", "Membacanya dengan betul"),
      t(
        "Check the filters before you quote a number, and remember the dashboard follows the records. Export PDF at the top right saves the tab you are on, with the filters you chose.",
        "Semak penapis sebelum anda memetik sesuatu angka, dan ingat papan pemuka mengikut rekod. Export PDF di bahagian atas kanan menyimpan tab yang sedang dibuka, dengan penapis yang dipilih.",
      ),
      { target: { selector: "button", text: "Export PDF" } },
    ),
  ],
};
