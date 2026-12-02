"use client";

import { useState, useTransition } from "react";
import { undoDecision } from "../queue/actions";

export function UndoButton({
  recordA,
  recordB,
  eventCount,
  description,
}: {
  recordA: string;
  recordB: string;
  /** Log rows for this pair when the page loaded; guards against undoing a decision you didn't see. */
  eventCount: number;
  description: string;
}) {
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function undo() {
    if (!window.confirm(`Undo this decision?\n\n${description}\n\nThe pair goes back to its previous state.`)) return;
    setError(null);
    startTransition(async () => {
      const res = await undoDecision(recordA, recordB, eventCount);
      if (!res.ok) setError(res.message);
    });
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={undo}
        disabled={busy}
        className="rounded-md border border-neutral-300 px-2 py-0.5 text-xs font-medium disabled:opacity-50 dark:border-neutral-700"
      >
        {busy ? "Undoing…" : "Undo"}
      </button>
      {error && (
        <span role="alert" className="max-w-48 text-xs text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
    </div>
  );
}
