import * as XLSX from "xlsx";
import {
  calculatePayroll,
  DEFAULT_PAYROLL_CATEGORIES,
  isProjectCategory,
  PAYROLL_MONTHS,
  payrollInputSchema,
  payrollWorkbookPaymentSchema,
  projectCodeKey,
  readWorkbookProjectCode,
  type PayrollCategory,
  type PayrollWorkbookPayment,
  roundMoney,
} from "@workspace/db/freelance-payroll";
import type { PayrollImport } from "./freelance-payroll-api";

export interface PayrollImportPreview {
  data: PayrollImport;
  issues: string[];
  warnings: string[];
  total: number;
  sourceRows: number;
  statusSummary: {
    done: { count: number; amount: number };
    pending: { count: number; amount: number };
    unknown: number;
    doneWithoutDate: number;
  };
}
async function hashSourceRow(columns: unknown[]) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(columns)),
      ),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}
export async function parsePayrollWorkbook(
  bytes: ArrayBuffer,
  savedCategories: Pick<
    PayrollCategory,
    "name" | "isProject" | "projectCodes"
  >[] = [],
): Promise<PayrollImportPreview> {
  const book = XLSX.read(bytes, { type: "array" });
  const sheet = book.Sheets["Payroll Summary"];
  if (!sheet)
    throw new Error(
      'The workbook needs a "Payroll Summary" sheet, as in Overall Freelance Payroll Summary 2026.',
    );
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: null,
  });
  if (
    String(rows[2]?.[4]).trim() !== "Name" ||
    String(rows[2]?.[16]).trim() !== "Grand Total"
  )
    throw new Error(
      "The Payroll Summary columns do not match the reference workbook.",
    );
  const year = Number(String(rows[0]?.[0]).match(/20\d{2}/)?.[0]);
  if (!year)
    throw new Error("The workbook heading must specify the payroll year.");
  const data: PayrollImport = { manpower: [], categories: [], records: [] };
  const issues: string[] = [],
    warnings: string[] = [];
  const txt = (value: unknown) => (value == null ? "" : String(value).trim());
  const headings = rows[2].map((value) => txt(value).toLowerCase());
  const statusColumn = headings.findIndex(
    (label) => label === "status" || label === "payment status",
  );
  const dateColumn = headings.indexOf("payment date");
  let projectCodeColumn: number | undefined;
  const savedCategoriesByName = new Map(
    savedCategories.map((category) => [
      category.name.trim().toLowerCase(),
      category,
    ]),
  );
  const projectMappingsByName = new Map(
    savedCategories
      .filter(isProjectCategory)
      .map(({ name, projectCodes }) => [
        name.trim().toLowerCase(),
        new Set(projectCodes?.map(projectCodeKey)),
      ]),
  );
  const allProjectMappings = new Set(
    [...projectMappingsByName.values()].flatMap((codes) => [...codes]),
  );
  const statusSummary: PayrollImportPreview["statusSummary"] = {
    done: { count: 0, amount: 0 },
    pending: { count: 0, amount: 0 },
    unknown: 0,
    doneWithoutDate: 0,
  };
  const num = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
  const categories = new Map<string, { name: string; department: string }>(
    DEFAULT_PAYROLL_CATEGORIES.map(([name, department]) => [
      name.toLowerCase(),
      { name, department },
    ]),
  );
  const ref = book.Sheets["Reference"];
  if (ref)
    for (const r of XLSX.utils
      .sheet_to_json<unknown[]>(ref, { header: 1 })
      .slice(1)) {
      if (txt(r[0]))
        categories.set(txt(r[0]).toLowerCase(), {
          name: txt(r[0]),
          department: txt(r[1]) || "NA",
        });
    }
  const banks = book.Sheets["Bank Details Vlookup"];
  if (banks)
    for (const r of XLSX.utils
      .sheet_to_json<unknown[]>(banks, { header: 1 })
      .slice(1)) {
      if (txt(r[1]))
        data.manpower.push({
          name: txt(r[1]),
          nric: txt(r[5]),
          bankName: txt(r[2]),
          bankAccount: txt(r[3]),
          position: "",
          remark: txt(r[4]),
        });
    }
  const occurrences = new Map<string, number>();
  const legacyOccurrences = new Map<string, number>();
  let sourceRows = 0;
  for (let i = 3; i < rows.length; i++) {
    const r = rows[i];
    if (!txt(r[4])) continue;
    sourceRows++;
    const label = `Row ${i + 1}`;
    const sourceStatus = txt(r[statusColumn]).toLowerCase();
    const status =
      sourceStatus === "done"
        ? "DONE"
        : sourceStatus === "pending"
          ? "PENDING"
          : null;
    const sourceDate = r[dateColumn];
    const excelDate =
      typeof sourceDate === "number"
        ? XLSX.SSF.parse_date_code(sourceDate, {
            date1904: Boolean(book.Workbook?.WBProps?.date1904),
          })
        : null;
    const dateText = txt(sourceDate);
    const localDate = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(dateText);
    const isoDate = (
      y: number | string,
      m: number | string,
      d: number | string,
    ) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const parsedDate = payrollWorkbookPaymentSchema.safeParse({
      status,
      paymentDate: excelDate
        ? isoDate(excelDate.y, excelDate.m, excelDate.d)
        : localDate
          ? isoDate(localDate[3], localDate[2], localDate[1])
          : dateText || null,
    });
    const paymentDate = parsedDate.success ? parsedDate.data.paymentDate : null;
    const workbookPayment: PayrollWorkbookPayment = { status, paymentDate };
    if (status === "DONE") {
      statusSummary.done.count++;
      if (!paymentDate) {
        statusSummary.doneWithoutDate++;
        warnings.push(
          `${label}: Done without a valid payment date. HR payment verification is required.`,
        );
      }
    } else if (status === "PENDING") {
      statusSummary.pending.count++;
    } else {
      statusSummary.unknown++;
      warnings.push(
        `${label}: ${sourceStatus ? "Unrecognised" : "Missing"} payment status. Review in Excel; new entries remain Pending.`,
      );
    }
    const categoryName = txt(r[0]);
    const categoryKey = categoryName.toLowerCase();
    const category = savedCategoriesByName.get(categoryKey) ?? {
      name: categoryName,
    };
    let projectCode: string | undefined;
    if (isProjectCategory(category)) {
      projectCodeColumn ??= headings.indexOf("project code");
      const dedicatedColumn = projectCodeColumn !== -1;
      const code = txt(r[dedicatedColumn ? projectCodeColumn : 1]);
      const projectMappings =
        categoryKey === "project"
          ? allProjectMappings
          : projectMappingsByName.get(categoryKey);
      projectCode = readWorkbookProjectCode(
        code,
        dedicatedColumn || projectMappings?.has(projectCodeKey(code)) === true,
      );
    }
    if (!categories.has(categoryName.toLowerCase()))
      categories.set(categoryName.toLowerCase(), {
        name: categoryName,
        department: "NA",
      });
    const month =
      PAYROLL_MONTHS.findIndex(
        (m) => m.toLowerCase() === txt(r[19]).toLowerCase(),
      ) + 1;
    const [hash, legacyHash] = await Promise.all([
      hashSourceRow(
        r
          .slice(0, 20)
          .filter((_, col) => col !== dateColumn && col !== statusColumn),
      ),
      hashSourceRow(r.slice(0, 21)),
    ]);
    const occurrence = (occurrences.get(hash) || 0) + 1;
    const legacyOccurrence = (legacyOccurrences.get(legacyHash) || 0) + 1;
    occurrences.set(hash, occurrence);
    legacyOccurrences.set(legacyHash, legacyOccurrence);
    const sourceKey = `workbook-v2:${year}:${hash}:${occurrence}`;
    const legacySourceKey = `workbook:${year}:${legacyHash}:${legacyOccurrence}`;
    if (typeof r[16] !== "number" || !Number.isFinite(r[16])) {
      issues.push(
        `${label}: Grand Total is missing or invalid. This row cannot create a payroll entry.`,
      );
      if (categoryName && month && txt(r[1]) && status) {
        (data.paymentUpdates ??= []).push({
          sourceKey,
          legacySourceKey,
          workbookPayment,
          categoryName,
          ...(projectCode ? { projectCode } : {}),
          name: txt(r[4]),
          nric: txt(r[5]) || "NA",
          reference: txt(r[1]),
          year,
          month,
        });
      }
      continue;
    }
    const details: PayrollImport["records"][number]["details"] = {
      name: txt(r[4]),
      nric: txt(r[5]) || "NA",
      bankName: txt(r[6]),
      bankAccount: txt(r[7]),
      position: txt(r[8]) || "NA",
      reference: txt(r[1]),
      pic: txt(r[2]) || "NA",
      mode: "hourly",
      rate: num(r[9]),
      hours1: num(r[10]),
      hours15: num(r[11]),
      hours2: num(r[12]),
      lumpSum: num(r[13]),
      adjustment: num(r[14]),
      adjustment2: num(r[15]),
      remark: txt(r[17]),
      year,
      month,
    };
    if (
      details.rate <= 0 ||
      Math.abs(calculatePayroll(details).grandTotal - r[16]) > 0.011
    ) {
      details.mode = "lump_sum";
      details.lumpSum = roundMoney(
        r[16] - details.adjustment - details.adjustment2,
      );
      if (
        Math.abs(
          num(r[13]) + details.adjustment + details.adjustment2 - r[16],
        ) > 0.011
      )
        warnings.push(
          `${label}: recorded Grand Total retained as a lump sum because it differs from the source subtotal.`,
        );
    }
    if (
      paymentDate &&
      paymentDate.slice(0, 7) !== `${year}-${String(month).padStart(2, "0")}`
    )
      warnings.push(
        `${label}: Payment Date differs from the stated payroll year/month. Both values are retained.`,
      );
    if (!txt(r[5]) || !txt(r[2]) || !txt(r[8]))
      warnings.push(
        `${label}: missing NRIC, PIC or position is recorded as NA; review after import.`,
      );
    const validation = payrollInputSchema.safeParse({
      ...details,
      manpowerId: 1,
      categoryId: 1,
    });
    if (!validation.success) {
      issues.push(
        `${label}: ${validation.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}; excluded.`,
      );
      continue;
    }
    if (status === "DONE")
      statusSummary.done.amount += Math.round(
        calculatePayroll(details).grandTotal * 100,
      );
    if (status === "PENDING")
      statusSummary.pending.amount += Math.round(
        calculatePayroll(details).grandTotal * 100,
      );
    data.records.push({
      sourceKey,
      legacySourceKey,
      workbookPayment,
      categoryName,
      ...(projectCode ? { projectCode } : {}),
      details,
    });
  }
  data.categories = [...categories.values()];
  const total = roundMoney(
    data.records.reduce(
      (sum, r) => sum + calculatePayroll(r.details).grandTotal,
      0,
    ),
  );
  const summary = book.Sheets["Summary"];
  const recordedSummary =
    summary &&
    XLSX.utils
      .sheet_to_json<unknown[]>(summary, { header: 1 })
      .find((r) => txt(r[4]) === "Grand Total")?.[5];
  if (
    typeof recordedSummary === "number" &&
    Math.abs(recordedSummary - total) > 0.01
  )
    warnings.unshift(
      `The Summary sheet shows RM ${recordedSummary.toFixed(2)}, while valid Payroll Summary rows total RM ${total.toFixed(2)}. The tracker uses the detailed payroll rows; review the source summary before reconciling.`,
    );
  statusSummary.done.amount /= 100;
  statusSummary.pending.amount /= 100;
  return { data, issues, warnings, sourceRows, total, statusSummary };
}
