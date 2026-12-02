"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { MAX_ROSTER_BYTES } from "@/lib/contract";
import { processRosters, type RosterResult } from "./roster-actions";

const EXTENSIONS = [".xlsx", ".xlsm", ".csv", ".tsv", ".docx"];
const ACCEPT = EXTENSIONS.join(",");
const readable = (name: string) => EXTENSIONS.some((e) => name.toLowerCase().endsWith(e));

function size(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function RosterForm({ hasData }: { hasData: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [skippedNames, setSkippedNames] = useState<string[]>([]);
  const [result, setResult] = useState<RosterResult | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pending, start] = useTransition();
  const [action, setAction] = useState<"preview" | "save" | null>(null);
  const [schoolYear, setSchoolYear] = useState("");
  const [removeFiles, setRemoveFiles] = useState<string[]>([]);

  function add(list: FileList | File[] | null) {
    if (!list) return;
    const incoming = Array.from(list);
    const ok = incoming.filter((f) => readable(f.name) && !f.name.startsWith("~$") && !f.name.startsWith("."));
    const other = incoming.filter((f) => !ok.includes(f) && !f.name.startsWith("."));
    setFiles((cur) => {
      const byName = new Map(cur.map((f) => [f.name.toLowerCase(), f]));
      for (const f of ok) byName.set(f.name.toLowerCase(), f); // same name again: keep the newest
      return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
    });
    setSkippedNames(other.map((f) => f.name));
    setResult(null);
    setRemoveFiles([]);
  }

  function remove(name: string) {
    setFiles((cur) => cur.filter((f) => f.name !== name));
    setResult(null);
    setRemoveFiles([]);
  }

  // Ticking "replace the older version" changes the numbers, so preview again straight away.
  function toggleRemove(name: string, on: boolean) {
    const next = on ? [...new Set([...removeFiles, name])] : removeFiles.filter((n) => n !== name);
    setRemoveFiles(next);
    go(false, next);
  }

  const total = files.reduce((n, f) => n + f.size, 0);
  const tooBig = total > MAX_ROSTER_BYTES;

  const yearOk = schoolYear.trim() === "" || /^\d{4}-\d{2}$/.test(schoolYear.trim());

  function go(save: boolean, remove: string[] = removeFiles) {
    if (files.length === 0 || tooBig || !yearOk) return;
    if (save && result?.ok) {
      const ok = window.confirm(
        `Save ${result.summary.participantCount} records and ${result.summary.candidateCount} possible duplicate pairs to the app? Past review decisions are kept.`,
      );
      if (!ok) return;
    }
    const fd = new FormData();
    for (const f of files) fd.append("rosters", f);
    fd.set("schoolYear", schoolYear.trim());
    for (const r of remove) fd.append("removeFiles", r);
    if (save && result?.ok) fd.set("basedOnUploadId", String(result.basedOnUploadId));
    setAction(save ? "save" : "preview");
    start(async () => {
      const res = await processRosters(fd, save);
      setResult(res);
      if (res.ok && res.saved) {
        setFiles([]);
        setRemoveFiles([]);
        if (fileInput.current) fileInput.current.value = "";
        if (folderInput.current) folderInput.current.value = "";
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          add(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-8 text-center text-sm ${
          dragging ? "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900" : "border-neutral-300 dark:border-neutral-700"
        }`}
      >
        <p className="font-medium">Drag roster files here</p>
        <p className="text-neutral-600 dark:text-neutral-400">
          As many as you like, in any layout: Excel (.xlsx), CSV or Word (.docx). Every tab and table is read.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="rounded-md border border-neutral-300 px-3 py-1.5 font-medium dark:border-neutral-700"
          >
            Choose files
          </button>
          <button
            type="button"
            onClick={() => folderInput.current?.click()}
            className="rounded-md border border-neutral-300 px-3 py-1.5 font-medium dark:border-neutral-700"
          >
            Choose a folder
          </button>
        </div>
        <input ref={fileInput} type="file" multiple accept={ACCEPT} hidden onChange={(e) => add(e.target.files)} />
        <input
          ref={folderInput}
          type="file"
          multiple
          hidden
          // Lets people pick a whole folder of rosters at once.
          {...({ webkitdirectory: "" } as Record<string, string>)}
          onChange={(e) => add(e.target.files)}
        />
      </div>

      {skippedNames.length > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          Not added (can&apos;t be read): {skippedNames.join(", ")}. Save old .xls or .doc files as .xlsx or .docx.
          PDFs need copying into a spreadsheet first.
        </p>
      )}

      {files.length > 0 && (
        <section className="rounded-lg border border-neutral-200 text-sm dark:border-neutral-800">
          <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-2 dark:border-neutral-800">
            <span className="font-medium">
              {files.length} file{files.length === 1 ? "" : "s"} ({size(total)})
            </span>
            <button type="button" onClick={() => { setFiles([]); setResult(null); }} className="text-neutral-600 underline dark:text-neutral-400">
              Clear all
            </button>
          </div>
          <ul className="max-h-64 overflow-y-auto">
            {files.map((f) => (
              <li key={f.name} className="flex items-center justify-between gap-4 px-4 py-1.5">
                <span className="truncate">{f.name}</span>
                <span className="flex shrink-0 items-center gap-3 text-neutral-500">
                  {size(f.size)}
                  <button type="button" onClick={() => remove(f.name)} aria-label={`Remove ${f.name}`} className="hover:text-red-600">
                    ✕
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <label className="flex flex-wrap items-center gap-3 text-sm">
        <span className="font-medium">School year</span>
        <input
          value={schoolYear}
          onChange={(e) => {
            setSchoolYear(e.target.value);
            setResult(null);
          }}
          placeholder="e.g. 2025-26"
          className="w-32 rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
        />
        <span className="text-neutral-600 dark:text-neutral-400">
          Optional. Used only for rows and files that don&apos;t say their school year.
        </span>
        {!yearOk && <span className="text-red-700 dark:text-red-300">Write it like 2025-26.</span>}
      </label>

      {tooBig && <p className="text-sm text-red-700 dark:text-red-300">That&apos;s more than 50 MB. Upload the files in a few batches.</p>}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => go(false)}
          disabled={files.length === 0 || tooBig || !yearOk || pending}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {pending && action === "preview" ? "Cleaning…" : "Clean and preview"}
        </button>
        {result?.ok && !result.saved && (
          <button
            type="button"
            onClick={() => go(true)}
            disabled={pending}
            className="rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {pending && action === "save" ? "Saving…" : hasData ? "Add to the app" : "Save to the app"}
          </button>
        )}
      </div>

      {result && <RosterReport result={result} removeFiles={removeFiles} onToggleRemove={toggleRemove} busy={pending} />}
    </div>
  );
}

function RosterReport({
  result,
  removeFiles,
  onToggleRemove,
  busy,
}: {
  result: RosterResult;
  removeFiles: string[];
  onToggleRemove: (name: string, on: boolean) => void;
  busy: boolean;
}) {
  if (!result.ok) {
    return (
      <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
        {result.message}
      </div>
    );
  }
  const s = result.summary;
  return (
    <section className="flex flex-col gap-4 text-sm">
      {result.saved ? (
        <div role="status" className="rounded-lg border border-green-300 bg-green-50 p-4 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100">
          Saved. The app now has {s.participantCount} records and {s.candidateCount} possible duplicate pairs.{" "}
          <Link href="/queue" className="font-medium underline">
            Go to the review queue
          </Link>
        </div>
      ) : (
        <div role="status" className="rounded-lg border border-blue-300 bg-blue-50 p-4 text-blue-950 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100">
          Preview only, nothing is saved yet. Check the numbers below, then click the green button to save.
        </div>
      )}

      <dl className="grid gap-3 sm:grid-cols-4">
        <Stat label="New rows from these files" value={result.newRowCount} />
        <Stat label="Rows already in the app, kept" value={result.keptRowCount} />
        <Stat label="Old rows replaced (same file name)" value={result.replacedRowCount} />
        <Stat label="Total records" value={s.participantCount} />
        <Stat label="Possible duplicates: almost certain (9-10)" value={s.scoreBands.high} />
        <Stat label="To review (5-8)" value={s.scoreBands.review} />
        <Stat label="Unlikely, hidden (1-4)" value={s.scoreBands.low} />
        <Stat label="Schools" value={`${s.schoolCount} (+${s.rowsWithoutSchool} rows blank)`} />
      </dl>

      {!result.saved && Object.keys(result.olderVersions).length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">Some files look like new versions of files already in the app</p>
          <p className="mt-1">
            If a file replaces an older one, tick it so the older file&apos;s students aren&apos;t added twice. If they&apos;re
            different rosters, leave it unticked.
          </p>
          <ul className="mt-2 space-y-1">
            {Object.entries(result.olderVersions).flatMap(([newer, olders]) =>
              olders.map((old) => (
                <li key={old}>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={busy}
                      checked={removeFiles.includes(old)}
                      onChange={(e) => onToggleRemove(old, e.target.checked)}
                    />
                    <span>
                      <strong>{newer}</strong> replaces <strong>{old}</strong> (take {old} out of the app)
                    </span>
                  </label>
                </li>
              )),
            )}
          </ul>
        </div>
      )}

      {result.notImported.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">Files that couldn&apos;t be read (everything else was):</p>
          <ul className="mt-1 list-disc pl-5">
            {result.notImported.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {result.decisionImpact.changed > 0 && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          {result.decisionImpact.changed} pair{result.decisionImpact.changed === 1 ? "" : "s"} with past decisions now
          belong to different students (a file with the same name has changed). Those pairs will need reviewing again.
        </div>
      )}

      {result.attention.length > 0 && (
        <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <p className="font-medium">What the cleaning noticed</p>
          <p className="mt-1 text-neutral-600 dark:text-neutral-400">
            These don&apos;t stop the upload. Rows are kept and flagged so you can check them later.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {result.attention.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          {result.attention.some((a) => a.includes("alias table")) && (
            <p className="mt-2">
              After saving, match unknown school names to the right school on the{" "}
              <Link href="/schools" className="font-medium underline">
                Schools page
              </Link>
              .
            </p>
          )}
        </div>
      )}

      {result.leftOut.length > 0 && (
        <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <p className="font-medium">
            {result.leftOut.length} row{result.leftOut.length === 1 ? " was" : "s were"} left out
          </p>
          <p className="mt-1 text-neutral-600 dark:text-neutral-400">
            These rows had no usable student on them. If one should be there, fix it in the roster and upload that file again.
          </p>
          <table className="mt-2 w-full text-left">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800">
                <th className="py-1 pr-4 font-medium">File / tab</th>
                <th className="py-1 pr-4 font-medium">Row</th>
                <th className="py-1 font-medium">Why</th>
              </tr>
            </thead>
            <tbody>
              {result.leftOut.map((r, i) => (
                <tr key={i} className="border-b border-neutral-100 align-top dark:border-neutral-900">
                  <td className="py-1 pr-4">{r.file}</td>
                  <td className="py-1 pr-4 tabular-nums">{r.row}</td>
                  <td className="py-1">{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {result.skipped.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {result.skipped.length} row{result.skipped.length === 1 ? "" : "s"} couldn&apos;t be stored and were left out:
          <ul className="mt-1 list-disc pl-5">
            {result.skipped.map((i, n) => (
              <li key={n}>
                {i.row ? `Row ${i.row}` : ""} {i.column ? `(${i.column})` : ""} {i.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <summary className="cursor-pointer font-medium">File by file</summary>
        <pre className="mt-2 overflow-x-auto text-xs whitespace-pre">{result.ingestLog}</pre>
      </details>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <dt className="text-neutral-600 dark:text-neutral-400">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
