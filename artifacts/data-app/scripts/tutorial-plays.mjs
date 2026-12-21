/**
 * How the automated tutorial test plays each lesson step, as a learner would.
 * Keyed by lesson id, then step id. A lesson or step missing here fails the
 * run, so every new step needs a line here.
 */

export const card = (page) => page.getByTestId("tutorial-card");
const next = (p) => card(p).getByTestId("tutorial-next").click();
const choose = (p, i) => card(p).getByTestId(`tutorial-choice-${i}`).click();

/** Opens a sidebar page, expanding its module (and sub-group) first when shut. */
export async function nav(p, href, ...groups) {
  const link = p.locator(`[data-tour="nav:${href}"]`);
  for (const g of groups) {
    if (await link.isVisible()) break;
    const group = p.locator(`[data-tour="nav-group:${g}"]`);
    if (await group.isVisible()) await group.click();
  }
  await link.click();
}

/** Opens a Radix select by its trigger and picks an option by its exact label. */
export async function pick(p, trigger, option) {
  await trigger.click();
  await p.getByRole("option", { name: option, exact: true }).click();
}

/** Opens a SearchSelect (a menu button) and picks the first option containing `text`. */
export async function pickSearch(p, trigger, text) {
  await trigger.click();
  await p.getByRole("menuitem").filter({ hasText: text }).first().click();
}

/** The box under a form label inside `scope` (labels are not tied to their inputs). */
export function field(p, scope, label) {
  return scope
    .locator("div.space-y-1\\.5")
    .filter({ has: p.locator("label", { hasText: label }) })
    .first();
}

/** The control inside a `<label><span>Label</span>…</label>` (payroll and external forms). */
export function labelled(p, scope, label) {
  return scope
    .locator("label")
    .filter({ has: p.locator("span", { hasText: label }) })
    .locator("input, select, textarea")
    .first();
}

/** A date `n` days from today, local time, as date inputs take it. */
export function localDate(n = 0) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Accepts the next browser confirm() the page shows. */
const acceptNextConfirm = (p) => p.once("dialog", (d) => d.accept());

export const PLAYS = {
  basics: {
    welcome: next,
    "open-staff-group": (p) => p.locator('[data-tour="nav-group:Staff Directory"]').click(),
    "open-employees": (p) => p.locator('[data-tour="nav:/hrms/employees"]').click(),
    "search-employee": (p) => p.locator('[data-tour="employee-search"]').fill("LEN-0010"),
    "read-position": async (p) => {
      // A wrong answer first, to prove a question refuses it.
      await choose(p, 0);
      await card(p).getByTestId("tutorial-errors").waitFor();
      await choose(p, 1);
    },
    "open-hr-admin": (p) =>
      nav(p, "/hr-administration/independant-contractor-payroll", "HR Administration"),
    "shrink-menu": (p) => p.locator('[data-tour="sidebar-toggle"]').click(),
    "expand-menu": (p) => p.locator('[data-tour="sidebar-toggle"]').click(),
    theme: async (p) => {
      await p.locator('[data-tour="header-user-menu"]').click();
      await p.getByRole("menuitem", { name: /Switch to/ }).click();
    },
    refresh: (p) => p.locator('[data-tour="header-refresh"]').click(),
    "wrap-up": next,
  },

  "employee-records": {
    intro: next,
    "open-add": (p) => p.getByRole("button", { name: "Add Employee" }).first().click(),
    "save-new": async (p) => {
      const dlg = p.getByRole("dialog");
      await field(p, dlg, /^Employee Code/).locator("input").fill("LEN-9001");
      await field(p, dlg, /^Full Name/).locator("input").fill("DEMO Nur Aina");
      await pick(p, field(p, dlg, /^Department/).getByRole("combobox"), "Technical");
      await pick(p, field(p, dlg, /^Grade/).getByRole("combobox"), "G7 — Executive");
      await field(p, dlg, /^Position/).locator("input").fill("Technician");
      // First as FTE, to prove the check refuses it...
      await field(p, dlg, /^Join Date/).locator("input").fill(localDate(0));
      await dlg.getByRole("button", { name: "Add Employee" }).click();
      await card(p).getByTestId("tutorial-errors").waitFor();
      // ...then as the fixed-term contract it is.
      await pick(p, field(p, dlg, /^Employment Type/).getByRole("combobox"), "ICS");
      await field(p, dlg, /^Contract End Date/).locator("input").fill(localDate(365));
      await dlg.getByRole("button", { name: "Add Employee" }).click();
    },
    "find-new": (p) => p.locator('[data-tour="employee-search"]').fill("LEN-9001"),
    "work-location": async (p) => {
      await p.getByRole("button", { name: /Edit Work Location for DEMO Nur Aina/ }).click();
      await p.getByRole("textbox", { name: /Work Location for DEMO Nur Aina/ }).fill("Kerteh");
      await p.getByRole("button", { name: "Save", exact: true }).click();
    },
    history: (p) => p.locator("tr", { hasText: "LEN-9001" }).locator('button[title="Employment history"]').click(),
    "which-exit": async (p) => {
      await p.keyboard.press("Escape");
      await choose(p, 1);
    },
    "record-resignation": async (p) => {
      await p.locator('[data-tour="employee-search"]').fill("LEN-0003");
      acceptNextConfirm(p);
      await p.locator("tr", { hasText: "LEN-0003" }).locator('button[title^="Record exit"]').click();
    },
    "open-attrition": (p) => nav(p, "/hrms/attrition", "Staff Directory"),
    "see-resignation": async (p) => {
      await p.getByText("DEMO Mei Ling Tan").first().waitFor();
      await choose(p, 0);
    },
    "wrap-up": next,
  },

  "hr-dashboard": {
    intro: next,
    "q-headcount": (p) => choose(p, 1),
    "filter-department": (p) => pick(p, p.locator('[data-tour="filter:Department"]'), "Technical"),
    "q-technical-attrition": async (p) => {
      await p.getByText("9.1%").first().waitFor();
      await choose(p, 1);
    },
    reset: (p) => p.locator('[data-tour="filter-reset"]').click(),
    demographics: (p) => p.getByRole("tab", { name: /Demographics/ }).click(),
    hiring: (p) => p.getByRole("tab", { name: /Hiring Pipeline/ }).click(),
    training: (p) => p.getByRole("tab", { name: /Training/ }).click(),
    "wrap-up": next,
  },

  "reference-lists": {
    intro: next,
    "add-company": async (p) => {
      await p.getByRole("tab", { name: "Companies" }).click();
      await p.getByPlaceholder("Registered legal name").fill("DEMO Lenog Offshore Sdn Bhd");
      await p.getByPlaceholder("Code").first().fill("LOSB");
      await p.getByPlaceholder("Registration no.").first().fill("202601099999");
      await p.getByRole("button", { name: "Add", exact: true }).first().click();
    },
    "which-remove": (p) => choose(p, 1),
    "retire-company": (p) =>
      p.locator("div.p-2", { has: p.locator('input[value="DEMO Lenog Marine Services Sdn Bhd"]') }).getByRole("button", { name: "Active" }).click(),
    "open-teams": (p) => p.getByRole("tab", { name: /Sub-Department/ }).click(),
    "add-team": async (p) => {
      await pick(p, p.getByRole("combobox").filter({ hasText: "Department…" }), "Technical");
      await p.getByPlaceholder("New sub-department name").fill("Instrumentation");
      await p.getByRole("tabpanel").getByRole("button", { name: "Add", exact: true }).click();
    },
    grades: async (p) => {
      await p.getByRole("tab", { name: /Grade/ }).click();
      await choose(p, 1);
    },
    "wrap-up": next,
  },

  "training-sessions": {
    intro: next,
    "open-new": (p) => p.getByRole("button", { name: "New Session" }).click(),
    "create-session": async (p) => {
      const dlg = p.getByRole("dialog");
      await field(p, dlg, /^Title/).locator("input").fill("Working at Height — DEMO batch");
      await pick(p, field(p, dlg, /^Course/).getByRole("combobox"), "SF-02 — Working at Height");
      await field(p, dlg, /^Date/).locator("input").fill(localDate(-7));
      await pick(p, field(p, dlg, /^Status/).getByRole("combobox"), "Completed");
      await field(p, dlg, /^Trainer/).locator("input").fill("NIOSH (External)");
      await field(p, dlg, /^Hours/).locator("input").fill("8");
      await field(p, dlg, /^Cost/).locator("input").fill("2400");
      await dlg.getByRole("button", { name: "Create" }).click();
    },
    "open-sessions": (p) => p.getByRole("tab", { name: "Sessions" }).click(),
    attendance: async (p) => {
      await p.locator("tr", { hasText: "DEMO batch" }).getByRole("button", { name: /Attendance/ }).click();
      const dlg = p.getByRole("dialog");
      await dlg.getByRole("button", { name: /DEMO Daniel Wong/ }).click();
      await dlg.getByRole("button", { name: /DEMO Kumar Krishnan/ }).click();
      await dlg.getByRole("button", { name: "Record" }).click();
    },
    "open-matrix": (p) => p.getByRole("tab", { name: "Competency Matrix" }).click(),
    "q-matrix": (p) => choose(p, 0),
    "wrap-up": next,
  },

  "external-manpower": {
    intro: next,
    "open-new-location": (p) => p.getByRole("button", { name: "Register location" }).click(),
    "save-location": async (p) => {
      const dlg = p.getByRole("dialog");
      await labelled(p, dlg, /^Project \/ Location Name/).fill("DEMO Kemaman Supply Base");
      await labelled(p, dlg, /^Remark/).fill("Vessel support");
      await dlg.getByRole("button", { name: "Save" }).click();
    },
    "open-manpower": (p) => nav(p, "/hr-administration/external/manpower", "HR Administration", "External Administration"),
    "open-add": (p) => p.getByRole("button", { name: "Add manpower" }).click(),
    "save-manpower": async (p) => {
      const dlg = p.getByRole("dialog");
      await labelled(p, dlg, /^Name \*/).fill("DEMO Faizal Rahim");
      await labelled(p, dlg, /^Attached To/).selectOption({ label: "DEMO Kemaman Supply Base" });
      await labelled(p, dlg, /^Contract Term/).selectOption("CTR");
      await labelled(p, dlg, /^IC Number/).fill("900101-88-1234");
      await labelled(p, dlg, /^Position/).fill("Rigger");
      await labelled(p, dlg, /^Current Basic Salary/).fill("2200");
      await labelled(p, dlg, /^Contract Start Date/).fill(localDate(0));
      await labelled(p, dlg, /^Contract End Date/).fill(localDate(182));
      await dlg.getByRole("button", { name: "Save" }).click();
    },
    "open-terminate": (p) => p.getByRole("button", { name: "Terminate DEMO Faizal Rahim" }).click(),
    "save-terminate": async (p) => {
      const dlg = p.getByRole("dialog");
      await labelled(p, dlg, /^Last working day/).fill(localDate(20));
      await labelled(p, dlg, /^Reason/).selectOption("resignation");
      await dlg.getByRole("button", { name: /^Terminate$/ }).click();
    },
    expiring: (p) => p.getByRole("tab", { name: /Expiring Soon/ }).click(),
    "open-tracker": (p) => nav(p, "/hr-administration/external/document-submissions", "HR Administration", "External Administration"),
    "mark-received": async (p) => {
      await p.getByRole("button", { name: /DEMO Kerteh Yard Maintenance/ }).click();
      const cells = p.locator('select[aria-label^="Submission status for DEMO Amir Yusof"]');
      await cells.last().selectOption("Received");
    },
    "wrap-up": next,
  },

  "contractor-payroll": {
    intro: next,
    "open-register": (p) => p.getByRole("tab", { name: "Payroll Register" }).click(),
    "filter-month": (p) => p.locator('select[aria-label="Payroll month filter"]').selectOption("10"),
    "tick-entries": async (p) => {
      // One wrong tick first, to prove the step waits for exactly the two.
      await p.locator('input[aria-label="Select payroll 900030"]').check();
      await p.locator('input[aria-label="Select payroll 900010"]').check();
      await p.locator('input[aria-label="Select payroll 900020"]').check();
      await p.locator('input[aria-label="Select payroll 900030"]').uncheck();
    },
    "open-create": (p) => p.getByRole("button", { name: /Create batch report/ }).click(),
    "save-batch": async (p) => {
      const dlg = p.getByRole("dialog");
      await pickSearch(p, dlg.getByRole("button", { name: "Approver", exact: true }), "Tutorial");
      await pickSearch(p, dlg.getByRole("button", { name: "Reviewer", exact: true }), "Tutorial");
      await dlg.getByRole("button", { name: "Save batch report" }).click();
    },
    "open-report": (p) => p.locator('button[aria-label^="Show report IC-"]').first().click(),
    "sign-prepared": (p) => p.getByRole("button", { name: "Sign as Prepared by" }).click(),
    "sign-reviewed": (p) => p.getByRole("button", { name: "Sign as Reviewed by" }).click(),
    "sign-approved": (p) => p.getByRole("button", { name: "Sign as Approved by" }).click(),
    "which-status": (p) => choose(p, 1),
    "send-payment": async (p) => {
      await p.locator('input[aria-label="Expected payment date"]').fill(localDate(7));
      await p.getByRole("button", { name: "Send for Payment" }).click();
    },
    "confirm-payment": async (p) => {
      await p.locator('input[aria-label="Completed payment date"]').fill(localDate(0));
      await p.getByRole("button", { name: "Confirm Payment" }).click();
    },
    "wrap-up": next,
  },
  "fte-hr": {
    intro: next,
    "open-cycle": (p) => p.getByRole("button", { name: "Open cycle" }).click(),
    departments: next,
    "upload": (p) => p.getByRole("button", { name: "Upload Infotech Excel" }).click(),
    "q-warning": async (p) => {
      // A wrong answer first, to prove the question refuses it.
      await choose(p, 0);
      await choose(p, 1);
    },
    "accept-warnings": (p) => p.locator("label", { hasText: "I checked the warnings" }).getByRole("checkbox").click(),
    send: (p) => p.getByRole("button", { name: "Send to DEMO Hafiz Rahman" }).click(),
    "q-where": (p) => choose(p, 1),
    "open-tracker": (p) => p.getByRole("link", { name: "Open the staff tracker" }).click(),
    "q-missing": (p) => choose(p, 1),
    "open-approved": (p) => nav(p, "/fte-ics/approved", "FTE & ICS Administration"),
    "search-approved": async (p) => {
      await p.locator('input[placeholder="LENOG001"]').fill("DEMO-101");
      await p.getByRole("button", { name: "Search" }).click();
    },
    "q-nett": (p) => choose(p, 1),
    "wrap-up": next,
  },
  "fte-reviewer": {
    intro: next,
    "open-review": (p) =>
      p.locator("li", { hasText: "Review Operation Department" }).getByRole("link", { name: "Open" }).click(),
    "q-totals": (p) => choose(p, 2),
    "q-return": (p) => choose(p, 0),
    sign: async (p) => {
      acceptNextConfirm(p);
      await p.getByRole("button", { name: "Sign review" }).click();
    },
    "wrap-up": next,
  },
  "fte-ceo": {
    intro: next,
    "open-lsb": (p) => p.getByRole("link", { name: /^FTE-LSB-/ }).first().click(),
    "q-grand": (p) => choose(p, 0),
    reject: async (p) => {
      await p.getByPlaceholder(/required to reject/).fill("Finance overtime is missing.");
      await p.locator("label", { hasText: "Finance Department" }).getByRole("checkbox").click();
      await p.getByRole("button", { name: "Reject and return the chosen departments" }).click();
    },
    "q-after": (p) => choose(p, 0),
    back: (p) => p.getByRole("main").getByRole("link", { name: "Payroll cycles" }).click(),
    "open-lps": (p) => p.getByRole("link", { name: /^FTE-LPS-/ }).first().click(),
    approve: async (p) => {
      acceptNextConfirm(p);
      await p.getByRole("button", { name: "Approve and sign" }).click();
    },
    "wrap-up": next,
  },
  "employee-satisfaction": {
    intro: next,
    "q-enps": (p) => choose(p, 1),
    "q-withheld": (p) => choose(p, 1),
    "open-record": (p) => p.getByRole("button", { name: "Record Response" }).click(),
    record: async (p) => {
      const dlg = p.getByRole("dialog", { name: "Record Response" });
      await pick(p, dlg.getByRole("combobox").first(), "Sales");
      await dlg.locator("#survey-nps").fill("9");
      await dlg.getByRole("button", { name: "Record", exact: true }).click();
    },
    "q-promoter": (p) => choose(p, 0),
    "open-new-round": (p) => p.getByRole("button", { name: "New Round" }).click(),
    "create-round": async (p) => {
      const dlg = p.getByRole("dialog", { name: "New Survey Round" });
      await field(p, dlg, "Name").locator("input").fill("DEMO Pulse Survey Q1 2027");
      await field(p, dlg, "Period Label").locator("input").fill("Q1 2027");
      await dlg.getByRole("button", { name: "Create" }).click();
    },
    "pick-round": (p) => pick(p, p.locator('[data-tour="survey-round"]'), "Q1 2027 — DEMO Pulse Survey Q1 2027"),
    "open-round": (p) => p.getByRole("button", { name: "Open for responses" }).click(),
    "wrap-up": next,
  },
  "organisation-chart": {
    intro: next,
    search: (p) => p.locator("#org-search").fill("Daniel Wong"),
    "open-details": (p) => p.locator('[data-details="900003-project-engineer"]').first().click(),
    "q-manager": (p) => choose(p, 1),
    department: async (p) => {
      await p.keyboard.press("Escape");
      await p.getByRole("button", { name: "Clear Search" }).click();
      await p.locator("#org-filter").selectOption({ label: "Operation" });
    },
    "q-vacant": (p) => choose(p, 0),
    reset: (p) => p.getByRole("button", { name: "Reset to overview" }).click(),
    "wrap-up": next,
  },
  "recruitment-request": {
    intro: next,
    "q-open": (p) => choose(p, 1),
    "open-new": (p) => p.getByRole("button", { name: "New RRF" }).click(),
    create: async (p) => {
      const dlg = p.getByRole("dialog");
      await dlg.getByLabel("Hiring company").selectOption({ label: "LESB — DEMO Lenog Energy Sdn Bhd" });
      await dlg.getByLabel("Department", { exact: true }).selectOption({ label: "Technical" });
      await dlg.locator("#rrfNo").fill("RRF-2026-901");
      await dlg.locator("#position").fill("Instrument Technician");
      await dlg.locator("#workLocation").fill("Kerteh");
      await dlg.locator("#employmentType").selectOption("Contract");
      await dlg.locator("#headcount").fill("2");
      await dlg.locator("#approverId").selectOption({ label: "DEMO Rosli Ahmad — Chief Operating Officer" });
      await dlg.getByRole("button", { name: "Create RRF" }).click();
    },
    approve: (p) => p.getByRole("button", { name: "Approve request" }).click(),
    acknowledge: (p) => p.getByRole("button", { name: "Acknowledge (HR)" }).click(),
    "add-candidate": async (p) => {
      const dlg = p.getByRole("dialog");
      await dlg.getByRole("navigation", { name: "Recruitment stages" }).getByRole("button", { name: /Candidates & Documents/ }).click();
      await dlg.locator("#fullName").fill("DEMO Nur Hidayah");
      await dlg.locator("#email").fill("nur.hidayah@example.test");
      await dlg.locator("#phone").fill("012-345 6789");
      await dlg.locator("#source").fill("JobStreet");
      await dlg.getByRole("button", { name: "Add candidate" }).click();
    },
    "q-next": (p) => choose(p, 0),
    "wrap-up": next,
  },
};
