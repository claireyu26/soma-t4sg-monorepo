"use client";

// Last-resort error screen, for errors in the root layout (everything else uses
// (review)/error.tsx). It replaces the whole document, so it has its own <html> and styles.

import { useEffect, useState } from "react";
import { newClientRef, reportClientError } from "@/lib/client-errors";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const [ref] = useState(newClientRef);
  const digest = (error as { digest?: string } | null)?.digest;
  useEffect(() => {
    reportClientError("global error boundary", error, {}, ref);
  }, [error, ref]);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "3rem 1rem", maxWidth: 560, margin: "0 auto" }}>
        <title>Something went wrong</title>
        <h1 style={{ fontSize: "1.25rem" }}>Something went wrong</h1>
        <p>The app hit an unexpected error. Nothing you saved before this is lost.</p>
        <p>
          If it happens again, send the team this reference:{" "}
          <code suppressHydrationWarning>{[ref, digest].filter(Boolean).join(" / ")}</code>
        </p>
        <button type="button" onClick={() => retry()} style={{ marginRight: 12 }}>
          Try again
        </button>
        <button type="button" onClick={() => location.reload()}>
          Reload the page
        </button>
      </body>
    </html>
  );
}
