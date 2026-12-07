import { resolveStorageRoot, apiPackageDirectory } from "./storage";

export type AppEnv = "development" | "production" | "test";

function isAppEnv(value: string): value is AppEnv {
  return value === "development" || value === "production" || value === "test";
}

export interface ResolvedConfig {
  nodeEnv: AppEnv;
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  storageRoot: string;
  redisUrl: string | undefined;
  appOrigin: string | undefined;
  emailDelivery: string | undefined;
  trustProxy: string | boolean;
  hasOpenAI: boolean;
  hasGemini: boolean;
  hasAnthropic: boolean;
  hasElevenLabs: boolean;
}

// Values known to be unsafe as production passwords. Never logged.
const WEAK_PASSWORDS = new Set([
  "password",
  "speakup_local",
  "postgres",
  "change-me",
  "insecure",
  "root",
  "admin",
]);

function extractDatabasePassword(value: string): string {
  const match = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:]+:([^@]+)@/.exec(value);
  return match ? match[1] : "";
}

function containsInsecureDefault(value: string): boolean {
  const lower = value.toLowerCase();
  const password = extractDatabasePassword(value);
  if (WEAK_PASSWORDS.has(password)) return true;
  // Also catch literal default password patterns embedded in the URL.
  for (const pat of [":password@", ":speakup_local@", ":postgres@", ":change-me@", ":insecure@"]) {
    if (lower.includes(pat)) return true;
  }
  return false;
}

export function getTrustedProxy(env: NodeJS.ProcessEnv): string | boolean {
  const raw = env.TRUST_PROXY ?? "loopback";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  if (normalized === "loopback" || normalized === "linklocal" || normalized === "uniquelocal")
    return normalized;
  // Comma-separated list of IP addresses / CIDR ranges is passed through to
  // Express `trust proxy`. Individual entries are validated at startup by
  // Express/proxy-addr when the server binds; a malformed entry fails fast.
  if (normalized.length > 0) return normalized;
  return "loopback";
}

export function loadProductionConfig(env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
  let nodeEnv: AppEnv = "development";
  if (isAppEnv(env.NODE_ENV ?? "")) {
    nodeEnv = (env.NODE_ENV as string | undefined) as AppEnv;
  }
  const isProduction = nodeEnv === "production";

  const rawPort = env.PORT;
  if (!rawPort) {
    throw new Error("PORT environment variable is required but was not provided.");
  }
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    throw new Error(`PORT must be a valid port (1-65535), got: "${rawPort}".`);
  }

  const databaseUrl = env.DATABASE_URL ?? "";
  if (!databaseUrl || !databaseUrl.startsWith("postgresql://")) {
    throw new Error(
      "DATABASE_URL must be set to a valid PostgreSQL connection string. Did you forget to provision a database?",
    );
  }

  // Reject known-insecure production defaults / weak secrets without logging
  // the value itself.
  if (isProduction && containsInsecureDefault(databaseUrl)) {
    throw new Error(
      "DATABASE_URL uses an insecure default password. Set DATABASE_URL to a production database with a strong, non-default password.",
    );
  }

  const appOrigin = env.APP_ORIGIN ?? undefined;
  if (isProduction && appOrigin && appOrigin.startsWith("http:")) {
    throw new Error("APP_ORIGIN must use HTTPS in production.");
  }

  const redisUrl = env.REDIS_URL ?? undefined;
  const storageRoot = resolveStorageRoot(env.STORAGE_ROOT, apiPackageDirectory);

  return {
    nodeEnv,
    isProduction,
    port,
    databaseUrl,
    storageRoot,
    redisUrl,
    appOrigin,
    emailDelivery: env.EMAIL_DELIVERY ?? undefined,
    trustProxy: getTrustedProxy(env),
    hasOpenAI: Boolean(env.OPENAI_API_KEY),
    hasGemini: Boolean(env.GEMINI_API_KEY),
    hasAnthropic: Boolean(env.ANTHROPIC_API_KEY),
    hasElevenLabs: Boolean(env.ELEVENLABS_API_KEY),
  };
}
