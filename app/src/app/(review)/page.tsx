import Link from "next/link";
import { requireReviewer } from "@/lib/auth";
import { loadReviewData } from "@/lib/data";
import { stateOf } from "@/lib/decisions";
import { currentStage, type Stage } from "@/lib/stage";
import { createClient } from "@/lib/supabase/server";

const STEPS: { stage: Stage; label: string }[] = [
  { stage: "upload", label: "Upload" },
  { stage: "review", label: "Review" },
  { stage: "export", label: "Export" },
];

export default async function OverviewPage() {
  await requireReviewer();
  const supabase = await createClient();
  const data = await loadReviewData(supabase);

  const participants = data.records.size;
  const candidates = data.candidates.length;
  const pendingPairs = data.candidates.filter(
    (c) => stateOf(data.active, c.record_a, c.record_b) === "pending",
  ).length;
  const decidedPairs = candidates - pendingPairs;
  const stage = currentStage({ participants, candidates, decidedPairs });

  const stats = [
    { label: "Participant records", value: participants },
    { label: "Candidate pairs", value: candidates },
    { label: "Pairs decided", value: decidedPairs },
    { label: "Pairs pending", value: pendingPairs },
  ];

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-2xl font-semibold">Overview</h1>

      <section
        aria-labelledby="next-step"
        className="flex flex-col gap-4 rounded-lg border border-neutral-200 p-5 dark:border-neutral-800"
      >
        <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Progress">
          {STEPS.map((step, i) => {
            const index = STEPS.findIndex((s) => s.stage === stage);
            const state = i < index ? "done" : i === index ? "current" : "upcoming";
            return (
              <li key={step.stage} className="flex items-center gap-2">
                <span
                  aria-current={state === "current" ? "step" : undefined}
                  className={
                    state === "current"
                      ? "rounded-full bg-neutral-900 px-3 py-1 font-medium text-white dark:bg-white dark:text-neutral-900"
                      : state === "done"
                        ? "rounded-full border border-neutral-300 px-3 py-1 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"
                        : "rounded-full px-3 py-1 text-neutral-400 dark:text-neutral-600"
                  }
                >
                  {state === "done" ? "✓ " : `${i + 1}. `}
                  {step.label}
                </span>
                {i < STEPS.length - 1 && <span className="text-neutral-400" aria-hidden="true">→</span>}
              </li>
            );
          })}
        </ol>

        <NextStep stage={stage} candidates={candidates} pendingPairs={pendingPairs} />
      </section>

      <dl className="grid gap-4 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            <dt className="text-sm text-neutral-600 dark:text-neutral-400">{s.label}</dt>
            <dd className="mt-1 text-3xl font-semibold tabular-nums">{s.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const primaryLink =
  "inline-flex w-fit rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white dark:bg-white dark:text-neutral-900";

function NextStep({ stage, candidates, pendingPairs }: { stage: Stage; candidates: number; pendingPairs: number }) {
  if (stage === "upload") {
    return (
      <div className="flex flex-col gap-3">
        <h2 id="next-step" className="text-lg font-semibold">Next step: upload the files</h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          There&apos;s no data yet. Upload <code>participants_clean.csv</code> and <code>match_candidates.csv</code> from
          the cleaning and dedup steps.
        </p>
        <Link href="/upload" className={primaryLink}>Go to Upload</Link>
      </div>
    );
  }

  if (stage === "review") {
    return (
      <div className="flex flex-col gap-3">
        <h2 id="next-step" className="text-lg font-semibold">Next step: review the pairs</h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {candidates} possible duplicate pair{candidates === 1 ? " is" : "s are"} waiting. Decide whether each one is
          the same person or different people.
        </p>
        <Link href="/queue" className={primaryLink}>Go to the review queue</Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <h2 id="next-step" className="text-lg font-semibold">Next step: export for Tableau</h2>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {candidates === 0
          ? "The upload has no duplicate pairs to review, so every record gets its own person_id."
          : pendingPairs === 0
            ? "Every pair has been reviewed. Download the export with one person_id per student."
            : "Download the export with one person_id per student. It reflects the decisions made so far."}
      </p>
      {pendingPairs > 0 && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          {pendingPairs} pair{pendingPairs === 1 ? " is" : "s are"} still pending.{" "}
          <Link href="/queue?score=1-10" className="underline">Keep reviewing</Link>
        </p>
      )}
      <Link href="/export" className={primaryLink}>Go to Export</Link>
    </div>
  );
}
