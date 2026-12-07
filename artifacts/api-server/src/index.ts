import type { Server } from "node:http";
import { pool } from "@workspace/db";
import app from "./app";
import { logger } from "./lib/logger";
import { loadProductionConfig } from "./lib/config";
import { startAnalysisWorker, stopAnalysisWorker } from "./lib/analysis-jobs";
import { startRetentionCleanup } from "./lib/retention";
import { getEmailConfig } from "./lib/email-config";
import { ensureStorageDirectories } from "./lib/storage";
import { initAnalysisQueue, closeAnalysisQueue, startAnalysisWorkerBull } from "./lib/queue";

const SHUTDOWN_TIMEOUT_MS = 30_000;

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(error => (error ? reject(error) : resolve()));
    server.closeIdleConnections();
  });
}

async function main(): Promise<void> {
  // Fail fast on invalid production configuration before the server binds.
  // Never logs secret values.
  const config = loadProductionConfig();
  if (config.isProduction && config.trustProxy === true) {
    logger.warn(
      "TRUST_PROXY is set to trust all proxies in production. Set TRUST_PROXY to the trusted reverse-proxy address/subnet (e.g. loopback, linklocal, or a CIDR) so req.ip and rate limiting reflect the real client.",
    );
  }
  logger.info({ event: "config.loaded", nodeEnv: config.nodeEnv, trustProxy: String(config.trustProxy) }, "Configuration loaded");
  getEmailConfig();
  await ensureStorageDirectories();
  const port = config.port;
  const server = app.listen(port);
  await new Promise<void>((resolve, reject) => {
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    server.once("listening", onListening);
    server.once("error", onError);
  });

  server.on("error", error => {
    logger.error({ error }, "HTTP server error");
  });
  logger.info({ port }, "Server listening");
  const redisUrl = process.env.REDIS_URL;
  const bullQueue = initAnalysisQueue(redisUrl);
  const bullWorker = redisUrl ? startAnalysisWorkerBull(redisUrl!) : undefined;
  if (!redisUrl) {
    startAnalysisWorker();
  } else {
    logger.info("Using BullMQ + Redis for distributed analysis jobs");
  }
  const stopRetentionCleanup = startRetentionCleanup();
  let shutdownPromise: Promise<void> | undefined;

  const shutdown = (signal: NodeJS.Signals) => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      logger.info({ signal }, "Graceful shutdown started");
      const forceExit = setTimeout(() => {
        logger.error("Graceful shutdown deadline exceeded");
        server.closeAllConnections();
        logger.flush();
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);

      const stopped = await Promise.allSettled([
        closeServer(server),
        stopAnalysisWorker(),
        stopRetentionCleanup(),
        (async () => {
          if (bullWorker) await bullWorker.close();
          await closeAnalysisQueue();
        })(),
      ]);
      const failures = stopped.filter(result => result.status === "rejected");
      if (failures.length) {
        logger.warn({ failureCount: failures.length }, "A shutdown task failed");
      }
      try {
        await pool.end();
      } catch {
        logger.error("PostgreSQL pool did not close cleanly");
        process.exitCode = 1;
      }
      clearTimeout(forceExit);
      logger.info("Graceful shutdown complete");
      logger.flush();
      if (failures.length) process.exitCode = 1;
    })();
    return shutdownPromise;
  };

  const requestShutdown = (signal: NodeJS.Signals) => {
    void shutdown(signal).catch(() => {
      logger.error("Graceful shutdown failed");
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", () => { requestShutdown("SIGTERM"); });
  process.once("SIGINT", () => { requestShutdown("SIGINT"); });
}

void main().catch(async error => {
  logger.error({ error }, "API startup failed");
  await pool.end().catch(() => undefined);
  logger.flush();
  process.exitCode = 1;
});
