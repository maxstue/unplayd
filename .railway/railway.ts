// Railway infrastructure for Unplayd: web, api and PostgreSQL from this repository.
// Only web gets a public domain; the api and the database are reachable over the
// private network only. Secrets use preserve() and are set in Railway, never here.
// Workflow: `railway config plan`, review, then `railway config apply` (runbook: Unplayd Operations in Linear).
import {
  bucket,
  defineRailway,
  github,
  group,
  image,
  postgres,
  preserve,
  project,
  ref,
  service,
} from "railway/iac";

const repository = "maxstue/unplayd";
const ports = { web: 8444, api: 8445 } as const;

// Deploy only after the GitHub checks of the commit (CI incl. the `quality` gate) succeeded.
const source = (rootDirectory?: string) =>
  github(repository, { branch: "main", checkSuites: true, rootDirectory });

// Railway's private network and healthchecks use IPv6; "::" also accepts IPv4.
const host = "::";

// Railway probes the healthcheck only while a deployment starts, so the api uses readiness:
// a new version takes traffic only once it reaches its database. Readiness never checks IGDB.
const readiness = "/health/ready";

// Serverless (app sleeping): a service sleeps after about 10 minutes without outbound traffic
// and wakes on the next request, public or over the private network. Postgres stays awake so a
// waking service never waits for a cold database. The catalog refresh worker only checks games
// shortly after they are read and waits for the next due job instead of polling, so it does not
// keep the api awake.
const sleepApplication = true;

// Hobby plans have no Railway Postgres backups. pg_dump runs as a cron job into a dedicated bucket
// (github.com/maxstue/postgres-s3-backups-cleanup, as in kijk). Keep both images on the same release.
const backupRelease = "2026.11.0";

// Traces and logs of web and api go to PostHog's EU region over OTLP. Export stays off until
// OTEL_EXPORTER_OTLP_ENDPOINT is set in Railway to https://eu.i.posthog.com/i. The headers are
// Authorization=Bearer%20<project token>. Metrics are off: PostHog does not need them, and their
// periodic export would keep a sleeping service awake.
const otel = (name: string) => ({
  OTEL_SERVICE_NAME: name,
  OTEL_EXPORTER_OTLP_ENDPOINT: preserve(),
  OTEL_EXPORTER_OTLP_HEADERS: preserve(),
  OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf",
  OTEL_METRICS_EXPORTER: "none",
});

export default defineRailway(() => {
  const db = postgres("postgres");
  const privateHost = "${{postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/${{postgres.PGDATABASE}}";

  const api = service("api", {
    source: source("apps/api"),
    // The Dockerfile in the root directory is used automatically. The image contains only
    // apps/api, so only that directory triggers a deploy.
    build: { watchPatterns: ["/apps/api/**"] },
    // Runs once per deployment in its own container, before the new version starts.
    preDeploy: "/api migrate",
    deploy: { preDeployTimeoutSeconds: 300, sleepApplication },
    healthcheck: readiness,
    env: {
      PORT: String(ports.api),
      // The app role from infra/postgres/init.sh, not the superuser. Railway generates the
      // password on the first apply and keeps it; hex stays URL-safe inside DATABASE_URL.
      APP_DB_PASSWORD: '${{secret(64, "abcdef0123456789")}}',
      DATABASE_URL: `postgresql://app:\${{APP_DB_PASSWORD}}@${privateHost}?sslmode=require`,
      CLERK_ISSUER: preserve(),
      CLERK_AUTHORIZED_PARTY: "https://${{web.RAILWAY_PUBLIC_DOMAIN}}",
      IGDB_CLIENT_ID: preserve(),
      IGDB_CLIENT_SECRET: preserve(),
      // PostHog project token for error tracking; off while it is missing.
      POSTHOG_PROJECT_TOKEN: preserve(),
      ...otel("api"),
    },
  });

  const web = service("web", {
    // Web builds from the workspace root: it needs the root manifests and lockfile.
    source: source(),
    build: {
      // Railpack reads the Node and pnpm versions from .node-version and package.json.
      builder: "RAILPACK",
      dockerfilePath: null,
      buildCommand: "pnpm run build:web",
      watchPatterns: [
        "/apps/web/**",
        // Web consumes the api contract (generated types in apps/web/shared/generated).
        "/contracts/**",
        "/package.json",
        "/pnpm-lock.yaml",
        "/pnpm-workspace.yaml",
        "/.node-version",
        "/.dockerignore",
        "/posthog.json",
        // Part of the workspace, so the frozen workspace install resolves.
        "/apps/api/package.json",
      ],
    },
    deploy: { startCommand: "node apps/web/.output/server/index.mjs", sleepApplication },
    healthcheck: "/api/health",
    env: {
      // Leaves development packages out of the image.
      RAILPACK_PRUNE_DEPS: "1",
      HOST: host,
      PORT: String(ports.web),
      NUXT_APP_ORIGIN: "https://${{RAILWAY_PUBLIC_DOMAIN}}",
      NUXT_API_URL: `http://\${{api.RAILWAY_PRIVATE_DOMAIN}}:${ports.api}`,
      NUXT_PUBLIC_CLERK_PUBLISHABLE_KEY: preserve(),
      NUXT_CLERK_SECRET_KEY: preserve(),
      // PostHog project token for analytics and error tracking; off while it is missing.
      NUXT_PUBLIC_POSTHOG_KEY: preserve(),
      // Personal PostHog key with only the scope error_tracking:write. The build uploads the
      // browser source maps with it; no upload while it is missing.
      POSTHOG_PERSONAL_API_KEY: preserve(),
      ...otel("web"),
    },
  });

  // Dedicated to backups: the cleanup retention applies to every object in it.
  const backups = bucket("backups", { region: "ams" });

  const backup = service("backup", {
    source: image(`ghcr.io/maxstue/postgres-s3-backups-cleanup-backup:${backupRelease}`),
    // Monthly on day 1 at 02:00 UTC, as in kijk; the job runs once and exits.
    deploy: { cronSchedule: "0 2 1 * *", restartPolicyType: "NEVER" },
    env: {
      // Superuser URL over the private network: the dump covers the whole database.
      BACKUP_DATABASE_URL: ref(db, "DATABASE_URL"),
      AWS_ACCESS_KEY_ID: ref(backups, "ACCESS_KEY_ID"),
      AWS_SECRET_ACCESS_KEY: ref(backups, "SECRET_ACCESS_KEY"),
      AWS_S3_BUCKET: ref(backups, "BUCKET"),
      AWS_S3_ENDPOINT: ref(backups, "ENDPOINT"),
      AWS_S3_REGION: "auto",
      AWS_S3_FORCE_PATH_STYLE: "true",
      RUN_ON_STARTUP: "true",
      OTEL_LOGS_EXPORTER: "none",
      OTEL_METRICS_EXPORTER: "none",
    },
  });

  const backupCleanup = service("backup-cleanup", {
    source: image(`ghcr.io/maxstue/postgres-s3-backups-cleanup-cleanup:${backupRelease}`),
    // January and July on day 1 at 03:00 UTC, after that month's backup.
    deploy: { cronSchedule: "0 3 1 1,7 *", restartPolicyType: "NEVER" },
    env: {
      ACCESS_KEY_ID: ref(backups, "ACCESS_KEY_ID"),
      SECRET_ACCESS_KEY: ref(backups, "SECRET_ACCESS_KEY"),
      BUCKET: ref(backups, "BUCKET"),
      ENDPOINT: ref(backups, "ENDPOINT"),
      REGION: "auto",
      AWS_S3_FORCE_PATH_STYLE: "true",
      // About six monthly backups; the newest one is always kept.
      RETENTION_DAYS: "183",
      KEEP_MIN: "1",
      DRY_RUN: "false",
    },
  });

  return project("unplayd", {
    resources: [
      group("Backend", [db, api]),
      group("Backups", [backups, backup, backupCleanup]),
      web,
    ],
  });
});
