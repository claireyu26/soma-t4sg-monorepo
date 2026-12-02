import { requireReviewer } from "@/lib/auth";
import { latestUploadId, loadAppAliases, loadParticipants, loadRepoAliases } from "@/lib/dataset";
import { officialSchools, unmappedSchools } from "@/lib/schools";
import { createClient } from "@/lib/supabase/server";
import { AddedAliases, UnmappedList } from "./school-forms";

export default async function SchoolsPage() {
  await requireReviewer();
  const supabase = await createClient();

  const [participants, added, repo, basedOn] = await Promise.all([
    loadParticipants(supabase),
    loadAppAliases(supabase).catch(() => null), // null: migration 0004 not run yet
    loadRepoAliases(),
    latestUploadId(supabase),
  ]);

  const unmapped = unmappedSchools(participants);
  const schools = officialSchools([...repo.aliases, ...(added ?? [])]);
  const blank = participants.filter((p) => !p.school_raw && !p.school_name).length;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Schools</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Rosters write schools in many ways (&quot;BHS&quot;, &quot;Brockton H.S.&quot;). Tell the app which official school each
          unknown value means. It fills in the school and county on those records now, re-checks duplicates, and
          remembers the match for every future upload.
        </p>
      </div>

      {added === null && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          The database needs updating before schools can be matched here: run{" "}
          <code>supabase/migrations/0004_save_dataset_and_school_aliases.sql</code> in the Supabase SQL Editor.
        </p>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">
          Unknown school values{" "}
          <span className="font-normal text-neutral-500">
            ({unmapped.length}, {unmapped.reduce((n, u) => n + u.rows, 0)} records)
          </span>
        </h2>
        {unmapped.length === 0 ? (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Every school in the current data is matched.
          </p>
        ) : (
          <UnmappedList unmapped={unmapped} schools={schools} basedOnUploadId={basedOn} disabled={added === null} />
        )}
        {blank > 0 && (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {blank} record{blank === 1 ? " has" : "s have"} no school written at all, so there&apos;s nothing to match. Those need
            the school added in the roster.
          </p>
        )}
      </section>

      {added && added.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="font-medium">Matched in the app ({added.length})</h2>
          <AddedAliases aliases={added} />
        </section>
      )}

      <p className="text-xs text-neutral-500">
        The team&apos;s built-in list is <code>ingest/reference/school_aliases.csv</code>. Matches made here are added on
        top of it. Ask the team to copy them into that file now and then.
      </p>
    </div>
  );
}
