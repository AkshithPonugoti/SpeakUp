import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      "*.apiKey",
      "*.api_key",
      "*.authorization",
      "*.password",
      "*.token",
      "*.transcript",
      "*.audio",
      "*.audioBase64",
    ],
    censor: "[redacted]",
  },
  base: { service: "speakup-api" },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
