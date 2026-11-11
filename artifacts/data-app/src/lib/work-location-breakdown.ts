/** Presentation aliases only. Stored employee and recruitment values stay intact. */
export function standardizeWorkLocation(value: string | null | undefined): string {
  const name = value?.normalize("NFKC").trim().replace(/\s+/g, " ") || "Not Specified";
  const key = name.toLowerCase();
  if (key === "not specified") return "Not Specified";
  const territory = key.replace(/^(?:w\s*\.?\s*p\s*\.?\s*|wilayah persekutuan\s+)/, "");
  const territories: Record<string, string> = {
    labuan: "Labuan", "kuala lumpur": "Kuala Lumpur", putrajaya: "Putrajaya",
  };
  return Object.hasOwn(territories, territory) ? territories[territory] : name;
}

export function workLocationBreakdown(
  employees: readonly { name: string; value: number }[],
  requisitions: readonly { work_location: string | null; headcount: number; remaining_headcount?: number; status: string }[],
) {
  const locations = new Map<string, { name: string; currentEmployees: number; openPositions: number }>();
  function at(value: string | null) {
    const name = standardizeWorkLocation(value);
    const key = name.toLowerCase();
    let row = locations.get(key);
    if (!row) {
      row = { name, currentEmployees: 0, openPositions: 0 };
      locations.set(key, row);
    }
    return row;
  }
  for (const employee of employees) at(employee.name).currentEmployees += employee.value;
  for (const requisition of requisitions) {
    if (requisition.status !== "open") continue;
    // Requested heads, never the number of requests or a default of one.
    at(requisition.work_location).openPositions += requisition.remaining_headcount ?? requisition.headcount;
  }
  return [...locations.values()].sort((a, b) =>
    a.name === "Not Specified" ? (b.name === "Not Specified" ? 0 : 1)
      : b.name === "Not Specified" ? -1 : a.name.localeCompare(b.name),
  );
}
