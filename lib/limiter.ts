import "server-only";
import { timingSafeEqual } from "node:crypto";
import { suspiciousLine } from "./security";

type Window = { readonly max: number; readonly windowMs: number };

type Bucket = { count: number; resetAt: number };

const MAX_TRACKED_CLIENTS = 10_000;

const MINUTE = 60_000;

export const ROUTE_LIMITS = {
  fetch: { max: 30, windowMs: MINUTE },
  capture: { max: 6, windowMs: MINUTE },
  write: { max: 20, windowMs: MINUTE },
  mcp: { max: 300, windowMs: MINUTE },
} satisfies Record<string, Window>;

export type RouteLimit = keyof typeof ROUTE_LIMITS;

export const PROXY_HEADER = "x-quire-proxy";

function counter({ max, windowMs }: Window) {
  const buckets = new Map<string, Bucket>();
  return (client: string, cost: number, at: number) => {
    if (buckets.size >= MAX_TRACKED_CLIENTS)
      for (const [key, bucket] of buckets) if (bucket.resetAt <= at) buckets.delete(key);
    let bucket = buckets.get(client);
    if (!bucket || bucket.resetAt <= at) {
      bucket = { count: 0, resetAt: at + windowMs };
      buckets.set(client, bucket);
    }
    if (bucket.count + cost > max) return Math.max(1, Math.ceil((bucket.resetAt - at) / 1000));
    bucket.count += cost;
    return 0;
  };
}

function sameSecret(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function clientAddress(req: Request, proxySecret?: string) {
  const viaProxy = proxySecret && sameSecret(req.headers.get(PROXY_HEADER) ?? "", proxySecret);
  const proxied = viaProxy ? req.headers.get("cf-connecting-ip") : null;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return proxied || req.headers.get("x-real-ip") || forwarded || "unknown";
}

export const makeLimiter = (proxySecret: string | undefined) => {
  const counters = {
    fetch: counter(ROUTE_LIMITS.fetch),
    capture: counter(ROUTE_LIMITS.capture),
    write: counter(ROUTE_LIMITS.write),
    mcp: counter(ROUTE_LIMITS.mcp),
  } satisfies Record<RouteLimit, ReturnType<typeof counter>>;
  return {
    client: (req: Request) => clientAddress(req, proxySecret),
    take: (client: string, route: RouteLimit, cost: number, at: number) => counters[route](client, cost, at),
  };
};

export const tooMany = (retryAfter: number, headers: Record<string, string> = {}) =>
  Response.json({ error: "rate-limited" }, { status: 429, headers: { "retry-after": String(retryAfter), ...headers } });

export const limitOutsideRuntime = (route: RouteLimit, headers: Record<string, string> = {}) => {
  const limiter = makeLimiter(process.env.QUIRE_PROXY_SECRET || undefined);
  return (req: Request, cost = 1): Response | null => {
    const client = limiter.client(req);
    const at = Date.now();
    const retryAfter = limiter.take(client, route, cost, at);
    if (retryAfter === 0) return null;
    console.warn(suspiciousLine({ reason: "rate-limited", route, client }, at));
    return tooMany(retryAfter, headers);
  };
};
