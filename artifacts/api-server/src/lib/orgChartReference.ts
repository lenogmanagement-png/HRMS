/** Transcribed from the Visio PDF's connectors. Reference only; never employee IDs.
 * Preparing this template creates a draft. HR must map departments, review links,
 * approve structure, and assign verified existing employees in separate changes.
 */
import type { OrgChart } from "@workspace/db/org-chart";

type ReferenceNode = {
  key: string;
  parentKey: string | null;
  department: string | null;
  title: string;
  referenceOccupant: string;
};
const nodes: ReferenceNode[] = [];
function add(
  key: string,
  parentKey: string | null,
  department: string | null,
  title: string,
  referenceOccupant = "Name",
) {
  nodes.push({ key, parentKey, department, title, referenceOccupant });
}
add("ceo", null, null, "Chief Executive Officer (CEO)", "Mars Tan Han Yeong");
add("cco", "ceo", null, "Chief Commercial Officer (CCO)", "Cheok Jia Jun");
add(
  "dcfo",
  "ceo",
  null,
  "Deputy Chief Finance Officer (DCFO)",
  "Darren Denis Jr Kueh",
);
add("coo", "ceo", null, "Chief Operation Officer (COO)", "Jason Ng Yang-Zhi");
add("cto", "ceo", null, "Chief Technical Officer (CTO)");
add(
  "cpo",
  "ceo",
  null,
  "Chief Project Officer (CPO)",
  "Dwayne Marshall Labangka",
);
const sales = "Sales & Marketing",
  tender = "Tendering",
  finance = "Finance",
  hr = "Human Resources",
  operation = "Operation",
  engineering = "Engineering",
  rd = "R&D",
  project = "Project";
add("sales", "cco", sales, "Sales & Marketing Head of Department");
add("sales-manager", "sales", sales, "Sales Manager", "Martin Prashant");
add("marketing", "sales", sales, "Business Development / Marketing Manager");
add(
  "sales-exec-1",
  "sales-manager",
  sales,
  "Executive",
  "Nur Izzatul Binti Harifin",
);
add(
  "sales-exec-2",
  "sales-manager",
  sales,
  "Executive",
  "Fatin Athirah Binti Rahman",
);
add("tender", "cco", tender, "Tendering Head of Department");
add("trading-manager", "tender", tender, "Trading Procurement Manager");
add(
  "tender-senior",
  "tender",
  tender,
  "Project/Technical Services Tender Senior Executive",
  "TBF",
);
add(
  "trading-clerk",
  "trading-manager",
  tender,
  "Trading Admin Clerk",
  "Siti Nuraslinda Binti Asmauwi",
);
add("trading-admin", "trading-clerk", tender, "Trading Admin", "Evelyn Tan");
add("trading-exec", "trading-manager", tender, "Executive");
add(
  "trading-procurement-1",
  "trading-exec",
  tender,
  "Trading Procurement",
  "Siaw Hing Binti Sunjiuh",
);
add(
  "trading-procurement-2",
  "trading-exec",
  tender,
  "Trading Procurement",
  "Nur Anatashya Nabilah",
);
add("tender-nonexec", "tender-senior", tender, "Non-Executive");
add("finance", "dcfo", finance, "Finance Head of Department", "Yap Kah Lok");
add(
  "finance-exec",
  "finance",
  finance,
  "Finance Executive",
  "Nurul Shafikah Binti Hussin",
);
add(
  "finance-nonexec",
  "finance-exec",
  finance,
  "Non-Executive",
  "Memeherne Rajimin",
);
add("purchasing-exec", "finance", finance, "Purchasing Executive");
add(
  "purchasing-nonexec",
  "purchasing-exec",
  finance,
  "Non-Executive",
  "Siti Nurhafizah Binti Bitur",
);
add("accounting-exec", "finance", finance, "Accounting Executive");
add(
  "accounting-nonexec",
  "accounting-exec",
  finance,
  "Non-Executive",
  "Oldelsyierla Sonny",
);
add("hr", "coo", hr, "Human Resources Head of Department");
add("people-manager", "hr", hr, "People & Culture Manager", "TBF");
add("people-exec", "people-manager", hr, "Executive", "Marzianna Ismar");
add(
  "people-nonexec",
  "people-exec",
  hr,
  "Non-Executive",
  "Nurul Syahidah Binti Azzril",
);
add("hr-compliance", "hr", hr, "HR Operations & Compliance Manager");
add("hr-exec", "hr-compliance", hr, "Executive");
add("hr-nonexec", "hr-exec", hr, "Non-Executive", "Angela Jerome");
add("hr-nonexec-1", "hr-nonexec", hr, "Non-Executive", "Saffawati Suhardi");
add(
  "hr-nonexec-2",
  "hr-nonexec",
  hr,
  "Non-Executive",
  "Nurizzah Nabihah Binti Fauzi",
);
add("operation", "coo", operation, "Operation Head of Department");
add(
  "operation-assistant",
  "operation",
  operation,
  "Assistant Operation Manager (AM)",
  "Muhammad Fa’iq Aim Jusnih",
);
add(
  "hse",
  "operation-assistant",
  operation,
  "Health, Safety & Environmental (HSE) Manager",
);
add("hse-exec", "hse", operation, "Executive", "Phoebe Chong Yi Xuan");
add("hse-nonexec", "hse-exec", operation, "Non-Executive", "Mohd Syahmi Ali");
add(
  "warehouse",
  "operation-assistant",
  operation,
  "Warehouse & Logistics Manager",
);
add("warehouse-exec", "warehouse", operation, "Executive");
add(
  "warehouse-nonexec",
  "warehouse-exec",
  operation,
  "Non-Executive",
  "Faisal Masdin",
);
add("driver-1", "warehouse-exec", operation, "Driver", "Al Basri Kungkoy");
add("driver-2", "driver-1", operation, "Driver", "Frincky Baris");
add("admin-exec", "operation-assistant", operation, "Administrative Executive");
add(
  "admin-nonexec",
  "admin-exec",
  operation,
  "Non-Executive",
  "Nurkamaliah Dalmasi",
);
add(
  "oebt",
  "operation-assistant",
  operation,
  "O. Excellence & B. Transformation (OEBT) Manager",
);
add("oebt-exec", "oebt", operation, "Executive", "Adam Fabian");
add(
  "operation-engineer",
  "operation-assistant",
  operation,
  "Operation Engineer",
);
add(
  "admin-supervisor",
  "operation-engineer",
  operation,
  "Administrative Supervisor",
  "Dayang Syariffah Syaqillah",
);
add(
  "documenter-1",
  "admin-supervisor",
  operation,
  "Documenter",
  "Effa Batrisya",
);
add("documenter-2", "admin-supervisor", operation, "Documenter", "Mohd Afini");
add("engineering", "cto", engineering, "Engineering Head of Department", "TBF");
add(
  "engineering-services",
  "engineering",
  engineering,
  "Engineering Services Manager",
);
add(
  "technical-engineer",
  "engineering-services",
  engineering,
  "Technical Engineer",
  "TBF",
);
add(
  "standards",
  "engineering",
  engineering,
  "Standards & Compliance Executive",
);
add("qaqc", "engineering", engineering, "QAQC Manager");
add("qaqc-engineer", "qaqc", engineering, "QAQC Engineer", "TBF");
add(
  "qaqc-junior",
  "qaqc-engineer",
  engineering,
  "QAQC Junior Executive",
  "Darren Sumigang Amadeus",
);
add("rd", "cto", rd, "R&D Head of Department");
add("technology", "rd", rd, "Technology & Product Manager");
add("project", "cpo", project, "Project Head of Department", "Sao Lip Zhou");
add("project-control", "project", project, "Project Control Manager");
add(
  "project-control-engineer",
  "project-control",
  project,
  "Project Control Engineer",
  "Isaac Bernard Funk",
);
add("project-delivery", "project", project, "Project Delivery Manager");
add(
  "project-engineer-1",
  "project-delivery",
  project,
  "Project Engineer",
  "Asmin bin Mandja",
);
add(
  "project-engineer-2",
  "project-delivery",
  project,
  "Project Engineer",
  "Mohammad Ezlii Erzuan Lee",
);
add(
  "project-engineer-3",
  "project-delivery",
  project,
  "Project Engineer",
  "Mohammad Redzuan Rakawi",
);
add(
  "project-supervisor-1",
  "project-engineer-1",
  project,
  "Project Supervisor",
  "Ibnu Hafiz Kula",
);
add(
  "project-supervisor-2",
  "project-engineer-2",
  project,
  "Project Supervisor",
  "Abdul Najib Lagut",
);
add(
  "project-supervisor-3",
  "project-engineer-3",
  project,
  "Project Supervisor",
  "TBF",
);
add(
  "fitter-1",
  "project-supervisor-1",
  project,
  "Fitter/Mechanical Technician",
  "Kevin Nyam Hou Yen",
);
add(
  "fitter-2",
  "project-supervisor-1",
  project,
  "Fitter/Mechanical Technician",
  "Md Datu Firdaus",
);
add(
  "helper",
  "project-supervisor-3",
  project,
  "General Helper / Mechanical Fitter",
  "Rexly Pony",
);
add("project-service", "project", project, "Project Service Manager");
add(
  "project-coordinator",
  "project-service",
  project,
  "Project Services Coordinator",
  "Wardina Abd Rahman",
);
export const orgReference = {
  source: "reference documents/Lenog Organization Chart 2026.pdf",
  warning:
    "Reference occupants are not live assignments. Confirm placeholders and all reporting links with HR before approval, especially HR non-executive, driver-to-driver and Operation Engineer branches.",
  departments: [
    sales,
    tender,
    finance,
    hr,
    operation,
    engineering,
    rd,
    project,
  ],
  nodes,
};

/** Read-only visual reference. Virtual IDs are never persisted or assignments. */
export function referencePreview(): OrgChart {
  const departments = orgReference.departments.map((name, i) => ({
    id: -(i + 1),
    name,
  }));
  return {
    ready: true,
    version: 0,
    canAdmin: false,
    generatedAt: new Date().toISOString(),
    departments,
    positions: nodes.map((n, i) => ({
      id: `reference:${n.key}`,
      title: n.title,
      parentId: n.parentKey ? `reference:${n.parentKey}` : null,
      departmentId:
        departments.find((d) => d.name === n.department)?.id ?? null,
      departmentName: n.department,
      subDepartmentId: null,
      subDepartmentName: null,
      displayOrder: i,
      capacity: 1,
      status: "active",
      occupants: [],
      vacant: true,
      openPlaces: 1,
    })),
  };
}
