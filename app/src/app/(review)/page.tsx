import { requireReviewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

async function countRows(table: "participants" | "match_candidates" | "decisions") {
  const supabase = await createClient();
  const { count, error } = await supabase.from(table).select("*", { count: "exact", head: true });
  if (error) throw new Error(`Could not read ${table}: ${error.message}`);
  return count ?? 0;
}

export default async function OverviewPage() {
  await requireReviewer();
  const [participants, candidates, decisions] = await Promise.all([
    countRows("participants"),
    countRows("match_candidates"),
    countRows("decisions"),
  ]);

  const stats = [
    { label: "Participant records", value: participants },
    { label: "Candidate pairs", value: candidates },
    { label: "Logged decisions", value: decisions },
  ];

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-2xl font-semibold">Overview</h1>
      <dl className="grid gap-4 sm:grid-cols-3">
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
