import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { REQUEST_ID_HEADER, resolveRequestId } from "./lib/request-id";
import { getTrustedProxy } from "./lib/config";
import { securityHeaders } from "./lib/security-headers";
import router from "./routes";
import { logger } from "./lib/logger";
import recordingsRouter from "./routes/recordings";
import healthRouter from "./routes/health";

import { authMiddleware } from "./middlewares/authMiddleware";
import {
  authenticatedAudioJson,
  bodyParserErrorHandler,
  ordinaryJson,
  ordinaryUrlencoded,
} from "./middlewares/bodyParsing";
import { paidAiAdmission } from "./middlewares/paidAiAdmission";


const app: Express = express();
app.disable("x-powered-by");
// Trust proxy is configured via TRUST_PROXY and defaults to loopback so the
// API does not blindly trust client-supplied X-Forwarded-For chains. Operators
// deploying behind nginx must set TRUST_PROXY to the trusted proxy address or
// subnet (e.g. loopback, linklocal, or a CIDR) so req.ip/req.secure and IP-based
// rate limiting reflect the real client. See docker-compose.md / deployment docs.
app.set("trust proxy", getTrustedProxy(process.env));

app.use(securityHeaders);

app.use(
  pinoHttp({
    logger,
    genReqId(req, res) {
      const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
      res.setHeader(REQUEST_ID_HEADER, requestId);
      return requestId;
    },
    customProps(req) {
      return { requestId: req.id, userId: req.user?.id };
    },
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

// Health probes do not need authentication or request-body parsing.
app.use("/api", healthRouter);

// The frontend proxies API and audio requests on the same origin.
app.use(cookieParser());
app.use(authMiddleware);
app.use(paidAiAdmission);
app.use(authenticatedAudioJson);
app.use(ordinaryJson);
app.use(ordinaryUrlencoded);

app.use("/uploads", recordingsRouter);

app.use("/api", router);
app.use(bodyParserErrorHandler);

export default app;
