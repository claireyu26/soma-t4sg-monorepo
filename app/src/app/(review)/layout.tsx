import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/actions/auth";
import { requireReviewer } from "@/lib/auth";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/upload", label: "Upload" },
  { href: "/records", label: "Records" },
  { href: "/schools", label: "Schools" },
  { href: "/queue", label: "Review queue" },
  { href: "/log", label: "Decision log" },
  { href: "/merge", label: "Merge conflicts" },
  { href: "/export", label: "Export" },
  { href: "/people", label: "People" },
];

export default async function ReviewLayout({ children }: { children: ReactNode }) {
  const reviewer = await requireReviewer();

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-neutral-200 dark:border-neutral-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <span className="font-semibold">SOMA School Data Reviewer</span>
          <nav className="flex flex-wrap gap-4 text-sm">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:underline">
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="text-neutral-600 dark:text-neutral-400">{reviewer.email}</span>
            <form action={signOut}>
              <button className="rounded-md border border-neutral-300 px-3 py-1 dark:border-neutral-700">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
    </div>
  );
}
