import Link from "next/link";
import { requireReviewer } from "@/lib/auth";
import { loadReviewData } from "@/lib/data";
import { annotateLog, appliesTo, pairId, type AnnotatedEvent, type DecisionEvent, type LogStatus } from "@/lib/decisions";
import { DECISIONS, type Decision } from "@/lib/contract";
import { SCORE_FILTERS, type QueueRecord, type ScoreFilter } from "@/lib/queue";
import { createClient } from "@/lib/supabase/server";
import { clampPage } from "@/lib/pagination";
import { Pager } from "./pager";
import { UndoButton } from "./undo-button";

const PAGE_SIZE = 50; // rows per page

// SOMA is in Massachusetts; show times in Eastern regardless of where the server runs.
const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  dateStyle: "medium",
  timeStyle: "short",
});
const fmt = (iso?: string) => (iso ? `${timeFormat.format(new Date(iso))} ET` : "");

type Row = AnnotatedEvent & { index: number };

export default async function LogPage(props: PageProps<"/log">) {
  await requireReviewer();
  const params = await props.searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const show = one(params.show) === "active" ? "active" : "all";
  const reviewer = one(params.reviewer);
  const q = one(params.q).trim().toLowerCase();
  // "" = all scores (including decisions on pairs that aren't in the current upload).
  const scoreParam = one(params.score);
  const score = scoreParam in SCORE_FILTERS ? (scoreParam as ScoreFilter) : "";
  const decisionParam = one(params.decision);
  const decision = (DECISIONS as readonly string[]).includes(decisionParam) ? (decisionParam as Decision) : "";
  const requestedPage = Number.parseInt(one(params.page), 10);

  const supabase = await createClient();
  const data = await loadReviewData(supabase);
  // Decisions made about different students who had these record IDs before are
  // labelled "stale" and take no part in the replay.
  const applies = (e: DecisionEvent) => appliesTo(e, data.fingerprints);
  const log = annotateLog(data.events, applies);

  const scores = new Map(data.candidates.map((c) => [pairId(c.record_a, c.record_b), c.score]));
  const eventCounts = new Map<string, number>();
  for (const e of data.events) {
    if (!applies(e)) continue; // undo checks count only decisions that apply (same as the server)
    const id = pairId(e.record_a, e.record_b);
    eventCounts.set(id, (eventCounts.get(id) ?? 0) + 1);
  }
  const reviewers = [...new Set(data.events.map((e) => e.reviewed_by).filter(Boolean) as string[])].sort();

  const name = (id: string) => {
    const r = data.records.get(id);
    return r ? `${r.first_name} ${r.last_name}` : null;
  };
  // Score when the decision was made; older rows fall back to the current score.
  const scoreOf = (e: AnnotatedEvent) => e.score ?? scores.get(pairId(e.record_a, e.record_b));
  const matchesSearch = (e: AnnotatedEvent) => {
    if (!q) return true;
    // Stale rows are about other students, so don't match them by today's names.
    const names = e.status === "stale" ? [] : [name(e.record_a), name(e.record_b)];
    const hay = [e.record_a, e.record_b, ...names].join(" ").toLowerCase();
    return hay.includes(q);
  };
  const matchesScore = (e: AnnotatedEvent) => {
    if (!score) return true;
    const s = scoreOf(e);
    const { min, max } = SCORE_FILTERS[score];
    return s != null && s >= min && s <= max;
  };

  const rows: Row[] = log
    .map((e, index) => ({ ...e, index }))
    .filter((e) => (show === "active" ? e.status === "active" : true))
    .filter((e) => !reviewer || e.reviewed_by === reviewer)
    .filter((e) => !decision || e.decision === decision)
    .filter(matchesScore)
    .filter(matchesSearch)
    .reverse(); // newest first

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = clampPage(requestedPage, pageCount);
  const visible = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const firstShown = rows.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastShown = Math.min(page * PAGE_SIZE, rows.length);
  const pageHref = (p: number) => {
    const sp = new URLSearchParams();
    if (show === "active") sp.set("show", "active");
    if (reviewer) sp.set("reviewer", reviewer);
    if (decision) sp.set("decision", decision);
    if (score) sp.set("score", score);
    if (q) sp.set("q", q);
    if (p > 1) sp.set("page", String(p));
    const s = sp.toString();
    return s ? `/log?${s}` : "/log";
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Decision log</h1>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Every decision in descending order by timestamp (most recent first), including each undo and undone decision.
          </p>
        </div>
        <a
          href="/log/decisions.csv"
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium dark:border-neutral-700"
        >
          Download decisions.csv
        </a>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          Show
          <select name="show" defaultValue={show} className={inputClass}>
            <option value="all">All entries</option>
            <option value="active">Current decisions only</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Reviewer
          <select name="reviewer" defaultValue={reviewer} className={inputClass}>
            <option value="">Everyone</option>
            {reviewers.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Decision
          <select name="decision" defaultValue={decision} className={inputClass}>
            <option value="">All decisions</option>
            <option value="same">Same person</option>
            <option value="different">Different people</option>
            <option value="undo">Undo</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Score
          <select name="score" defaultValue={score} className={inputClass}>
            <option value="">All scores</option>
            {Object.entries(SCORE_FILTERS)
              .filter(([value]) => value !== "1-10") // same as "All scores" except for pairs not in the current data
              .map(([value, f]) => (
                <option key={value} value={value}>
                  {f.label}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Name or record ID
          <input name="q" defaultValue={q} placeholder="e.g. Rivera or rec_000123" className={inputClass} />
        </label>
        <button className="rounded-md border border-neutral-300 px-3 py-1.5 font-medium dark:border-neutral-700">
          Apply
        </button>
        {(show !== "all" || reviewer || decision || score || q) && (
          <Link href="/log" className="py-1.5 underline">
            Clear
          </Link>
        )}
      </form>

      {data.staleCount > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {data.staleCount} log entr{data.staleCount === 1 ? "y was" : "ies were"} made about different students who
          had the same record IDs in an earlier upload (the name or date of birth has changed). They&apos;re kept here
          but not applied to the queue or the export.
        </p>
      )}

      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Showing {firstShown}–{lastShown} of {rows.length} entr{rows.length === 1 ? "y" : "ies"}
          </p>
          <Pager page={page} pageCount={pageCount} href={pageHref} />
        </div>
      )}

      {rows.length === 0 ? (
        <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          {data.events.length === 0 ? "No decisions yet." : "No entries match these filters."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="bg-neutral-50 dark:bg-neutral-900">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Reviewer</th>
                <th className="px-3 py-2 font-medium">Decision</th>
                <th className="px-3 py-2 font-medium">Pair</th>
                <th className="px-3 py-2 font-medium">Score</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {visible.map((e) => {
                const id = pairId(e.record_a, e.record_b);
                const pairText = `${name(e.record_a) ?? e.record_a} ↔ ${name(e.record_b) ?? e.record_b}`;
                return (
                  <tr key={e.id ?? e.index} className="align-top">
                    <td className="px-3 py-2 whitespace-nowrap">{fmt(e.reviewed_at)}</td>
                    <td className="px-3 py-2">{e.reviewed_by}</td>
                    <td className="px-3 py-2">
                      <DecisionBadge decision={e.decision} />
                    </td>
                    <td className="px-3 py-2">
                      <PairCell
                        a={data.records.get(e.record_a)}
                        b={data.records.get(e.record_b)}
                        ids={[e.record_a, e.record_b]}
                        stale={e.status === "stale"}
                      />
                    </td>
                    <td className="px-3 py-2 tabular-nums">{scoreOf(e) ?? "—"}</td>
                    <td className="px-3 py-2">
                      <StatusText event={e} undone={e.undoes !== undefined ? log[e.undoes] : undefined} />
                    </td>
                    <td className="px-3 py-2">
                      {e.status === "active" && (
                        <UndoButton
                          recordA={e.record_a}
                          recordB={e.record_b}
                          eventCount={eventCounts.get(id) ?? 0}
                          description={`${pairText}: marked "${e.decision}" by ${e.reviewed_by} on ${fmt(e.reviewed_at)}`}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Pager page={page} pageCount={pageCount} href={pageHref} />
    </div>
  );
}

const inputClass =
  "rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900";

function DecisionBadge({ decision }: { decision: AnnotatedEvent["decision"] }) {
  const styles = {
    same: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
    different: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
    undo: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  } as const;
  const label = { same: "Same person", different: "Different people", undo: "Undo" } as const;
  return <span className={`rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${styles[decision]}`}>{label[decision]}</span>;
}

function PairCell({
  a,
  b,
  ids,
  stale,
}: {
  a?: QueueRecord;
  b?: QueueRecord;
  ids: [string, string];
  stale: boolean;
}) {
  // A stale decision was about whoever had these IDs before, so today's names would be wrong.
  if (stale) {
    return (
      <div className="font-mono text-xs text-neutral-500">
        {ids[0]} · {ids[1]}
      </div>
    );
  }
  const label = (r: QueueRecord | undefined, id: string) =>
    r ? `${r.first_name} ${r.last_name}` : <span className="text-neutral-500">{id} (not in current data)</span>;
  return (
    <div>
      <div>
        {label(a, ids[0])} ↔ {label(b, ids[1])}
      </div>
      <div className="font-mono text-xs text-neutral-500">
        {ids[0]} · {ids[1]}
      </div>
    </div>
  );
}

const STATUS_TEXT: Record<LogStatus, string> = {
  active: "Current",
  replaced: "Replaced by a later decision",
  undone: "Undone",
  undo: "",
  "noop-undo": "Nothing to undo",
  stale: "Made on different data, not applied",
};

function StatusText({ event, undone }: { event: AnnotatedEvent; undone?: AnnotatedEvent }) {
  if (event.status === "undo" && undone) {
    return (
      <span className="text-neutral-600 dark:text-neutral-400">
        Reversed &ldquo;{undone.decision}&rdquo; from {fmt(undone.reviewed_at)}
      </span>
    );
  }
  const tone = event.status === "active" ? "font-medium" : "text-neutral-600 dark:text-neutral-400";
  if (event.status === "stale") {
    return (
      <span
        className={tone}
        title="These record IDs now belong to different students (name or date of birth changed), so this decision is ignored."
      >
        {STATUS_TEXT.stale}
      </span>
    );
  }
  return <span className={tone}>{STATUS_TEXT[event.status]}</span>;
}
