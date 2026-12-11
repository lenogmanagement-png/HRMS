import type { Lesson } from "../types";
import { dialogText, readStep, t } from "./helpers";

const PAGE = "/hrms/organisation-chart";
const OPERATION = "900001";
const ENGINEER = "900003-project-engineer";
const value = (selector: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value ?? null;

/** Finding people and reporting lines on the company chart. */
export const orgChartLesson: Lesson = {
  id: "organisation-chart",
  module: "staff",
  title: t("Find people on the organisation chart", "Cari orang dalam carta organisasi"),
  summary: t(
    "Search the company chart for a person, read who they report to, focus on one department and spot an open position.",
    "Cari seseorang dalam carta syarikat, baca kepada siapa mereka melapor, fokus pada satu jabatan dan kenal pasti jawatan kosong.",
  ),
  minutes: 4,
  startPath: PAGE,
  steps: [
    readStep(
      "intro",
      t("Who reports to whom", "Siapa melapor kepada siapa"),
      t(
        "The Company Organisation Chart shows every position, who holds it and who it reports to. It is kept in step with the Employee Directory. Everyone in this chart is invented.",
        "Company Organisation Chart menunjukkan setiap jawatan, siapa yang memegangnya dan kepada siapa ia melapor. Ia diselaraskan dengan Employee Directory. Semua orang dalam carta ini adalah rekaan.",
      ),
    ),
    {
      id: "search",
      title: t("Find a person", "Cari seseorang"),
      body: t(
        "Type Daniel Wong in Find an employee or position.",
        "Taip Daniel Wong dalam Find an employee or position.",
      ),
      target: "#org-search",
      page: PAGE,
      check: { kind: "dom", test: () => /daniel wong/i.test(value("#org-search") ?? "") && !!document.querySelector("[data-search-result]") },
    },
    {
      id: "open-details",
      title: t("Open the position", "Buka jawatan"),
      body: t(
        "The chart below now shows only that result and the line above it. Click View details on the Project Engineer box.",
        "Carta di bawah kini hanya menunjukkan hasil itu dan garis di atasnya. Klik View details pada kotak Project Engineer.",
      ),
      target: `[data-details="${ENGINEER}"]`,
      page: PAGE,
      check: { kind: "dom", test: () => /Reports to/.test(dialogText()) && dialogText().includes("Project Engineer") },
    },
    {
      id: "q-manager",
      title: t("Who is above?", "Siapa di atas?"),
      body: t(
        "Which position does Project Engineer report to?",
        "Project Engineer melapor kepada jawatan mana?",
      ),
      page: PAGE,
      check: {
        kind: "choice",
        options: [t("Chief Executive Officer", "Chief Executive Officer"), t("Head of Project", "Head of Project"), t("Planner", "Planner")],
        correct: 1,
      },
      hint: t("Read Reports to in the details.", "Baca Reports to dalam butiran."),
      answer: t("Head of Project, which reports to the Chief Executive Officer.", "Head of Project, yang melapor kepada Chief Executive Officer."),
    },
    {
      id: "department",
      title: t("Focus on one department", "Fokus pada satu jabatan"),
      body: t("Close the details and clear the search, then choose Operation in the Department list.", "Tutup butiran dan kosongkan carian, kemudian pilih Operation dalam senarai Department."),
      target: "#org-filter",
      page: PAGE,
      check: { kind: "dom", test: () => value("#org-filter") === OPERATION && !value("#org-search") && !dialogText() },
    },
    {
      id: "q-vacant",
      title: t("Spot the open place", "Kenal pasti tempat kosong"),
      body: t("Which Operation position has nobody in it?", "Jawatan Operation manakah yang tiada pemegang?"),
      page: PAGE,
      check: {
        kind: "choice",
        options: [t("Safety Officer", "Safety Officer"), t("Rigger", "Rigger"), t("QAQC Engineer", "QAQC Engineer")],
        correct: 0,
      },
      hint: t("An empty position shows Vacant instead of a name.", "Jawatan kosong menunjukkan Vacant dan bukannya nama."),
      answer: t("Safety Officer is vacant: a place to recruit for.", "Safety Officer kosong: tempat untuk diambil pekerja."),
    },
    {
      id: "reset",
      title: t("Back to the whole company", "Kembali ke seluruh syarikat"),
      body: t("Click Reset to overview.", "Klik Reset to overview."),
      target: { selector: "button", text: "Reset to overview" },
      page: PAGE,
      check: { kind: "dom", test: () => value("#org-filter") === "" },
    },
    readStep(
      "wrap-up",
      t("Chart covered", "Carta diuruskan"),
      t(
        "Search finds anyone by name or title, a result shows its full reporting line, and the Department list narrows the chart. Export PDF or PNG saves what you see. Changes to the structure are made by HR and approved before they show here.",
        "Carian menemui sesiapa sahaja mengikut nama atau jawatan, hasil carian menunjukkan garis pelaporan penuh, dan senarai Department mengecilkan carta. Export PDF atau PNG menyimpan apa yang anda lihat. Perubahan pada struktur dibuat oleh HR dan diluluskan sebelum dipaparkan di sini.",
      ),
    ),
  ],
};
