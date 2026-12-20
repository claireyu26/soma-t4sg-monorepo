"use client";

import { useState, useTransition } from "react";
import { runAction } from "@/lib/client-errors";
import { removeRosterFile } from "./roster-actions";

export type FileSummary = { name: string; rows: number; tabs: number };

/** The roster files the current records came from, each with a Remove button. */
export function FilesInApp({ files, basedOnUploadId }: { files: FileSummary[]; basedOnUploadId: number | null }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  function remove(name: string, rows: number) {
    const ok = window.confirm(
      `Take ${name} out of the app? Its ${rows} record${rows === 1 ? "" : "s"} will be removed and duplicates re-checked. ` +
        "Past review decisions stay in the log. You can upload the file again later.",
    );
    if (!ok) return;
    setBusy(name);
    setMessage(null);
    start(async () => {
      const res = await runAction("upload.removeFile", () => removeRosterFile(name, basedOnUploadId));
      setBusy(null);
      setMessage(
        res.ok
          ? { ok: true, text: `Removed ${name} (${res.removed} records). ${res.remaining} records left.` }
          : { ok: false, text: res.message },
      );
    });
  }

  if (files.length === 0) return null;

  return (
    <details className="rounded-lg border border-neutral-200 text-sm dark:border-neutral-800">
      <summary className="cursor-pointer px-4 py-3 font-medium">
        Files in the app ({files.length})
      </summary>
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`mx-4 mb-2 rounded-md p-2 ${message.ok ? "bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100" : "bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100"}`}
        >
          {message.text}
        </p>
      )}
      <ul className="max-h-80 overflow-y-auto border-t border-neutral-200 dark:border-neutral-800">
        {files.map((f) => (
          <li key={f.name} className="flex items-center justify-between gap-4 px-4 py-1.5">
            <span className="truncate">{f.name}</span>
            <span className="flex shrink-0 items-center gap-4 text-neutral-500">
              {f.rows} records{f.tabs > 1 ? `, ${f.tabs} tabs` : ""}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => remove(f.name, f.rows)}
                className="rounded-md border border-neutral-300 px-2 py-0.5 text-neutral-700 hover:border-red-400 hover:text-red-700 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300"
              >
                {busy === f.name ? "Removing…" : "Remove"}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
