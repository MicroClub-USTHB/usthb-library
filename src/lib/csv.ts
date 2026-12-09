// Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF, newlines inside quotes).
// Enough for Google Sheets "Publish to web" CSV; avoids a dependency.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^﻿/, "");
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") endField();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      endRow();
    } else field += c;
  }
  if (field !== "" || row.length > 0) endRow();
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/** The (trimmed, lowercased) header row as `columns`, even with no data rows, and each data row as an object keyed by it. */
export function parseCsvTable(text: string): { columns: string[]; rows: Record<string, string>[] } {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { columns: [], rows: [] };
  const columns = header.map((h) => h.trim().toLowerCase());
  return { columns, rows: rows.map((r) => Object.fromEntries(columns.map((k, i) => [k, (r[i] ?? "").trim()]))) };
}

/** Rows as objects keyed by the (trimmed, lowercased) header row. */
export function parseCsvObjects(text: string): Record<string, string>[] {
  return parseCsvTable(text).rows;
}
