// Serves the final export as /export/download/xlsx or /export/download/csv.
// (Not /export/final_export.xlsx: the repo's .gitignore blocks *.xlsx and *.csv paths,
// so route folders with those names never get committed.)

import { requireReviewer } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { EXPORT_COLUMNS } from "@/lib/export";
import { computeExport, exportFileName } from "@/lib/export-server";
import { createClient } from "@/lib/supabase/server";
import { buildExportWorkbook } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ format: string }> }) {
  const { format } = await params;
  if (format !== "xlsx" && format !== "csv") return new Response("Not found", { status: 404 });

  const reviewer = await requireReviewer();
  const supabase = await createClient();
  const { rows, summary, pendingPairs, conflicts } = await computeExport(supabase);

  let body: BodyInit;
  let contentType: string;
  if (format === "xlsx") {
    const buf = await buildExportWorkbook(rows, {
      exportedBy: reviewer.email,
      exportedAt: new Date(),
      people: summary.people,
      pendingPairs,
      conflicts: conflicts.length,
    });
    body = new Uint8Array(buf);
    contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  } else {
    const csvRows = rows.map((r) =>
      Object.fromEntries(
        EXPORT_COLUMNS.map((key) => {
          const v = r[key];
          return [key, typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v];
        }),
      ) as Record<(typeof EXPORT_COLUMNS)[number], string | number | null>,
    );
    // BOM so Excel opens it as UTF-8 (accented names stay intact).
    body = "﻿" + toCsv(EXPORT_COLUMNS, csvRows);
    contentType = "text/csv; charset=utf-8";
  }

  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${exportFileName(format)}"`,
      "Cache-Control": "no-store",
    },
  });
}
