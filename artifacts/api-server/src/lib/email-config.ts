export type EmailConfig = { mode: "preview" | "disabled" } | {
  mode: "smtp"; host: string; port: number; secure: boolean; user: string; password: string; from: string; origin: string;
};
export function getEmailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const mode = env.EMAIL_DELIVERY || (env.NODE_ENV === "production" ? "disabled" : "preview");
  if (mode === "preview") {
    if (env.NODE_ENV === "production") throw new Error("Email previews require a development server.");
    return { mode };
  }
  if (mode === "disabled") return { mode };
  if (mode !== "smtp") throw new Error("EMAIL_DELIVERY must be preview, disabled, or smtp.");
  const host = env.SMTP_HOST || "";
  const port = Number(env.SMTP_PORT);
  const user = env.SMTP_USER || "";
  const password = env.SMTP_PASSWORD || "";
  const from = env.SMTP_FROM || "";
  if (!/^[a-zA-Z0-9.-]+$/.test(host) || ![465, 587].includes(port) || !user || !password ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from) || /[\r\n]/.test(user + from)) {
    throw new Error("SMTP requires a host, port 465 or 587, user, password, and valid sender email.");
  }
  let origin: URL;
  try { origin = new URL(env.APP_ORIGIN || ""); } catch { throw new Error("SMTP requires APP_ORIGIN with HTTPS."); }
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw new Error("APP_ORIGIN must be a credential-free HTTPS origin.");
  return { mode, host, port, secure: port === 465, user, password, from, origin: origin.origin };
}
