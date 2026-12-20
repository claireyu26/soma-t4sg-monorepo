"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { fieldValue, MERGE_FIELDS } from "@/lib/merge";
import type { QueuePair, QueueRecord } from "@/lib/queue";
import type { ParticipantRow } from "@/lib/validate";
import { bulkConfirmHigh, recordDecision, undoDecision } from "./actions";

type Notice = { kind: "info" | "error"; text: string };
type LastDecision = { pair: QueuePair; decision: "same" | "different" };

export function ReviewQueue({
  pairs,
  totalInView,
  highPending,
  school,
}: {
  pairs: QueuePair[];
  totalInView: number;
  highPending: number;
  school: string;
}) {
  // Skipped pairs move to the back of the line for this visit only; skips aren't logged.
  const [skipped, setSkipped] = useState<string[]>([]);
  // A pair to show first (picked from "Up next", or just undone).
  const [focus, setFocus] = useState<string | null>(null);
  const [last, setLast] = useState<LastDecision | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, startTransition] = useTransition();

  const ordered = useMemo(() => {
    const byId = new Map(pairs.map((p) => [p.id, p]));
    const skip = new Set(skipped);
    const head = focus && byId.has(focus) ? [byId.get(focus)!] : [];
    const middle = pairs.filter((p) => p.id !== focus && !skip.has(p.id));
    const tail = skipped.filter((id) => id !== focus && byId.has(id)).map((id) => byId.get(id)!);
    return [...head, ...middle, ...tail];
  }, [pairs, skipped, focus]);

  const current = ordered[0];
  const upNext = ordered.slice(1, 11);
  // Pending pairs in this view after the current one, including any not sent to the browser yet.
  const remainingAfterCurrent = Math.max(0, totalInView - 1);

  function decide(decision: "same" | "different") {
    if (!current || busy) return;
    const pair = current;
    setNotice(null);
    startTransition(async () => {
      const res = await recordDecision(pair.record_a, pair.record_b, decision);
      if (res.ok) {
        setLast({ pair, decision });
        setFocus(null);
        setSkipped((s) => s.filter((id) => id !== pair.id));
      } else {
        setNotice({ kind: "error", text: res.message });
      }
    });
  }

  function skip() {
    if (!current || busy) return;
    const id = current.id;
    setFocus(null);
    setSkipped((s) => [...s.filter((x) => x !== id), id]);
  }

  function undo() {
    if (!last || busy) return;
    const { pair } = last;
    setNotice(null);
    startTransition(async () => {
      const res = await undoDecision(pair.record_a, pair.record_b);
      if (res.ok) {
        setLast(null);
        setFocus(pair.id); // bring it straight back
      } else {
        setNotice({ kind: "error", text: res.message });
      }
    });
  }

  function bulkConfirm() {
    if (busy) return;
    const ok = window.confirm(
      `Mark all ${highPending} pending pairs scored 9-10${school ? " in this school filter" : ""} as the same person?\n\n` +
        "Each one is logged separately and can be undone from the decision log.",
    );
    if (!ok) return;
    setNotice(null);
    startTransition(async () => {
      const res = await bulkConfirmHigh(school, highPending);
      setLast(null);
      setNotice(
        res.ok
          ? { kind: "info", text: `Marked ${res.count} pairs as the same person.` }
          : { kind: "error", text: res.message },
      );
    });
  }

  // Keyboard shortcuts: S = same, D = different, N = skip, U = undo.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      const k = e.key.toLowerCase();
      if (k === "s") decide("same");
      else if (k === "d") decide("different");
      else if (k === "n") skip();
      else if (k === "u") undo();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex flex-col gap-6">
      {highPending > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
          <p>
            <strong>{highPending}</strong> pending pair{highPending === 1 ? "" : "s"} scored 9-10
            {school ? " in this school filter" : ""}.
          </p>
          <button
            type="button"
            onClick={bulkConfirm}
            disabled={busy}
            className="rounded-md border border-neutral-300 px-3 py-1.5 font-medium disabled:opacity-50 dark:border-neutral-700"
          >
            Confirm all as same person
          </button>
        </div>
      )}

      {last && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-neutral-100 px-4 py-2 text-sm dark:bg-neutral-900">
          <span>
            Marked <strong>{fullName(last.pair.a)}</strong> and <strong>{fullName(last.pair.b)}</strong> as{" "}
            {last.decision === "same" ? "the same person" : "different people"}.
          </span>
          <button type="button" onClick={undo} disabled={busy} className="font-medium underline disabled:opacity-50">
            Undo (U)
          </button>
        </div>
      )}

      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={
            notice.kind === "error"
              ? "rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
              : "rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100"
          }
        >
          {notice.text}
        </p>
      )}

      {current ? (
        <PairCard
          pair={current}
          wasSkipped={skipped.includes(current.id) && current.id !== focus}
          busy={busy}
          onSame={() => decide("same")}
          onDifferent={() => decide("different")}
          onSkip={skip}
        />
      ) : (
        <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          Nothing left to review in this view. Try a different score range or school.
        </p>
      )}

      {upNext.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
            Up next: showing {upNext.length} of {remainingAfterCurrent} remaining
            {totalInView > pairs.length && ` (the first ${pairs.length} load now, the rest as these are decided)`}
          </h2>
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 text-sm dark:divide-neutral-800 dark:border-neutral-800">
            {upNext.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => setFocus(p.id)}
                  className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <ScoreBadge score={p.score} />
                  <span>
                    {fullName(p.a)} ↔ {fullName(p.b)}
                  </span>
                  <span className="text-neutral-500">
                    {[p.a.school_name, p.b.school_name].filter(Boolean).join(" / ") || "no school"}
                  </span>
                  {skipped.includes(p.id) && <span className="text-xs text-neutral-500">skipped</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function fullName(r: QueueRecord) {
  return `${r.first_name} ${r.last_name}`;
}

function bandLabel(score: number) {
  if (score >= 9) return "Likely same";
  if (score >= 5) return "Possible";
  return "Unlikely";
}

function ScoreBadge({ score }: { score: number }) {
  const tone =
    score >= 9
      ? "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200"
      : score >= 5
        ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        : "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300";
  return (
    <span className={`inline-flex min-w-16 justify-center rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums ${tone}`}>
      Score {score}
    </span>
  );
}

type Field = { label: string; get: (r: QueueRecord) => string; compare: boolean };

const FIELDS: Field[] = [
  { label: "Name", get: fullName, compare: true },
  { label: "Name as written", get: (r) => r.full_name_raw, compare: false },
  {
    label: "Date of birth",
    get: (r) => (r.dob ? `${r.dob}${r.dob_is_estimated ? " (estimated from grade)" : ""}` : ""),
    compare: true,
  },
  { label: "DOB as written", get: (r) => r.dob_raw ?? "", compare: false },
  { label: "Grade", get: (r) => r.grade ?? "", compare: false },
  { label: "Gender", get: (r) => r.gender, compare: true },
  { label: "Role", get: (r) => r.role, compare: true },
  { label: "School", get: (r) => r.school_name ?? "", compare: true },
  { label: "School as written", get: (r) => r.school_raw ?? "", compare: false },
  { label: "County", get: (r) => r.county ?? "", compare: true },
  { label: "Student ID", get: (r) => r.student_id ?? "", compare: true },
  {
    label: "Event",
    get: (r) => [...new Set([r.event, r.event_name, r.sport_name].filter(Boolean))].concat(r.school_year ? [r.school_year] : []).join(", "),
    compare: false,
  },
  { label: "Source", get: (r) => `${r.source_file}, row ${r.source_row}`, compare: false },
  { label: "Cleaning flags", get: (r) => (r.cleaning_flags ?? "").split(";").filter(Boolean).join(", "), compare: false },
];

function PairCard({
  pair,
  wasSkipped,
  busy,
  onSame,
  onDifferent,
  onSkip,
}: {
  pair: QueuePair;
  wasSkipped: boolean;
  busy: boolean;
  onSame: () => void;
  onDifferent: () => void;
  onSkip: () => void;
}) {
  return (
    <section aria-label="Current pair" className="flex flex-col gap-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-3">
        <ScoreBadge score={pair.score} />
        <span className="text-sm font-medium">{bandLabel(pair.score)}</span>
        {wasSkipped && <span className="text-xs text-neutral-500">(skipped earlier)</span>}
      </div>
      <p className="text-sm">
        <span className="font-medium">Why: </span>
        {pair.reasons}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-neutral-800">
              <th className="w-40 py-2 pr-4 font-medium text-neutral-600 dark:text-neutral-400">Field</th>
              <th className="py-2 pr-4 font-medium">
                Record A <span className="font-mono text-xs font-normal text-neutral-500">{pair.record_a}</span>
              </th>
              <th className="py-2 font-medium">
                Record B <span className="font-mono text-xs font-normal text-neutral-500">{pair.record_b}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {FIELDS.map((f) => {
              const a = f.get(pair.a);
              const b = f.get(pair.b);
              const differs = f.compare && a !== "" && b !== "" && a.toLowerCase() !== b.toLowerCase();
              const cell = differs ? "bg-amber-50 dark:bg-amber-950/60" : "";
              return (
                <tr key={f.label} className="border-b border-neutral-100 align-top dark:border-neutral-900">
                  <th scope="row" className="py-1.5 pr-4 font-normal text-neutral-600 dark:text-neutral-400">
                    {f.label}
                  </th>
                  <td className={`py-1.5 pr-4 ${cell}`}>{a || <Blank />}</td>
                  <td className={`py-1.5 ${cell}`}>{b || <Blank />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-neutral-500">Highlighted rows differ between the two records.</p>
      {(() => {
        // Person-level fields that disagree: if these are the same person, a value has to be chosen.
        const differing = MERGE_FIELDS.filter((f) => {
          const a = fieldValue(pair.a as ParticipantRow, f.key);
          const b = fieldValue(pair.b as ParticipantRow, f.key);
          return a !== "" && b !== "" && a.toLowerCase() !== b.toLowerCase();
        }).map((f) => f.label);
        return differing.length > 0 ? (
          <p className="rounded-md bg-neutral-50 p-2 text-xs text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
            {differing.join(", ")} {differing.length === 1 ? "differs" : "differ"}. If these are the same person, the export
            keeps each record&apos;s own value unless you choose one on{" "}
            <Link href="/merge" className="underline">
              Merge conflicts
            </Link>
            .
          </p>
        ) : null;
      })()}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onSame}
          disabled={busy}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 dark:bg-white dark:text-neutral-900"
        >
          Same person <kbd className="ml-1 opacity-60">S</kbd>
        </button>
        <button
          type="button"
          onClick={onDifferent}
          disabled={busy}
          className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium disabled:opacity-60 dark:border-neutral-700"
        >
          Different people <kbd className="ml-1 opacity-60">D</kbd>
        </button>
        <button
          type="button"
          onClick={onSkip}
          disabled={busy}
          className="rounded-md px-4 py-2 text-sm text-neutral-600 hover:underline disabled:opacity-60 dark:text-neutral-400"
        >
          Skip <kbd className="ml-1 opacity-60">N</kbd>
        </button>
      </div>
    </section>
  );
}

function Blank() {
  return <span className="text-neutral-400">—</span>;
}
