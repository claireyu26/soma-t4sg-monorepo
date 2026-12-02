import { requireReviewer } from "@/lib/auth";
import { fetchAll } from "@/lib/db";
import type { PastDecision } from "@/lib/decisions";
import { createClient } from "@/lib/supabase/server";
import { FilesInApp, type FileSummary } from "./files-in-app";
import { RosterForm } from "./roster-form";
import { UploadForm } from "./upload-form";

export default async function UploadPage() {
  await requireReviewer();
  const supabase = await createClient();

  const [latest, decided, sources] = await Promise.all([
    supabase
      .from("uploads")
      .select("id, uploaded_by, uploaded_at, participants_file, candidates_file, participant_count, candidate_count")
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    fetchAll<PastDecision>((from, to) =>
      supabase
        .from("decisions")
        .select("record_a, record_b, fingerprint_a, fingerprint_b")
        .order("id")
        .range(from, to),
    ),
    fetchAll<{ source_file: string }>((from, to) =>
      supabase.from("participants").select("source_file").order("record_id").range(from, to),
    ),
  ]);
  if (latest.error) throw new Error(`Could not read uploads: ${latest.error.message}`);

  // Unique (pair, fingerprints) combinations, so the form can warn when a new upload no
  // longer contains those records, or gives their IDs to different students.
  const seen = new Set<string>();
  const pastDecisions = decided.filter((d) => {
    const k = [d.record_a, d.record_b, d.fingerprint_a ?? "", d.fingerprint_b ?? ""].join("\u0000");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const current = latest.data;

  // Records per uploaded file ("Roster.xlsx#Sheet1" and "#Sheet2" both count for Roster.xlsx).
  const byFile = new Map<string, { rows: number; tabs: Set<string> }>();
  for (const { source_file } of sources) {
    const name = source_file.split("#")[0];
    const f = byFile.get(name) ?? { rows: 0, tabs: new Set<string>() };
    f.rows++;
    f.tabs.add(source_file);
    byFile.set(name, f);
  }
  const files: FileSummary[] = [...byFile.entries()]
    .map(([name, f]) => ({ name, rows: f.rows, tabs: f.tabs.size }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Upload</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Upload the raw roster files exactly as schools sent them. The app cleans them, adds them to the records
          already here, and finds possible duplicates across everything. Uploading a file with the same name again
          replaces its earlier rows. Past review decisions are always kept.
        </p>
      </div>

      <section className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
        <h2 className="font-medium">Current data</h2>
        {current ? (
          <p className="mt-1 text-neutral-600 dark:text-neutral-400">
            {current.participant_count} records and {current.candidate_count} possible duplicate pairs. Last upload by{" "}
            {current.uploaded_by} on {new Date(current.uploaded_at).toLocaleString("en-US")}: {current.participants_file}
          </p>
        ) : (
          <p className="mt-1 text-neutral-600 dark:text-neutral-400">Nothing uploaded yet.</p>
        )}
        <div className="mt-3">
          <FilesInApp files={files} basedOnUploadId={current ? Number(current.id) : null} />
        </div>
      </section>

      <RosterForm hasData={Boolean(current && current.participant_count > 0)} />

      <details className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
        <summary className="cursor-pointer font-medium">Advanced: upload files that are already cleaned</summary>
        <p className="mt-2 mb-4 text-neutral-600 dark:text-neutral-400">
          For the team: replace everything with a <code>participants_clean.csv</code> and{" "}
          <code>match_candidates.csv</code> made by running the pipeline yourself.
        </p>
        <UploadForm pastDecisions={pastDecisions} />
      </details>
    </div>
  );
}
