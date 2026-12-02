import { signOut } from "@/app/actions/auth";
import { createClient } from "@/lib/supabase/server";

export default async function NotApprovedPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = data?.claims?.email ? String(data.claims.email) : null;

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">Waiting for approval</h1>
        <p className="mt-2 mb-6 text-sm text-neutral-600 dark:text-neutral-400">
          {email ? (
            <>
              You&apos;re signed in as <strong>{email}</strong>.{" "}
            </>
          ) : null}
          Your account has been sent to the current reviewers. Once one of them approves it, reload this page to get
          started. If it&apos;s urgent, ask the project team to approve you.
        </p>
        <form action={signOut}>
          <button className="rounded-md border border-neutral-300 px-4 py-2 text-sm dark:border-neutral-700">
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
