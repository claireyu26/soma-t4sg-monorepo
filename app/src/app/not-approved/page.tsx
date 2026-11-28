import { signOut } from "@/app/actions/auth";

export default function NotApprovedPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">Access not approved</h1>
        <p className="mt-2 mb-6 text-sm text-neutral-600 dark:text-neutral-400">
          You&apos;re signed in, but your account isn&apos;t on the reviewer list yet. Ask the
          project team to add you.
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
