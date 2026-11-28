import { requireReviewer } from "@/lib/auth";
import { fetchAll } from "@/lib/db";
import { createClient } from "@/lib/supabase/server";
import { UploadForm } from "./upload-form";

export default async function UploadPage() {
  await requireReviewer();
  const supabase = await createClient();

  const [latest, decided] = await Promise.all([
    supabase
      .from("uploads")
      .select("uploaded_by, uploaded_at, participants_file, candidates_file, participant_count, candidate_count")
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    fetchAll<{ record_a: string; record_b: string }>((from, to) =>
      supabase.from("decisions").select("record_a, record_b").order("id").range(from, to),
    ),
  ]);
  if (latest.error) throw new Error(`Could not read uploads: ${latest.error.message}`);

  // Unique pairs that have at least one decision, so the form can warn when a new
  // upload no longer contains records those decisions refer to.
  const decidedPairs = [...new Set(decided.map((d) => `${d.record_a}\u0000${d.record_b}`))].map(
    (k) => k.split("\u0000") as [string, string],
  );

  const current = latest.data;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Upload</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Upload <code>participants_clean.csv</code> and <code>match_candidates.csv</code> together. They
          replace the current records and pairs. Past decisions are always kept.
        </p>
      </div>

      <section className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
        <h2 className="font-medium">Current data</h2>
        {current ? (
          <p className="mt-1 text-neutral-600 dark:text-neutral-400">
            {current.participant_count} records ({current.participants_file}) and {current.candidate_count}{" "}
            pairs ({current.candidates_file}), uploaded by {current.uploaded_by} on{" "}
            {new Date(current.uploaded_at).toLocaleString("en-US")}.
          </p>
        ) : (
          <p className="mt-1 text-neutral-600 dark:text-neutral-400">Nothing uploaded yet.</p>
        )}
      </section>

      <UploadForm decidedPairs={decidedPairs} />
    </div>
  );
}
