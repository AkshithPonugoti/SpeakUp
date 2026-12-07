import type { RequestHandler } from "express";

const paidAiRoutes: Array<{ method: string; path: RegExp }> = [
  { method: "GET", path: /^\/api\/topics\/random\/?$/ },
  { method: "GET", path: /^\/api\/recommendations\/?$/ },
  { method: "POST", path: /^\/api\/sessions\/analyze\/?$/ },
  { method: "POST", path: /^\/api\/analysis-jobs\/?$/ },
  {
    method: "POST",
    path: /^\/api\/sessions\/[1-9][0-9]*\/revisions\/?$/,
  },
  { method: "POST", path: /^\/api\/roleplay\/transcribe\/?$/ },
  { method: "POST", path: /^\/api\/roleplay\/[^/]+\/speech\/?$/ },
  { method: "POST", path: /^\/api\/roleplay\/[^/]+\/turns\/?$/ },
  { method: "POST", path: /^\/api\/roleplay\/[^/]+\/finish\/?$/ },
];

export function isPaidAiRequest(method: string, requestPath: string): boolean {
  return paidAiRoutes.some(
    (route) => route.method === method && route.path.test(requestPath),
  );
}

type AdmissionOptions = {
  maximumRequests: number;
  windowMs: number;
  maximumConcurrent: number;
  now: () => number;
};

type Admission = {
  count: number;
  resetAt: number;
  inFlight: number;
};

export function createPaidAiAdmission(
  options: Partial<AdmissionOptions> = {},
): RequestHandler {
  const maximumRequests = options.maximumRequests ?? 20;
  const windowMs = options.windowMs ?? 5 * 60_000;
  const maximumConcurrent = options.maximumConcurrent ?? 2;
  const now = options.now ?? Date.now;
  const admissions = new Map<string, Admission>();
  let acceptedSincePrune = 0;

  return (req, res, next) => {
    if (!isPaidAiRequest(req.method, req.path)) {
      next();
      return;
    }
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const timestamp = now();
    const userId = req.user.id;
    let admission = admissions.get(userId);
    if (!admission) {
      admission = { count: 0, resetAt: timestamp + windowMs, inFlight: 0 };
      admissions.set(userId, admission);
    } else if (timestamp >= admission.resetAt) {
      admission.count = 0;
      admission.resetAt = timestamp + windowMs;
    }

    if (admission.inFlight >= maximumConcurrent) {
      res.set("Retry-After", "1");
      res
        .status(429)
        .json({ error: "Too many AI requests are already in progress." });
      return;
    }
    if (admission.count >= maximumRequests) {
      const retryAfter = Math.max(
        1,
        Math.ceil((admission.resetAt - timestamp) / 1000),
      );
      res.set("Retry-After", String(retryAfter));
      res
        .status(429)
        .json({ error: "AI request limit reached. Please try again later." });
      return;
    }

    admission.count++;
    admission.inFlight++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      admission!.inFlight = Math.max(0, admission!.inFlight - 1);
    };
    res.once("finish", release);
    res.once("close", release);

    if (++acceptedSincePrune >= 100) {
      acceptedSincePrune = 0;
      for (const [key, value] of admissions) {
        if (value.inFlight === 0 && timestamp >= value.resetAt) {
          admissions.delete(key);
        }
      }
    }
    next();
  };
}

export const paidAiAdmission = createPaidAiAdmission();
