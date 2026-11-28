import "server-only";
import ExcelJS from "exceljs";
import { EXPORT_COLUMNS } from "./export";
import type { ParticipantRow } from "./validate";

type ExportInfo = { exportedBy: string; exportedAt: Date; people: number; pendingPairs: number; conflicts: number };

/**
 * final_export.xlsx: a "Participants" sheet (one row per record, with person_id) and an
 * "Export info" sheet. Text stays text (leading zeros in student IDs survive), dob is a
 * real Excel date, dob_is_estimated is TRUE/FALSE, source_row is a number.
 */
export async function buildExportWorkbook(rows: ParticipantRow[], info: ExportInfo): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SOMA School Data Reviewer";
  wb.created = info.exportedAt;

  const ws = wb.addWorksheet("Participants", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = EXPORT_COLUMNS.map((key) => ({
    header: key,
    key,
    width: Math.min(40, Math.max(12, key.length + 2)),
    style: key === "dob" ? { numFmt: "yyyy-mm-dd" } : undefined,
  }));
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: EXPORT_COLUMNS.length } };

  for (const r of rows) {
    ws.addRow(
      Object.fromEntries(
        EXPORT_COLUMNS.map((key) => {
          const v = r[key];
          // ISO date -> Excel date at midnight UTC (exceljs writes UTC, so no day shift).
          if (key === "dob" && typeof v === "string") return [key, new Date(`${v}T00:00:00Z`)];
          return [key, v ?? null];
        }),
      ),
    );
  }

  const about = wb.addWorksheet("Export info");
  about.columns = [
    { header: "Item", key: "k", width: 28 },
    { header: "Value", key: "v", width: 40 },
  ];
  about.getRow(1).font = { bold: true };
  about.addRows([
    { k: "Exported at (UTC)", v: info.exportedAt.toISOString() },
    { k: "Exported by", v: info.exportedBy },
    { k: "Records", v: rows.length },
    { k: "People (unique person_id)", v: info.people },
    { k: "Pairs still pending review", v: info.pendingPairs },
    { k: "Unresolved conflicts", v: info.conflicts },
  ]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
