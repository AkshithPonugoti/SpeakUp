import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { checkStorageWritable } from "../lib/storage";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/readyz", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    await Promise.all([pool.query("SELECT 1"), checkStorageWritable()]);
    res.json(HealthCheckResponse.parse({ status: "ok" }));
  } catch {
    res
      .status(503)
      .json(HealthCheckResponse.parse({ status: "unavailable" }));
  }
});

export default router;
