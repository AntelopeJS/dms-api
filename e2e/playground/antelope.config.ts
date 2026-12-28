import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { defineConfig } from "@antelopejs/interface-core/config";
import { z } from "zod";

const preferredApiPort = process.env.PORT ?? "5010";
const dmsClientUrl = process.env.DMS_CLIENT_BASE_URL;

const apiOptions = z.object({
  statisticsLifetime: z.number().optional(),
  requestLogRetention: z.number().optional(),
  requestSlownessThreshold: z.number().optional(),
  requestLogMaxBodySize: z.number().optional(),
  requestLogCaptureHeaders: z.array(z.string()).optional(),
  authMiddlewareNamePatterns: z.array(z.string()).optional(),
  authMiddlewareCallbacks: z.array(z.string()).optional(),
  testerSourceSecret: z.string().optional(),
  automationCredentials: z.record(z.string(), z.object({ headers: z.record(z.string(), z.string()) })).optional(),
});

/**
 * The module's options as JSON in `VERIFY_API_CONFIG`, set by a journey in
 * the run's environment before it restarts the backend. Unset, the module
 * runs its own defaults.
 */
function apiConfig(): z.infer<typeof apiOptions> {
  const text = process.env.VERIFY_API_CONFIG;
  return apiOptions.parse(text ? JSON.parse(text) : {});
}

/**
 * The checkout's real folder. The run lays the checkout out again as links,
 * and the module's `@/` import alias applies to files under the folder the
 * source names, so the source names the files' real folder.
 */
const moduleRoot = dirname(realpathSync(resolve(__dirname, "../../package.json")));

/**
 * The repository's playground with the ports, origins, secrets and mail
 * the e2e kit sets for a run, a fixture module (`app`) and the module under
 * test built from the checkout.
 */
export default defineConfig({
  name: "dms-api-e2e",
  modules: {
    app: {
      source: { type: "local", path: "." },
    },
    "dms-api": {
      source: { type: "local", path: moduleRoot },
      config: apiConfig(),
    },
    dms: {
      source: {
        type: "package",
        package: "@antelopejs/dms",
        version: "0.34.0",
      },
      config: {
        homepage: "/modules/api/overview",
        meta: { title: "AntelopeJS API", description: "API console end-to-end tests" },
        auth: {
          jwtSecret: process.env.DMS_JWT_SECRET ?? "dev",
          signInCountry: { database: false },
        },
        htmlRender: {
          serviceSecret: process.env.DMS_HTML_RENDER_SECRET ?? "dev",
          renderEndpoint: dmsClientUrl && `${dmsClientUrl}/api/html/render`,
        },
        apiBaseUrl: process.env.VERIFY_API_BASE_URL ?? "${@api.API_PUBLIC_BASE_URL}",
        clientBaseUrl: dmsClientUrl,
        frontend: { bootstrapSecret: process.env.DMS_BOOTSTRAP_SECRET },
        docsPreview: true,
      },
    },
    mongodb: {
      source: {
        type: "local",
        path: join(moduleRoot, "node_modules/@antelopejs/mongodb"),
      },
      config: {
        url: process.env.MONGO_URL ?? "mongodb://localhost:27017",
        database: process.env.MONGO_DATABASE ?? "verify_dms_api",
      },
      importOverrides: [],
      disabledExports: [],
    },
    "event-store-database": {
      source: {
        type: "local",
        path: join(moduleRoot, "node_modules/@antelopejs/event-store-database"),
      },
    },
    "auth-jwt": {
      source: {
        type: "package",
        package: "@antelopejs/auth-jwt",
        version: "^1.3.0",
      },
      config: { secret: process.env.AUTH_JWT_SECRET ?? "dev" },
    },
    "file-storage-local": {
      source: {
        type: "package",
        package: "@antelopejs/file-storage-local",
        version: "~0.4.0",
      },
      config: {
        storagePath: ".antelope/file-storage",
        baseUrl: "${@api.API_PUBLIC_BASE_URL}",
        defaultVisibility: "private",
      },
    },
    nodemailer: {
      source: {
        type: "package",
        package: "@antelopejs/nodemailer",
        version: ">=0.0.6 <1.0.0",
      },
      config: {
        host: "127.0.0.1",
        port: Number(process.env.DMS_SMTP_PORT ?? "9"),
        defaults: { from: "dms@example.com" },
      },
    },
    api: {
      source: {
        type: "package",
        package: "@antelopejs/api",
        version: "~1.11.1",
      },
      config: {
        servers: [{ protocol: "http", port: preferredApiPort }],
        publicBaseUrl: process.env.DMS_CLIENT_BASE_URL,
        cors: {
          allowedOrigins: [process.env.DMS_CLIENT_BASE_URL ?? "http://localhost:3001"],
        },
      },
    },
  },
});
