"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { MAX_UPLOAD_BYTES } from "@/lib/contract";
import { compareDecisionsToData, fingerprint, type PastDecision } from "@/lib/decisions";
import { checkDataset, type DatasetCheck, type Issue } from "@/lib/validate";
import { reportClientError, runAction } from "@/lib/client-errors";
import { uploadDataset, type UploadResult } from "./actions";

const MAX_ISSUES_SHOWN = 50;

type Files = { participants?: File; candidates?: File };

export function UploadForm({ pastDecisions }: { pastDecisions: PastDecision[] }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [files, setFiles] = useState<Files>({});
  const [check, setCheck] = useState<DatasetCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [saving, startSaving] = useTransition();

  // How past decisions relate to the new file: records missing, or IDs now used for
  // different students (those decisions will be ignored).
  const decisionImpact = useMemo(() => {
    if (!check) return { orphaned: 0, changed: 0 };
    const current = new Map(check.participants.map((p) => [p.record_id, fingerprint(p.name_key, p.dob)]));
    return compareDecisionsToData(pastDecisions, current);
  }, [check, pastDecisions]);

  function pick(kind: keyof Files, file: File | undefined) {
    setFiles((f) => ({ ...f, [kind]: file }));
    setCheck(null);
    setResult(null);
  }

  async function runCheck() {
    if (!files.participants || !files.candidates) return;
    setResult(null);
    if (files.participants.size + files.candidates.size > MAX_UPLOAD_BYTES) {
      setResult({ ok: false, message: "The files are too large (9 MB total maximum)." });
      return;
    }
    setChecking(true);
    try {
      const [p, c] = await Promise.all([files.participants.text(), files.candidates.text()]);
      setCheck(checkDataset(p, c));
    } catch (e) {
      const ref = reportClientError("upload.advanced.check", e);
      setResult({
        ok: false,
        message: `Couldn't read the files. If you changed or moved them after choosing them, choose them again. (Reference: ${ref})`,
      });
    } finally {
      setChecking(false);
    }
  }

  function upload() {
    if (!files.participants || !files.candidates || !check?.ok) return;
    const ok = window.confirm(
      `Replace the current data with ${check.summary.participantCount} records and ${check.summary.candidateCount} pairs? Past decisions are kept.`,
    );
    if (!ok) return;

    const fd = new FormData();
    fd.set("participants", files.participants);
    fd.set("candidates", files.candidates);
    startSaving(async () => {
      const res = await runAction("upload.advanced.save", () => uploadDataset(fd));
      setResult(res);
      if (res.ok) {
        setCheck(null);
        setFiles({});
        formRef.current?.reset();
      }
    });
  }

  const bothChosen = Boolean(files.participants && files.candidates);

  return (
    <div className="flex flex-col gap-6">
      <form ref={formRef} onSubmit={(e) => e.preventDefault()} className="grid gap-4 sm:grid-cols-2">
        <FilePicker
          label="Participants"
          hint="participants_clean.csv"
          onPick={(f) => pick("participants", f)}
        />
        <FilePicker
          label="Match candidates"
          hint="match_candidates.csv"
          onPick={(f) => pick("candidates", f)}
        />
      </form>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={runCheck}
          disabled={!bothChosen || checking || saving}
          className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium disabled:opacity-50 dark:border-neutral-700"
        >
          {checking ? "Checking…" : "Check files"}
        </button>
        {check?.ok && (
          <button
            type="button"
            onClick={upload}
            disabled={saving}
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 dark:bg-white dark:text-neutral-900"
          >
            {saving ? "Uploading…" : "Replace current data"}
          </button>
        )}
      </div>

      {result && <ResultBanner result={result} />}
      {check && <CheckReport check={check} impact={decisionImpact} />}
    </div>
  );
}

function FilePicker({
  label,
  hint,
  onPick,
}: {
  label: string;
  hint: string;
  onPick: (f: File | undefined) => void;
}) {
  return (
    <label className="flex flex-col gap-2 rounded-lg border border-dashed border-neutral-300 p-4 text-sm dark:border-neutral-700">
      <span className="font-medium">{label}</span>
      <span className="text-neutral-600 dark:text-neutral-400">{hint}</span>
      <input
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => onPick(e.target.files?.[0])}
        className="text-sm file:mr-3 file:rounded-md file:border file:border-neutral-300 file:bg-transparent file:px-3 file:py-1 dark:file:border-neutral-700"
      />
    </label>
  );
}

function ResultBanner({ result }: { result: UploadResult }) {
  if (result.ok) {
    return (
      <div role="status" className="rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100">
        Uploaded {result.participantCount} records and {result.candidateCount} pairs.{" "}
        <Link href="/queue" className="font-medium underline">
          Go to the review queue
        </Link>
      </div>
    );
  }
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
      <p>{result.message}</p>
      {result.issues && <IssueTable issues={result.issues} />}
    </div>
  );
}

function CheckReport({
  check,
  impact,
}: {
  check: DatasetCheck;
  impact: { orphaned: number; changed: number };
}) {
  const errors = check.issues.filter((i) => i.level === "error");
  const warnings = check.issues.filter((i) => i.level === "warning");
  const s = check.summary;
  const ignored = (["participants", "match_candidates"] as const).filter(
    (k) => check.ignoredColumns[k].length > 0,
  );

  return (
    <section className="flex flex-col gap-4">
      {errors.length > 0 ? (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          <p className="font-medium">
            {errors.length} problem{errors.length === 1 ? "" : "s"} must be fixed before uploading
            {errors.length > MAX_ISSUES_SHOWN ? ` (showing the first ${MAX_ISSUES_SHOWN})` : ""}.
          </p>
          <IssueTable issues={errors.slice(0, MAX_ISSUES_SHOWN)} />
        </div>
      ) : (
        <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100">
          Both files match the contract and are ready to upload.
        </p>
      )}

      {impact.changed > 0 && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          <p className="font-medium">
            {impact.changed} pair{impact.changed === 1 ? "" : "s"} with past decisions now belong to different students.
          </p>
          <p>
            This file reuses record IDs from an earlier upload for students with a different name or date of
            birth. Those decisions will be kept in the log but won&apos;t be applied, so the pairs will need reviewing
            again. If this is unexpected, check with the team that runs the cleaning step: record IDs should never be
            reused for a different student.
          </p>
        </div>
      )}

      {(warnings.length > 0 || ignored.length > 0 || impact.orphaned > 0) && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {impact.orphaned > 0 && (
            <p>
              {impact.orphaned} pair{impact.orphaned === 1 ? "" : "s"} with past decisions refer to
              records that aren&apos;t in this file. Those decisions are kept but won&apos;t apply to this data.
              Check that record IDs haven&apos;t changed since the last upload.
            </p>
          )}
          {ignored.map((k) => (
            <p key={k}>
              Ignored columns in {k === "participants" ? "participants" : "match candidates"} (not in the
              contract): {check.ignoredColumns[k].join(", ")}
            </p>
          ))}
          {warnings.length > 0 && <IssueTable issues={warnings.slice(0, MAX_ISSUES_SHOWN)} />}
        </div>
      )}

      {errors.length === 0 && (
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <Stat label="Records" value={s.participantCount} />
          <Stat label="Pairs" value={s.candidateCount} />
          <Stat label="Pairs scored 9-10 / 5-8 / 1-4" value={`${s.scoreBands.high} / ${s.scoreBands.review} / ${s.scoreBands.low}`} />
          <Stat label="Schools" value={`${s.schoolCount} (+${s.rowsWithoutSchool} rows blank)`} />
          <Stat label="Estimated DOBs" value={s.estimatedDobCount} />
          {Object.entries(s.flagCounts)
            .sort((a, b) => b[1] - a[1])
            .map(([flag, n]) => (
              <Stat key={flag} label={flag} value={n} mono />
            ))}
        </dl>
      )}
    </section>
  );
}

function Stat({ label, value, mono }: { label: string; value: number | string; mono?: boolean }) {
  return (
    <div className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <dt className={`text-neutral-600 dark:text-neutral-400 ${mono ? "font-mono text-xs" : ""}`}>{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function IssueTable({ issues }: { issues: Issue[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-current/20">
            <th className="py-1 pr-4 font-medium">File</th>
            <th className="py-1 pr-4 font-medium">Row</th>
            <th className="py-1 pr-4 font-medium">Column</th>
            <th className="py-1 font-medium">Problem</th>
          </tr>
        </thead>
        <tbody>
          {issues.map((i, n) => (
            <tr key={n} className="border-b border-current/10 align-top">
              <td className="py-1 pr-4 whitespace-nowrap">{i.file === "participants" ? "participants" : "candidates"}</td>
              <td className="py-1 pr-4 tabular-nums">{i.row ?? "—"}</td>
              <td className="py-1 pr-4 font-mono text-xs">{i.column ?? "—"}</td>
              <td className="py-1">{i.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
