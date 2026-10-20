import * as XLSX from "xlsx";
import { SURVEY_SECTIONS } from "@workspace/db/survey-sections";

export const SURVEY_EXCEL_COLUMNS = [
  { key: "employeeCode", label: "Employee Code" },
  { key: "responseId", label: "Response ID" },
  { key: "npsScore", label: "eNPS - Advocacy & Company Promotion (0-10)" },
  { key: "esiScore", label: "Overall ESI (1-5)" },
  ...SURVEY_SECTIONS.filter((s) => s.id !== "enps-advocacy").map((s) => ({
    key: s.questions[0].id,
    label: `${s.category} - ${s.title} (1-5)`,
  })),
  { key: "comment", label: "Comment" },
];
const normalize = (s: unknown) =>
  String(s ?? "")
    .trim()
    .toLowerCase();
export function readSurveyExcel(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  if (!(
    (bytes[0] === 0x50 && bytes[1] === 0x4b) ||
    (bytes[0] === 0xd0 && bytes[1] === 0xcf)
  ))
    throw new Error(
      "This is not an Excel workbook. Use the .xlsx template or an Excel .xls workbook.",
    );
  const workbook = XLSX.read(data, { type: "array", sheetRows: 202 });
  if (!workbook.SheetNames.length)
    throw new Error("The workbook has no worksheets.");
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  // Check full dimension even when parsing a bounded number of rows.
  const range = XLSX.utils.decode_range(
    sheet["!fullref"] || sheet["!ref"] || "A1",
  );
  if (range.e.r > 200)
    throw new Error(
      "Use at most 200 response rows per file. Split larger files into smaller uploads.",
    );
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: true,
    raw: true,
  });
  const headers = (grid[0] ?? []).map(normalize);
  if (new Set(headers.filter(Boolean)).size !== headers.filter(Boolean).length)
    throw new Error("Duplicate column headers. Use the Excel template.");
  if (
    SURVEY_EXCEL_COLUMNS.some(
      (c) =>
        headers.filter(
          (h) => h === normalize(c.label) || h === normalize(c.key),
        ).length > 1,
    )
  )
    throw new Error(
      "Duplicate survey column mappings. Keep only one column for each survey question.",
    );
  const indices = new Map(
    SURVEY_EXCEL_COLUMNS.map((c) => [
      c.key,
      headers.findIndex(
        (h) => h === normalize(c.label) || h === normalize(c.key),
      ),
    ]),
  );
  const unknown = headers.filter(
    (h) =>
      h &&
      !SURVEY_EXCEL_COLUMNS.some(
        (c) => h === normalize(c.label) || h === normalize(c.key),
      ),
  );
  if (unknown.length)
    throw new Error(
      "Unrecognized column headers. Download the Excel template to use the correct survey columns.",
    );
  if (
    (indices.get("employeeCode")! < 0 && indices.get("responseId")! < 0) ||
    !SURVEY_EXCEL_COLUMNS.some(
      (c) =>
        (c.key === "npsScore" ||
          c.key === "esiScore" ||
          c.key.endsWith("_v1")) &&
        indices.get(c.key)! >= 0,
    )
  )
    throw new Error(
      "Missing response identification or survey columns. Use the Excel template.",
    );
  const rows = grid.slice(1).flatMap((cells, i) => {
    if (!cells.some((c) => String(c).trim())) return [];
    const get = (key: string) => cells[indices.get(key) ?? -1] ?? "";
    const rating = (key: string) => {
      const value = get(key);
      if (String(value).trim() === "") return null;
      // Preserve invalid text as text for the server to flag; never coerce it to zero/null.
      return typeof value === "number"
        ? value
        : /^\d+(\.\d+)?$/.test(String(value).trim())
          ? Number(value)
          : String(value);
    };
    for (const col of SURVEY_EXCEL_COLUMNS) {
      const colIndex = indices.get(col.key)!;
      if (
        colIndex >= 0 &&
        sheet[XLSX.utils.encode_cell({ r: i + 1, c: colIndex })]?.f
      )
        throw new Error(
          `Row ${i + 2}: formulas are not accepted. Paste survey results as values.`,
        );
    }
    return [
      {
        row: i + 2,
        employeeCode: String(get("employeeCode")).trim(),
        responseId: String(get("responseId")).trim(),
        npsScore: rating("npsScore"),
        esiScore: rating("esiScore"),
        comment: String(get("comment")).trim(),
        sectionAnswers: Object.fromEntries(
          SURVEY_EXCEL_COLUMNS.filter((c) => c.key.endsWith("_v1")).flatMap(
            (c) => {
              const value = rating(c.key);
              return value === null ? [] : [[c.key, value]];
            },
          ),
        ),
      },
    ];
  });
  if (!rows.length)
    throw new Error(
      "No response rows found. Fill in the first worksheet and upload it again.",
    );
  if (
    new TextEncoder().encode(JSON.stringify({ roundId: 1, rows })).length >
    90_000
  )
    throw new Error(
      "Response data is too large. Split it into smaller files or shorten comments.",
    );
  return rows;
}
export function downloadSurveyTemplate() {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    SURVEY_EXCEL_COLUMNS.map((c) => c.label),
  ]);
  sheet["!cols"] = SURVEY_EXCEL_COLUMNS.map((c) => ({
    wch: Math.min(60, Math.max(18, c.label.length)),
  }));
  XLSX.utils.book_append_sheet(book, sheet, "Responses");
  const instructions = [
    ["LENOG Satisfaction import"],
    [
      "Fill Responses (first sheet). One response per row; maximum 200 rows, 5 MB file.",
    ],
    [
      "Use Employee Code for identified responses OR a stable, unique Response ID for anonymous responses.",
    ],
    [
      "Keep anonymous Response IDs unchanged across uploads; do not use employee names or emails as IDs.",
    ],
    [
      "An employee can respond once per round. A Response ID can occur once per round.",
    ],
    [
      "Select an open round in the dashboard. Closed rounds cannot receive imports.",
    ],
    [
      "All ratings are optional, but each row must contain at least one rating. Blank means unanswered, never zero.",
    ],
    [
      "Advocacy is 0–10 (integer). Overall ESI and the other eight section ratings are 1–5.",
    ],
    [
      "Do not substitute aggregate percentages for individual answers. Paste values, not formulas.",
    ],
    [
      "Traditional eNPS = (promoters − detractors) / NPS answers × 100; section % = mean(rating / maximum × 100).",
    ],
    [
      "Preview includes only valid new rows. Confirm saves them without changing existing responses.",
    ],
    ...SURVEY_SECTIONS.map((s) => [
      `${s.category}: ${s.title}`,
      s.questions[0].label,
    ]),
  ];
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet(instructions),
    "Instructions",
  );
  XLSX.writeFile(book, "LENOG_Satisfaction_Template.xlsx");
}
