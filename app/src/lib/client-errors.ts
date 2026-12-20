// Browser-side error handling for Server Action calls. A Server Action that throws (or a
// request that never reaches the server) rejects the promise; if nothing catches it, React
// sends it to the error boundary and the whole page is replaced by an error screen. Every
// call from a form goes through runAction() instead, which turns the failure into a
// message the form shows, and reports the real error to the server logs.

export type ActionFailure = { ok: false; message: string };

/** A plain-English message for an error thrown while calling a Server Action. */
export function actionErrorMessage(e: unknown, ref?: string): string {
  const name = e instanceof Error ? e.name : "";
  const msg = e instanceof Error ? e.message : String(e);
  const tail = ref ? ` (Reference: ${ref})` : "";

  // The app was updated (redeployed) after this page was opened: the page is calling code
  // that no longer exists on the server.
  if (name === "UnrecognizedActionError" || /Server Action .* was not found/i.test(msg)) {
    return "The app was updated since you opened this page. Reload the page and try again (on the Upload page, choose your files again)." + tail;
  }
  // fetch() failing: the connection dropped, the server restarted, or the browser couldn't
  // read a file it was sending (Chrome: ERR_UPLOAD_FILE_CHANGED when a file is edited or
  // moved after it was picked; OneDrive "online-only" files that haven't downloaded).
  if (name === "TypeError" && /fetch|network|load failed/i.test(msg)) {
    return (
      "The request didn't reach the server or the connection dropped. If you edited, moved or renamed a file after choosing it " +
      "(or it's an online-only OneDrive/SharePoint file), choose it again. Otherwise check your connection and try again. " +
      "If it keeps happening, try fewer files at a time." + tail
    );
  }
  if (/body exceeded|too large|413/i.test(msg)) {
    return "The upload is too large for the server. Send the files in smaller batches." + tail;
  }
  if (/unexpected response was received from the server/i.test(msg)) {
    return "The server stopped responding part-way (it may have restarted or run out of memory). Try again with fewer or smaller files." + tail;
  }
  return `Something went wrong: ${msg.slice(0, 300)}${tail}`;
}

export function newClientRef(): string {
  const n = Math.floor(Math.random() * 0xffffff);
  return `ERR-${n.toString(16).toUpperCase().padStart(6, "0")}`;
}

/**
 * Sends a browser-side error to the server logs (POST /api/client-error). Never throws.
 * Returns the reference code to show the user.
 */
export function reportClientError(where: string, e: unknown, extra: Record<string, unknown> = {}, ref = newClientRef()): string {
  const error =
    e instanceof Error
      ? { name: e.name, message: e.message, stack: e.stack, digest: (e as { digest?: string }).digest }
      : { name: typeof e, message: String(e) };
  console.error(`[${ref}] ${where}:`, e);
  try {
    void fetch("/api/client-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({ ref, where, error, extra, page: location.pathname, userAgent: navigator.userAgent }),
    }).catch(() => {});
  } catch {
    // Logging must never cause a second error.
  }
  return ref;
}

/**
 * Calls a Server Action and never throws: a failure comes back as { ok: false, message }
 * with a reference code, and is reported to the server logs.
 */
export async function runAction<T>(where: string, call: () => Promise<T>, extra: Record<string, unknown> = {}): Promise<T | ActionFailure> {
  try {
    return await call();
  } catch (e) {
    // Let Next.js handle its own control-flow errors (redirect to /login etc.).
    const digest = (e as { digest?: unknown })?.digest;
    if (typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK"))) throw e;
    const ref = reportClientError(where, e, extra);
    return { ok: false, message: actionErrorMessage(e, ref) };
  }
}
