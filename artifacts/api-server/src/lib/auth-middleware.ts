import { getSession } from "./auth";
import type { IncomingMessage } from "http";

export async function authenticateWs(req: IncomingMessage): Promise<string | null> {
  const sid = getSessionIdFromReq(req);
  if (!sid) return null;
  try {
    const session = await getSession(sid);
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
}

function getSessionIdFromReq(req: IncomingMessage): string | undefined {
  const authHeader = req.headers["authorization"];
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }
  const cookie = req.headers.cookie;
  if (!cookie) return undefined;
  const match = cookie.match(/(?:^|;\s*)sid=([^;]+)/);
  return match ? match[1] : undefined;
}
