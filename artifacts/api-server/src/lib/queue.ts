import { Queue, Worker, type Job } from "bullmq";
import { pool } from "@workspace/db";
import { performSessionAnalysis } from "../routes/sessions";
import { AnalyzeSessionBody } from "@workspace/api-zod";
import { logger } from "./logger";

export const ANALYSIS_QUEUE_NAME = "speakup-analysis";

let analysisQueue: Queue | undefined;

export function getAnalysisQueue(): Queue | undefined {
  return analysisQueue;
}

export function initAnalysisQueue(redisUrl: string | undefined): Queue | undefined {
  if (!redisUrl) return undefined;
  try {
    analysisQueue = new Queue(ANALYSIS_QUEUE_NAME, { connection: { url: redisUrl } });
    analysisQueue.on("error", (error) => logger.warn({ error }, "BullMQ queue error"));
    return analysisQueue;
  } catch (error) {
    logger.warn({ error }, "BullMQ unavailable, falling back to in-process worker");
    return undefined;
  }
}

export function closeAnalysisQueue(): Promise<void> | undefined {
  if (analysisQueue) {
    const q = analysisQueue;
    analysisQueue = undefined;
    return q.close();
  }
  return undefined;
}

export interface AnalysisJobData {
  userId: string;
  input: Parameters<typeof performSessionAnalysis>[1];
}

export async function enqueueAnalysisBull(
  queue: Queue,
  userId: string,
  input: ReturnType<typeof AnalyzeSessionBody.parse>,
): Promise<{ id: string; status: string }> {
  const job = await queue.add(
    "analyze-session",
    { userId, input } as AnalysisJobData,
    { attempts: 3, backoff: { type: "exponential", delay: 10000 } },
  );
  return { id: String(job.id), status: "queued" };
}

export function startAnalysisWorkerBull(redisUrl: string): Worker | undefined {
  if (!redisUrl) return undefined;
  try {
    const worker = new Worker(
      ANALYSIS_QUEUE_NAME,
      async (job: Job<AnalysisJobData>) => {
        const { userId, input } = job.data;
        await performSessionAnalysis(userId, input, {
          stage: async (stage) => {
            await job.updateProgress(0);
            await job.log(`Stage: ${stage}`);
          },
          commit: async (_tx, sessionId) => {
            await job.updateProgress(100);
          },
        });
      },
      { connection: { url: redisUrl }, concurrency: 2 },
    );
    worker.on("completed", (job) => logger.info({ jobId: job.id }, "Analysis job completed"));
    worker.on("failed", (job, error) => logger.error({ jobId: job?.id, error }, "Analysis job failed"));
    return worker;
  } catch (error) {
    logger.warn({ error }, "BullMQ worker unavailable");
    return undefined;
  }
}
