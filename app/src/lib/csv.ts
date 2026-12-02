import Papa from "papaparse";

export type CsvRow = { line: number; values: string[] };

export type ParsedCsv = {
  /** Column names, trimmed and lowercased. */
  header: string[];
  rows: CsvRow[];
  /** Structural problems (wrong number of values, broken quotes), by line number. */
  problems: { line: number; message: string }[];
  /** True when the text contains U+FFFD, i.e. it wasn't saved as UTF-8. */
  looksMisencoded: boolean;
};

/**
 * Writes rows as CSV with a header. Values starting with = + - @ are escaped so
 * Excel doesn't run them as formulas.
 */
export function toCsv<C extends string>(columns: readonly C[], rows: Record<C, string | number | null>[]): string {
  return Papa.unparse(
    { fields: [...columns], data: rows.map((r) => columns.map((c) => r[c] ?? "")) },
    { escapeFormulae: true, newline: "\r\n" },
  );
}

/**
 * Parses CSV text. Line numbers match what you'd see in a text editor or Excel
 * (header = line 1), assuming no values contain line breaks.
 * Handles a UTF-8 BOM (Excel's "CSV UTF-8"), CRLF line endings and blank lines.
 */
export function parseCsv(text: string): ParsedCsv {
  const looksMisencoded = text.includes("�");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const result = Papa.parse<string[]>(text, { delimiter: ",", skipEmptyLines: false });
  const data = result.data;
  const header = (data[0] ?? []).map((h) => h.trim().toLowerCase());

  const problems: ParsedCsv["problems"] = [];
  const brokenLines = new Set<number>();
  for (const e of result.errors) {
    // Papa reports field-count mismatches too; we check those ourselves below.
    if (e.type === "FieldMismatch" || e.row === undefined) continue;
    brokenLines.add(e.row + 1);
    problems.push({ line: e.row + 1, message: `Could not read this line (${e.message}).` });
  }

  const rows: CsvRow[] = [];
  for (let i = 1; i < data.length; i++) {
    const values = data[i];
    const line = i + 1;
    if (values.every((v) => v.trim() === "")) continue; // blank line
    if (brokenLines.has(line)) continue;
    if (values.length !== header.length) {
      problems.push({
        line,
        message: `Has ${values.length} values but the header has ${header.length} columns.`,
      });
      continue;
    }
    rows.push({ line, values });
  }

  return { header, rows, problems, looksMisencoded };
}
