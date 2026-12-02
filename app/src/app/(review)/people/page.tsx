import { requireReviewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PersonButtons } from "./person-buttons";

type Request = { email: string; display_name: string | null; requested_at: string };
type Reviewer = { email: string; display_name: string | null; added_at: string; approved_by: string | null };

export default async function PeoplePage() {
  const me = await requireReviewer();
  const supabase = await createClient();

  const [requests, reviewers] = await Promise.all([
    supabase.rpc("list_access_requests"),
    supabase.from("reviewers").select("email, display_name, added_at, approved_by").order("added_at"),
  ]);
  const needsMigration = Boolean(requests.error) || Boolean(reviewers.error);
  const pending = (requests.data ?? []) as Request[];
  const current = (reviewers.data ?? []) as Reviewer[];
  const date = (s: string) => new Date(s).toLocaleDateString("en-US", { timeZone: "America/New_York" });

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold">People</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Anyone can create an account on the sign-in page. They can&apos;t see any data until a reviewer approves them
          here. Only approve people you know should see student records.
        </p>
      </div>

      {needsMigration && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          The database needs updating before requests can be shown: run{" "}
          <code>supabase/migrations/0005_access_requests.sql</code> in the Supabase SQL Editor.
        </p>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">Waiting for approval ({pending.length})</h2>
        {pending.length === 0 ? (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">No one is waiting.</p>
        ) : (
          <Table>
            {pending.map((r) => (
              <tr key={r.email} className="border-b border-neutral-100 last:border-0 dark:border-neutral-900">
                <td className="px-3 py-2 font-medium">{r.display_name ?? "—"}</td>
                <td className="px-3 py-2">{r.email}</td>
                <td className="px-3 py-2 text-neutral-500">Asked {date(r.requested_at)}</td>
                <td className="px-3 py-2 text-right">
                  <PersonButtons email={r.email} name={r.display_name} kind="request" />
                </td>
              </tr>
            ))}
          </Table>
        )}
        <p className="text-xs text-neutral-500">
          Anyone can type any email when signing up, so only approve people you were expecting. If unsure, check with
          them first.
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">Reviewers ({current.length})</h2>
        <Table>
          {current.map((r) => (
            <tr key={r.email} className="border-b border-neutral-100 last:border-0 dark:border-neutral-900">
              <td className="px-3 py-2 font-medium">{r.display_name ?? "—"}</td>
              <td className="px-3 py-2">{r.email}</td>
              <td className="px-3 py-2 text-neutral-500">
                Since {date(r.added_at)}
                {r.approved_by ? `, approved by ${r.approved_by}` : ""}
              </td>
              <td className="px-3 py-2 text-right">
                {r.email === me.email ? (
                  <span className="text-neutral-500">You</span>
                ) : (
                  <PersonButtons email={r.email} name={r.display_name} kind="reviewer" />
                )}
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  );
}

function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 text-sm dark:border-neutral-800">
      <table className="w-full text-left">
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
