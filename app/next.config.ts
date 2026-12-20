import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The end-to-end tests build into their own folder (scripts/e2e.mjs), pointed at a local
  // test database, so they never overwrite or get mixed up with the normal .next build.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Cache Components is off on purpose: every page reads the signed-in user's
  // session and shows student PII, so nothing should be prerendered or cached
  // on the server. All routes render per request.
  cacheComponents: false,
  experimental: {
    // Uploads send roster files to a Server Action (default limit is 1 MB).
    // Keep in step with MAX_ROSTER_BYTES in src/lib/contract.ts (plus room for form overhead).
    serverActions: { bodySizeLimit: "52mb" },
    // proxy.ts buffers request bodies; the default 10 MB would cut off large roster uploads.
    proxyClientMaxBodySize: "52mb",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
