import "server-only";
import { randomBytes } from "node:crypto";

// Server-side error logging. Everything goes to stdout/stderr, which Render (and `npm run
// dev`) show in the logs. Each logged error gets a short reference code that the app also
// shows to the user, so "it said ERR-7F3A2C" leads straight to the log line.
//
// Never log row values (names, DOBs): log what happened and where, not the data.

export function newErrorRef(): string {
  return `ERR-${randomBytes(3).toString("hex").toUpperCase()}`;
}

function describe(err: unknown) {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message.slice(0, 2000),
      stack: err.stack?.split("\n").slice(0, 12).join("\n"),
      digest: (err as { digest?: string }).digest,
    };
  }
  return { name: typeof err, message: String(err).slice(0, 2000) };
}

/** Logs an error as one JSON line and returns its reference code. */
export function logError(where: string, err: unknown, extra: Record<string, unknown> = {}, ref = newErrorRef()): string {
  console.error(JSON.stringify({ level: "error", ref, where, at: new Date().toISOString(), ...extra, error: describe(err) }));
  return ref;
}

/** Logs something worth knowing that isn't an error (e.g. how big an upload was). */
export function logInfo(where: string, extra: Record<string, unknown>): void {
  console.log(JSON.stringify({ level: "info", where, at: new Date().toISOString(), ...extra }));
}

/** File facts that are safe to log: extension and size, not the name (names can identify a school or student). */
export function fileFacts(files: { name: string; size: number }[]) {
  return files.map((f) => ({ ext: (/\.[^.]+$/.exec(f.name)?.[0] ?? "").toLowerCase(), bytes: f.size }));
}
