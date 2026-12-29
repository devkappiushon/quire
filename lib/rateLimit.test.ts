import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock, TestConsole } from "effect/testing";
import { ServerConfig } from "@/lib/effect/serverConfig";
import {
  clientAddress,
  limitOutsideRuntime,
  orTooMany,
  PROXY_HEADER,
  RateLimit,
  RateLimited,
  ROUTE_LIMITS,
} from "./rateLimit";

const layerWith = (env: Record<string, string> = {}) => RateLimit.layer.pipe(Layer.provide(ServerConfig.fromEnv(env)));

const from = (ip: string, headers: Record<string, string> = {}) =>
  new Request("https://quire.fyi/api/meta", { headers: { "x-real-ip": ip, ...headers } });

const fill = (route: keyof typeof ROUTE_LIMITS, ip: string) =>
  Effect.gen(function* () {
    const limits = yield* RateLimit;
    for (let i = 0; i < ROUTE_LIMITS[route].max; i++) yield* limits.take(from(ip), route);
  });

describe("RateLimit", () => {
  it.effect("lets a client through up to the limit, then refuses with the seconds left", () =>
    Effect.gen(function* () {
      yield* fill("capture", "198.51.100.1");
      yield* TestClock.adjust("15 seconds");
      const refused = yield* Effect.flip((yield* RateLimit).take(from("198.51.100.1"), "capture"));
      assert.instanceOf(refused, RateLimited);
      assert.deepStrictEqual(
        { route: refused.route, client: refused.client, retryAfter: refused.retryAfter },
        { route: "capture", client: "198.51.100.1", retryAfter: 45 },
      );
    }).pipe(Effect.provide(layerWith())),
  );

  it.effect("counts each client and each route on its own", () =>
    Effect.gen(function* () {
      const limits = yield* RateLimit;
      yield* fill("capture", "198.51.100.1");
      yield* limits.take(from("198.51.100.2"), "capture");
      yield* limits.take(from("198.51.100.1"), "fetch");
      yield* Effect.flip(limits.take(from("198.51.100.1"), "capture"));
    }).pipe(Effect.provide(layerWith())),
  );

  it.effect("counts a call by its cost and refuses one that does not fit", () =>
    Effect.gen(function* () {
      const limits = yield* RateLimit;
      const client = from("198.51.100.1");
      yield* limits.take(client, "mcp", ROUTE_LIMITS.mcp.max - 2);
      yield* Effect.flip(limits.take(client, "mcp", 3));
      yield* limits.take(client, "mcp", 2);
      yield* Effect.flip(limits.take(client, "mcp"));
    }).pipe(Effect.provide(layerWith())),
  );

  it.effect("opens a fresh window once the old one ends", () =>
    Effect.gen(function* () {
      const limits = yield* RateLimit;
      yield* fill("capture", "198.51.100.1");
      yield* Effect.flip(limits.take(from("198.51.100.1"), "capture"));
      yield* TestClock.adjust("60 seconds");
      yield* limits.take(from("198.51.100.1"), "capture");
    }).pipe(Effect.provide(layerWith())),
  );

  it.effect("logs each refusal as one security warning", () =>
    Effect.gen(function* () {
      yield* fill("capture", "198.51.100.1");
      yield* Effect.flip((yield* RateLimit).take(from("198.51.100.1"), "capture"));
      const lines = yield* TestConsole.warnLines;
      assert.strictEqual(lines.length, 1);
      const entry = JSON.parse(String(lines[0]));
      assert.strictEqual(entry.level, "WARN");
      assert.strictEqual(entry.message, "rate-limited");
      assert.deepStrictEqual(entry.annotations, {
        kind: "security",
        reason: "rate-limited",
        route: "capture",
        client: "198.51.100.1",
      });
    }).pipe(Effect.provide(layerWith())),
  );

  it.effect("trusts the Cloudflare address only with the proxy secret from the config", () => {
    const headers = { "cf-connecting-ip": "203.0.113.9" };
    return Effect.gen(function* () {
      const withSecret = yield* RateLimit.pipe(Effect.provide(layerWith({ QUIRE_PROXY_SECRET: "s3cret" })));
      const without = yield* RateLimit.pipe(Effect.provide(layerWith()));
      assert.strictEqual(
        withSecret.client(from("198.51.100.7", { ...headers, [PROXY_HEADER]: "s3cret" })),
        "203.0.113.9",
      );
      assert.strictEqual(
        withSecret.client(from("198.51.100.7", { ...headers, [PROXY_HEADER]: "guess" })),
        "198.51.100.7",
      );
      assert.strictEqual(
        without.client(from("198.51.100.7", { ...headers, [PROXY_HEADER]: "s3cret" })),
        "198.51.100.7",
      );
    });
  });
});

describe("orTooMany", () => {
  it.effect("answers 429 with Retry-After and the route's headers", () =>
    Effect.gen(function* () {
      const refused = new RateLimited({ route: "mcp", client: "198.51.100.1", retryAfter: 12 });
      const response = yield* orTooMany({ "access-control-allow-origin": "*" })(Effect.fail(refused));
      assert.strictEqual(response.status, 429);
      assert.strictEqual(response.headers.get("retry-after"), "12");
      assert.strictEqual(response.headers.get("access-control-allow-origin"), "*");
      assert.deepStrictEqual(yield* Effect.promise(() => response.json()), { error: "rate-limited" });
    }),
  );

  it.effect("leaves the route's other failures alone", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Effect.flip(orTooMany()(Effect.fail("nope"))), "nope");
    }),
  );
});

describe("limitOutsideRuntime", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const CORS = { "access-control-allow-origin": "*" };

  it("refuses past the limit with Retry-After and the route's headers, and logs one security line", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const limit = limitOutsideRuntime("mcp", CORS);
    for (let i = 0; i < ROUTE_LIMITS.mcp.max; i++) assert.isNull(limit(from("198.51.100.7")));
    const refused = limit(from("198.51.100.7"));
    assert.strictEqual(refused?.status, 429);
    assert.isAbove(Number(refused?.headers.get("retry-after")), 0);
    assert.strictEqual(refused?.headers.get("access-control-allow-origin"), "*");
    assert.isNull(limit(from("198.51.100.8")));
    assert.strictEqual(warn.mock.calls.length, 1);
    const entry = JSON.parse(String(warn.mock.calls[0][0]));
    assert.strictEqual(entry.level, "WARN");
    assert.deepStrictEqual(entry.annotations, {
      kind: "security",
      reason: "rate-limited",
      route: "mcp",
      client: "198.51.100.7",
    });
  });

  it("counts a batch by its cost", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const limit = limitOutsideRuntime("mcp");
    assert.isNull(limit(from("198.51.100.9"), ROUTE_LIMITS.mcp.max - 1));
    assert.isNull(limit(from("198.51.100.9")));
    assert.strictEqual(limit(from("198.51.100.9"))?.status, 429);
  });

  it("trusts the Cloudflare address only with the proxy secret from the environment", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("QUIRE_PROXY_SECRET", "s3cret");
    const limit = limitOutsideRuntime("mcp");
    const via = (cf: string) => from("10.0.0.1", { "cf-connecting-ip": cf, [PROXY_HEADER]: "s3cret" });
    assert.isNull(limit(via("203.0.113.1"), ROUTE_LIMITS.mcp.max));
    assert.isNull(limit(via("203.0.113.2"), ROUTE_LIMITS.mcp.max));
    assert.strictEqual(limit(via("203.0.113.1"))?.status, 429);
    assert.isNull(limit(from("10.0.0.1", { "cf-connecting-ip": "203.0.113.1" })));
  });
});

describe("clientAddress", () => {
  const req = (headers: Record<string, string>) => new Request("https://quire.fyi/api/meta", { headers });

  it("trusts the Cloudflare address only with the proxy secret", () => {
    const headers = { "cf-connecting-ip": "203.0.113.9", "x-real-ip": "198.51.100.7" };
    assert.strictEqual(clientAddress(req({ ...headers, [PROXY_HEADER]: "s3cret" }), "s3cret"), "203.0.113.9");
    assert.strictEqual(clientAddress(req({ ...headers, [PROXY_HEADER]: "guess" }), "s3cret"), "198.51.100.7");
    assert.strictEqual(clientAddress(req(headers), undefined), "198.51.100.7");
  });

  it("falls back to the first forwarded address", () => {
    assert.strictEqual(clientAddress(req({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })), "198.51.100.1");
  });

  it("groups requests with no address together", () => {
    assert.strictEqual(clientAddress(req({})), "unknown");
  });
});
