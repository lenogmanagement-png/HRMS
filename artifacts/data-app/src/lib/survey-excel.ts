import * as XLSX from "xlsx";
import {
  ORIGINAL_QUESTIONS,
  agreementPercentage,
} from "@workspace/db/survey-sections";

export const SURVEY_EXCEL_COLUMNS = [
  { key: "responseId", label: "Anonymous Response ID" },
  { key: "department", label: "Department (Anonymous)" },
  { key: "npsScore", label: "Recommendation Score (0-10)" },
  ...ORIGINAL_QUESTIONS.map((q) => ({
    key: q.id,
    label: `${q.section} | ${q.id.startsWith("enps") ? "Q" + q.id.slice(-2) : q.id}`,
  })),
  { key: "comment", label: "Comment" },
];
const norm = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
const questionWording = (v: unknown) =>
  norm(v)
    .replace(/^\d+\.\s*/, "")
    .replace(/[’‘]/g, "'")
    .replace(/[.?!]+$/, "");
const numericValue = (v: unknown): number | string | null => {
  const text = norm(v);
  if (!text) return null;
  return typeof v === "number"
    ? v
    : /^\d+(\.\d+)?$/.test(text)
      ? Number(text)
      : String(v);
};
const value = (v: unknown): number | string | null => {
  const text = norm(v);
  if (text === "agree") return 5;
  if (text === "neutral") return 3;
  if (text === "disagree") return 1;
  return numericValue(v);
};
export function readSurveyExcel(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  if (!(
    (bytes[0] === 0x50 && bytes[1] === 0x4b) ||
    (bytes[0] === 0xd0 && bytes[1] === 0xcf)
  ))
    throw new Error("This is not an Excel workbook.");
  const book = XLSX.read(data, { type: "array", sheetRows: 1002 });
  // Original exports have a category banner above their actual headers.
  const name =
    book.SheetNames.find((n) => /responses/i.test(n)) ?? book.SheetNames[0];
  if (!name) throw new Error("The workbook has no worksheets.");
  const sheet = book.Sheets[name];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: true,
    raw: true,
  });
  const headerRow = grid.findIndex((r) =>
    r.some((c) =>
      /timestamp|anonymous response id|response id|recommendation score|npsscore/i.test(
        String(c),
      ),
    ),
  );
  if (headerRow < 0) throw new Error("Unrecognized questionnaire headers.");
  const headers = grid[headerRow].map(norm);
  if (
    new Set(headers.filter(Boolean)).size !== headers.filter(Boolean).length &&
    headers[0] !== "timestamp"
  )
    throw new Error("Duplicate column headers.");
  const original = headers[0] === "timestamp";
  const enps = original && headers.some((h) => h.includes("0-10"));
  const esi =
    original && !enps && headers.some((h) => h.includes("leadership"));
  const find = (...names: string[]) =>
    headers.findIndex((h) => names.some((n) => h === norm(n)));
  const responseCol = find(
    "Anonymous Response ID",
    "Response ID",
    "responseId",
  );
  const deptCol = find("Department (Anonymous)", "Department", "department");
  const npsCol = original
    ? enps
      ? 1
      : -1
    : find(
        "Recommendation Score (0-10)",
        "npsScore",
        "eNPS - Advocacy & Company Promotion (0-10)",
      );
  const esiCol = find("Overall ESI (1-5)", "esiScore");
  const columns = new Map<string, number>();
  for (const q of ORIGINAL_QUESTIONS) {
    const c = original
      ? enps === q.id.startsWith("enps") && (enps || esi)
        ? headers.findIndex(
            (h) => questionWording(h) === questionWording(q.label),
          )
        : -1
      : headers.findIndex(
          (h) =>
            h === q.id ||
            (q.id.startsWith("enps")
              ? new RegExp(`\\|\\s*q${q.id.slice(-2)}$`, "i").test(h)
              : h.endsWith("| " + q.id)),
        );
    if (c >= 0) columns.set(q.id, c);
  }
  if (npsCol < 0 && esiCol < 0 && !columns.size)
    throw new Error("No recognized survey questions.");
  const mapped = [
    ...columns.values(),
    npsCol,
    esiCol,
    deptCol,
    responseCol,
  ].filter((c) => c >= 0);
  if (new Set(mapped).size !== mapped.length)
    throw new Error("Duplicate survey column mappings.");
  const commentsCol = find("Comment");
  const restricted = book.Sheets["HR Restricted Comments"];
  const comments = new Map<string, string[]>();
  if (restricted)
    for (const r of XLSX.utils
      .sheet_to_json<unknown[]>(restricted, { header: 1, defval: "" })
      .slice(1)) {
      if (String(r[3] ?? "").trim())
        comments.set(String(r[0]), [
          ...(comments.get(String(r[0])) ?? []),
          `${r[1]}: ${r[3]}`,
        ]);
    }
  let ordinal = 0;
  const rows = grid.slice(headerRow + 1).flatMap((cells, index) => {
    const answers = Object.fromEntries(
      [...columns].flatMap(([id, c]) =>
        value(cells[c]) === null ? [] : [[id, value(cells[c])]],
      ),
    );
    const npsScore = npsCol < 0 ? null : numericValue(cells[npsCol]);
    const overall = esiCol < 0 ? null : numericValue(cells[esiCol]);
    // Ignore blank, category legends and non-response rows, even when formatted.
    if (npsScore === null && overall === null && !Object.keys(answers).length)
      return [];
    if (original && !cells[0]) return [];
    ordinal++;
    const row = headerRow + index + 2;
    for (let c = 0; c < cells.length; c++)
      if (sheet[XLSX.utils.encode_cell({ r: row - 1, c })]?.f)
        throw new Error(`Row ${row}: formulas are not accepted. Paste values.`);
    const responseId = original
      ? `${enps ? "ENPS" : "ESI"}-ANON-${String(ordinal).padStart(3, "0")}`
      : String(cells[responseCol] ?? "").trim();
    const commentParts: string[] = [];
    if (original) {
      const ratingCols = new Set([...columns.values(), npsCol, 0]);
      cells.forEach((v, c) => {
        if (!ratingCols.has(c) && String(v ?? "").trim())
          commentParts.push(`${grid[headerRow][c] || "Feedback"}: ${v}`);
      });
    } else if (commentsCol >= 0 && cells[commentsCol])
      commentParts.push(String(cells[commentsCol]));
    commentParts.push(...(comments.get(responseId) ?? []));
    const esiValues = Object.entries(answers)
      .filter(([id]) => id.startsWith("esi_"))
      .map(([, v]) => v);
    const validEsi =
      esiValues.length &&
      esiValues.every((v) => typeof v === "number" && [1, 3, 5].includes(v));
    const pct = validEsi ? agreementPercentage(esiValues as number[]) : null;
    return [
      {
        row,
        responseId,
        department: String(cells[deptCol] ?? "").trim(),
        npsScore,
        esiScore:
          overall ?? (pct === null ? null : Math.round((pct / 20) * 100) / 100),
        sectionAnswers: answers,
        comment: commentParts.join("\n"),
      },
    ];
  });
  if (!rows.length) throw new Error("No response rows found.");
  if (rows.length > 200)
    throw new Error("Use at most 200 response rows per file.");
  if (
    new TextEncoder().encode(JSON.stringify({ roundId: 1, rows })).length >
    900_000
  )
    throw new Error("Response data is too large. Split the workbook.");
  return rows;
}
export function downloadSurveyTemplate() {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([SURVEY_EXCEL_COLUMNS.map((c) => c.label)]),
    "Responses",
  );
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["LENOG anonymous questionnaire"],
      ["Record Department only. Never enter employee names, codes or emails."],
      [
        "Use an opaque unique Response ID and keep it unchanged on repeat uploads.",
      ],
      [
        "Recommendation: integer 0–10. Original questionnaire: Agree, Neutral or Disagree. Blank means unanswered.",
      ],
      [
        "Proposed ESI/category rule: percentage Agree among valid answers. Pending HR confirmation.",
      ],
      [
        "Import only into the correct open round in Employee Satisfaction. Missing historical departments stay Unspecified.",
      ],
      ...ORIGINAL_QUESTIONS.map((q) => [q.id, q.label]),
    ]),
    "Instructions",
  );
  XLSX.writeFile(book, "LENOG_Anonymous_Satisfaction_Template.xlsx");
}
