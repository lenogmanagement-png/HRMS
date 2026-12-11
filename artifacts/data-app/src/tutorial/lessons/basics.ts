import type { Lesson } from "../types";
import { goStep, readStep, t, visibleText } from "./helpers";

/** The short first lesson: finding your way around, for everyone. */
export const basicsLesson: Lesson = {
  id: "basics",
  module: "basics",
  title: t("HRMS basics", "Asas HRMS"),
  summary: t(
    "Move around the modules, find a staff member, shrink the menu, switch the theme and refresh a page.",
    "Bergerak antara modul, cari kakitangan, kecilkan menu, tukar tema dan muat semula halaman.",
  ),
  minutes: 4,
  startPath: "/hrms/dashboard",
  steps: [
    readStep(
      "welcome",
      t("Welcome to HRMS", "Selamat datang ke HRMS"),
      t(
        "This is the real HRMS screen, running on dummy data. The orange frame means you are in the tutorial: every person you see is invented and marked DEMO, and nothing you do is saved. Each step tells you what to do and waits until you have done it.",
        "Ini ialah skrin HRMS sebenar yang menggunakan data contoh. Bingkai oren menunjukkan anda dalam tutorial: setiap orang yang anda lihat adalah rekaan dan bertanda DEMO, dan tiada apa yang anda lakukan akan disimpan. Setiap langkah memberitahu apa yang perlu dilakukan dan menunggu sehingga anda selesai.",
      ),
    ),
    {
      id: "open-staff-group",
      title: t("Open Staff Directory", "Buka Direktori Kakitangan"),
      body: t(
        "The menu on the left holds two modules: HRMS and HR Administration. Inside HRMS, some pages sit in a group. Click Staff Directory to open it.",
        "Menu di sebelah kiri mengandungi dua modul: HRMS dan HR Administration. Dalam HRMS, sesetengah halaman berada dalam satu kumpulan. Klik Staff Directory untuk membukanya.",
      ),
      target: '[data-tour="nav-group:Staff Directory"]',
      check: {
        kind: "dom",
        test: () => document.querySelector('[data-tour="nav:/hrms/employees"]') !== null,
      },
      hint: t("It is in the HRMS card, under HRMS Dashboard.", "Ia dalam kad HRMS, di bawah HRMS Dashboard."),
    },
    goStep(
      "open-employees",
      t("Open the Employee Directory", "Buka Employee Directory"),
      t(
        "Click Employee Directory. This is the list of every staff member.",
        "Klik Employee Directory. Ini ialah senarai semua kakitangan.",
      ),
      /^\/hrms\/employees$/,
      { target: '[data-tour="nav:/hrms/employees"]', page: "/hrms/dashboard" },
    ),
    {
      id: "search-employee",
      title: t("Find one person", "Cari seorang kakitangan"),
      body: t(
        "Type LEN-0010 into the search box. The list narrows to that one employee, and the count on the right shows 1 of the total.",
        "Taip LEN-0010 dalam kotak carian. Senarai akan menunjukkan pekerja itu sahaja, dan kiraan di sebelah kanan menunjukkan 1 daripada jumlah keseluruhan.",
      ),
      target: '[data-tour="employee-search"]',
      page: "/hrms/employees",
      check: {
        kind: "dom",
        test: () => /^1 of \d+/.test(visibleText('[data-tour="employee-count"]').trim()),
      },
      hint: t(
        "You can search by name, staff code or position. The code is in the first column.",
        "Anda boleh mencari mengikut nama, kod kakitangan atau jawatan. Kod berada di lajur pertama.",
      ),
      answer: t("Click the search box above the table and type LEN-0010.", "Klik kotak carian di atas jadual dan taip LEN-0010."),
    },
    {
      id: "read-position",
      title: t("Read the record", "Baca rekod"),
      body: t(
        "Look at the row that is left. What is this person's position?",
        "Lihat baris yang tinggal. Apakah jawatan orang ini?",
      ),
      page: "/hrms/employees",
      check: {
        kind: "choice",
        options: [t("Driver", "Pemandu"), t("Project Engineer", "Jurutera Projek"), t("Clerk", "Kerani")],
        correct: 1,
      },
      hint: t("The Position column is the fifth one.", "Lajur Position ialah lajur kelima."),
      answer: t("Project Engineer.", "Project Engineer (Jurutera Projek)."),
    },
    {
      id: "open-hr-admin",
      title: t("Open HR Administration", "Buka HR Administration"),
      body: t(
        "Only one module is open at a time. Click HR Administration in the menu, then click Independent Contractor Payroll.",
        "Hanya satu modul dibuka pada satu masa. Klik HR Administration dalam menu, kemudian klik Independent Contractor Payroll.",
      ),
      target: [
        '[data-tour="nav:/hr-administration/independant-contractor-payroll"]',
        '[data-tour="nav-group:HR Administration"]',
      ],
      check: { kind: "route", path: /^\/hr-administration\/independant-contractor-payroll$/ },
    },
    {
      id: "shrink-menu",
      title: t("Make the menu smaller", "Kecilkan menu"),
      body: t(
        "On a small screen you can shrink the menu to icons. Click the panel button at the top left of the header.",
        "Pada skrin kecil anda boleh mengecilkan menu kepada ikon. Klik butang panel di bahagian atas kiri pengepala.",
      ),
      target: '[data-tour="sidebar-toggle"]',
      check: {
        kind: "dom",
        test: () => document.querySelector('[data-state="collapsed"][data-collapsible="icon"]') !== null,
      },
    },
    {
      id: "expand-menu",
      title: t("Bring the menu back", "Kembalikan menu"),
      body: t(
        "Each module is now an icon; clicking it lists its pages. Click the same panel button again to bring the full menu back.",
        "Setiap modul kini menjadi ikon; klik ikon untuk melihat halamannya. Klik butang panel yang sama sekali lagi untuk memaparkan menu penuh.",
      ),
      target: '[data-tour="sidebar-toggle"]',
      check: {
        kind: "dom",
        test: () => document.querySelector('[data-state="expanded"][data-collapsible=""]') !== null,
      },
    },
    {
      id: "theme",
      title: t("Light or dark", "Cerah atau gelap"),
      body: t(
        "Open the menu under your name at the top right and choose Switch to light mode (or dark mode). Your choice is kept in this browser.",
        "Buka menu di bawah nama anda di bahagian atas kanan dan pilih Switch to light mode (atau dark mode). Pilihan anda disimpan dalam pelayar ini.",
      ),
      target: [{ selector: '[role="menuitem"]', text: "Switch to" }, '[data-tour="header-user-menu"]'],
      check: {
        kind: "dom",
        test: (memory) => {
          const now = document.documentElement.classList.contains("light") ? "light" : "dark";
          memory.themeAtStart ??= now;
          return memory.themeAtStart !== now;
        },
      },
      hint: t("Your name is at the far right of the header.", "Nama anda berada di hujung kanan pengepala."),
    },
    {
      id: "refresh",
      title: t("Refresh the page's data", "Muat semula data halaman"),
      body: t(
        "When a colleague has just changed something, the round arrow at the top right fetches the latest data without reloading the browser. Click it now.",
        "Apabila rakan sekerja baru mengubah sesuatu, anak panah bulat di bahagian atas kanan mengambil data terkini tanpa memuat semula pelayar. Klik sekarang.",
      ),
      target: '[data-tour="header-refresh"]',
      check: {
        kind: "dom",
        test: () =>
          Array.from(document.querySelectorAll("li[role='status'], [data-state='open']")).some((el) =>
            (el.textContent ?? "").includes("Refreshed"),
          ),
      },
    },
    readStep(
      "wrap-up",
      t("You know your way around", "Anda sudah biasa dengan HRMS"),
      t(
        "That is the basics. The Tutorial button at the top left opens the lesson list any time. Each module has its own lesson, and you can take every one of them, even for work your account does not normally do.",
        "Itulah asasnya. Butang Tutorial di bahagian atas kiri membuka senarai pelajaran pada bila-bila masa. Setiap modul mempunyai pelajarannya sendiri, dan anda boleh mengikuti semuanya, termasuk kerja yang biasanya tiada dalam akaun anda.",
      ),
      { target: '[data-tour="header-tutorial"]' },
    ),
  ],
};
