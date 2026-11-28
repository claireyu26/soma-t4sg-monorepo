import Link from "next/link";
import { requireReviewer } from "@/lib/auth";
import { loadReviewData } from "@/lib/data";
import { stateOf } from "@/lib/decisions";
import { buildQueue, parseFilter, pendingHighPairs } from "@/lib/queue";
import { createClient } from "@/lib/supabase/server";
import { QueueFilters } from "./queue-filters";
import { ReviewQueue } from "./review-queue";

// Pairs sent to the browser at once. The rest load as these get decided.
const MAX_PAIRS_SENT = 500;

export default async function QueuePage(props: PageProps<"/queue">) {
  await requireReviewer();
  const filter = parseFilter(await props.searchParams);
  const supabase = await createClient();
  const data = await loadReviewData(supabase);

  if (data.candidates.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Review queue</h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          No candidate pairs yet. <Link href="/upload" className="underline">Upload the files</Link> first.
        </p>
      </div>
    );
  }

  const pairs = buildQueue(data.candidates, data.records, data.active, filter);
  const highPending = pendingHighPairs(data.candidates, data.records, data.active, filter.school).length;
  const pendingTotal = data.candidates.filter(
    (c) => stateOf(data.active, c.record_a, c.record_b) === "pending",
  ).length;
  const decidedTotal = data.candidates.length - pendingTotal;

  const schoolNames = new Set<string>();
  let hasBlankSchool = false;
  for (const r of data.records.values()) {
    if (r.school_name) schoolNames.add(r.school_name);
    else hasBlankSchool = true;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Review queue</h1>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            {pairs.length} pending in this view · {pendingTotal} pending in total · {decidedTotal} of{" "}
            {data.candidates.length} pairs decided
          </p>
        </div>
        <QueueFilters
          filter={filter}
          schools={[...schoolNames].sort((x, y) => x.localeCompare(y))}
          hasBlankSchool={hasBlankSchool}
        />
      </div>

      <ReviewQueue
        // Remount when the filter changes so skipped pairs reset.
        key={`${filter.score}|${filter.school}`}
        pairs={pairs.slice(0, MAX_PAIRS_SENT)}
        totalInView={pairs.length}
        highPending={highPending}
        school={filter.school}
      />
    </div>
  );
}
