"use client";

// Shown instead of a page that crashed (the nav bar stays). Says what went wrong where it
// can, gives a reference code, and reports the error to the server logs.

import Link from "next/link";
import { useEffect, useState } from "react";
import { actionErrorMessage, newClientRef, reportClientError } from "@/lib/client-errors";

export default function ReviewError({ error, retry }: { error: unknown; retry: () => void }) {
  const [ref] = useState(newClientRef);
  const digest = (error as { digest?: string } | null)?.digest;

  useEffect(() => {
    reportClientError("page error boundary", error, {}, ref);
  }, [error, ref]);

  // Errors from the server arrive with only a digest (Next hides their message in
  // production); the digest matches the server log line.
  const message = digest
    ? "The server hit an error while loading this page."
    : actionErrorMessage(error).replace(/^Something went wrong: /, "");

  return (
    <div role="alert" className="mx-auto flex max-w-xl flex-col gap-4 rounded-lg border border-red-300 bg-red-50 p-6 text-sm text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p>{message}</p>
      <p className="text-red-900/80 dark:text-red-100/80">
        Nothing you saved before this is lost. If it happens again, send the team this reference:{" "}
        <code className="font-mono" suppressHydrationWarning>{[ref, digest].filter(Boolean).join(" / ")}</code>
      </p>
      <div className="flex gap-3">
        <button type="button" onClick={() => retry()} className="rounded-md bg-red-700 px-4 py-2 font-medium text-white">
          Try again
        </button>
        <button type="button" onClick={() => location.reload()} className="rounded-md border border-red-400 px-4 py-2 font-medium">
          Reload the page
        </button>
        <Link href="/" className="rounded-md px-4 py-2 font-medium underline">
          Overview
        </Link>
      </div>
    </div>
  );
}
