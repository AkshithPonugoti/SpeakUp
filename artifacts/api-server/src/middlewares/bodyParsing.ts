import express, {
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";

export const ORDINARY_BODY_LIMIT = "256kb";
export const AUDIO_BODY_LIMIT = "34mb";

const audioJsonPaths = new Set([
  "/api/sessions/analyze",
  "/api/analysis-jobs",
  "/api/roleplay/transcribe",
]);

const audioJsonParser = express.json({ limit: AUDIO_BODY_LIMIT });

export const authenticatedAudioJson: RequestHandler = (req, res, next) => {
  const requestPath = req.path.length > 1 ? req.path.replace(/\/$/, "") : req.path;
  if (req.method !== "POST" || !audioJsonPaths.has(requestPath)) {
    next();
    return;
  }
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  audioJsonParser(req, res, next);
};

export const ordinaryJson = express.json({ limit: ORDINARY_BODY_LIMIT });
export const ordinaryUrlencoded = express.urlencoded({
  extended: true,
  limit: ORDINARY_BODY_LIMIT,
});

export const bodyParserErrorHandler: ErrorRequestHandler = (
  error,
  _req,
  res,
  next,
) => {
  if (error?.type === "entity.too.large") {
    res.status(413).json({ error: "Request body is too large." });
    return;
  }
  if (error?.type === "entity.parse.failed") {
    res.status(400).json({ error: "Request body is not valid JSON." });
    return;
  }
  next(error);
};
