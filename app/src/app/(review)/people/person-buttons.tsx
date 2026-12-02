"use client";

import { useState, useTransition } from "react";
import { approveAccess, declineAccess, removeReviewer, type PeopleResult } from "./actions";

export function PersonButtons({ email, name, kind }: { email: string; name: string | null; kind: "request" | "reviewer" }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const who = name ? `${name} (${email})` : email;

  function run(confirmText: string, fn: (e: string) => Promise<PeopleResult>) {
    if (!window.confirm(confirmText)) return;
    setError(null);
    start(async () => {
      const res = await fn(email);
      if (!res.ok) setError(res.message);
    });
  }

  const btn = "rounded-md px-3 py-1 font-medium disabled:opacity-50";
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {error && <span className="text-xs text-red-700 dark:text-red-300">{error}</span>}
      {kind === "request" ? (
        <>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(`Approve ${who}? They'll be able to see and review all student records.`, approveAccess)}
            className={`${btn} bg-green-700 text-white`}
          >
            Approve
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(`Decline ${who}? Their account will be deleted.`, declineAccess)}
            className={`${btn} border border-neutral-300 dark:border-neutral-700`}
          >
            Decline
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() => run(`Remove ${who}? They'll lose access straight away. Their past decisions stay in the log.`, removeReviewer)}
          className={`${btn} border border-neutral-300 hover:border-red-400 hover:text-red-700 dark:border-neutral-700`}
        >
          Remove
        </button>
      )}
    </span>
  );
}
