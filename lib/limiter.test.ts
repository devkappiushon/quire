import { afterEach, assert, describe, it, vi } from "vitest";
import { clientAddress, limitOutsideRuntime, PROXY_HEADER, ROUTE_LIMITS } from "./limiter";

const from = (ip: string, headers: Record<string, string> = {}) =>
  new Request("https://quire.fyi/api/meta", { headers: { "x-real-ip": ip, ...headers } });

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
