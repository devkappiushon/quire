import "server-only";
import { logLine } from "./logLine";

export type Suspicious = {
  readonly reason: string;
  readonly route: string;
  readonly client: string;
  readonly detail?: string;
};

export const securityFields = (event: Suspicious) => ({ kind: "security", ...event });

export const suspiciousLine = (event: Suspicious, at: number) =>
  logLine("WARN", event.reason, securityFields(event), at);

export function isCrossSite(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return true;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}
