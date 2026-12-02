# Review app + the Python cleaning (ingest/) and dedup (dedup/) it runs on uploads.
# One container, because the app calls `python -m ingest` / `python -m dedup` directly.
# Used by Render (render.yaml). Build from the repo root:  docker build -t soma-review .

FROM node:22-bookworm-slim

# Python 3.11 from Debian (the pipeline needs 3.11+).
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /srv

# Python pipeline. The app finds /srv/.venv and /srv/ingest, /srv/dedup on its own.
COPY ingest/requirements.txt ingest/requirements.txt
COPY dedup/requirements.txt dedup/requirements.txt
RUN python3 -m venv .venv \
 && .venv/bin/pip install --no-cache-dir -r ingest/requirements.txt -r dedup/requirements.txt
COPY ingest ingest
COPY dedup dedup

# Next.js app.
WORKDIR /srv/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app ./

# NEXT_PUBLIC_* values are built into the browser code, so they're needed at build time.
# Render passes the service's environment variables in as build args.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000
# Render sets PORT.
CMD ["sh", "-c", "exec npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
