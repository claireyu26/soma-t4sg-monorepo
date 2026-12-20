"use client";

import { useState, useTransition } from "react";
import { runAction } from "@/lib/client-errors";
import { restoreRecord, type RecordActionResult } from "./actions";

export type DeletedRow = {
  record_id: string;
  name: string;
  role: string;
  school: string;
  source: string;
  deleted_by: string;
  deleted_at: string;
};

const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });

/** Records taken out on this page, with a Restore button each. */
export function DeletedRecords({ rows, basedOnUploadId }: { rows: DeletedRow[]; basedOnUploadId: number | null }) {
  const [message, setMessage] = useState<RecordActionResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  if (rows.length === 0) return null;

  function restore(id: string) {
    setBusy(id);
    setMessage(null);
    start(async () => {
      const res = await runAction("records.restore", () => restoreRecord(id, basedOnUploadId));
      setBusy(null);
      setMessage(res);
    });
  }

  return (
    <details className="rounded-lg border border-neutral-200 text-sm dark:border-neutral-800">
      <summary className="cursor-pointer px-4 py-3 font-medium">Deleted records ({rows.length})</summary>
      <p className="px-4 text-neutral-600 dark:text-neutral-400">
        Not in the export. They stay out when their roster file is uploaded again, unless you restore them.
      </p>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`mx-4 mt-2 ${message.ok ? "text-green-800 dark:text-green-300" : "text-red-700 dark:text-red-300"}`}>
          {message.message}
        </p>
      )}
      <ul className="mt-2 max-h-96 divide-y divide-neutral-200 overflow-y-auto border-t border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
        {rows.map((r) => (
          <li key={r.record_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
            <span>
              {r.name} <span className="text-neutral-500">· {r.role} · {r.school || "no school"} · {r.source}</span>
              <span className="block text-xs text-neutral-500">
                Deleted by {r.deleted_by} on {timeFormat.format(new Date(r.deleted_at))} ET
              </span>
            </span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => restore(r.record_id)}
              className="rounded-md border border-neutral-300 px-2 py-0.5 disabled:opacity-50 dark:border-neutral-700"
            >
              {busy === r.record_id ? "Restoring…" : "Restore"}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
