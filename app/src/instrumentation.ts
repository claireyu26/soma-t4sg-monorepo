import type { Instrumentation } from "next";

// Logs every error the Next.js server catches (pages, Server Actions, route handlers) as one
// JSON line with the page path and the error's digest. The digest is the code shown on the
// error screen, so a user's "Reference: 123456789" can be found in Render's logs.
// No headers or bodies are logged: they can hold cookies or student data.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const e = err as { name?: string; message?: string; stack?: string; digest?: string };
  console.error(
    JSON.stringify({
      level: "error",
      source: "server",
      at: new Date().toISOString(),
      digest: e?.digest,
      method: request.method,
      path: request.path.split("?")[0],
      routePath: context.routePath,
      routeType: context.routeType,
      error: { name: e?.name, message: e?.message?.slice(0, 2000), stack: e?.stack?.split("\n").slice(0, 12).join("\n") },
    }),
  );
};
