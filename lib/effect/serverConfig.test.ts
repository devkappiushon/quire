import { assert, describe, it, vi } from "@effect/vitest";
import { Effect, Option, Redacted } from "effect";
import { ServerConfig } from "@/lib/effect/serverConfig";

const read = (env: Record<string, string>) => ServerConfig.pipe(Effect.provide(ServerConfig.fromEnv(env)));

describe("ServerConfig", () => {
  it.effect("falls back to the defaults on an empty environment", () =>
    Effect.gen(function* () {
      const config = yield* read({ QUIRE_PROXY_SECRET: "" });
      assert.isTrue(Option.isNone(config.capture));
      assert.isTrue(Option.isNone(config.proxySecret));
      assert.isTrue(Option.isNone(config.adminToken));
      assert.isTrue(Option.isNone(config.githubToken));
      assert.strictEqual(config.githubRepo, "rickmff/quire");
      assert.strictEqual(config.githubBase, "main");
      assert.strictEqual(config.revision, "main");
      assert.isFalse(config.skipDnsCheck);
    }),
  );

  it.effect("reads every value and keeps the secrets redacted", () =>
    Effect.gen(function* () {
      const config = yield* read({
        QUIRE_CAPTURE_URL: "https://c.dev",
        QUIRE_CAPTURE_TOKEN: "capture-token",
        QUIRE_PROXY_SECRET: "proxy-secret",
        QUIRE_ADMIN_TOKEN: "admin-token",
        QUIRE_GITHUB_TOKEN: "github-token",
        QUIRE_GITHUB_REPO: "someone/fork",
        QUIRE_GITHUB_BASE: "next",
        VERCEL_GIT_COMMIT_SHA: "abc123",
        QUIRE_SKIP_DNS_CHECK: "1",
      });
      const capture = Option.getOrThrow(config.capture);
      assert.strictEqual(capture.url, "https://c.dev");
      assert.strictEqual(Redacted.value(capture.token), "capture-token");
      assert.notInclude(String(capture.token), "capture-token");
      assert.strictEqual(Redacted.value(Option.getOrThrow(config.proxySecret)), "proxy-secret");
      assert.strictEqual(Redacted.value(Option.getOrThrow(config.adminToken)), "admin-token");
      assert.strictEqual(Redacted.value(Option.getOrThrow(config.githubToken)), "github-token");
      assert.strictEqual(config.githubRepo, "someone/fork");
      assert.strictEqual(config.githubBase, "next");
      assert.strictEqual(config.revision, "abc123");
      assert.isTrue(config.skipDnsCheck);
    }),
  );

  it.effect("needs both the capture address and its token, and only 1 skips the DNS check", () =>
    Effect.gen(function* () {
      const config = yield* read({ QUIRE_CAPTURE_TOKEN: "t", QUIRE_SKIP_DNS_CHECK: "true" });
      assert.isTrue(Option.isNone(config.capture));
      assert.isFalse(config.skipDnsCheck);
    }),
  );

  it.effect("reads the process environment when the server layer is built", () => {
    vi.stubEnv("QUIRE_GITHUB_REPO", "someone/else");
    return ServerConfig.pipe(
      Effect.provide(ServerConfig.layer),
      Effect.map((config) => assert.strictEqual(config.githubRepo, "someone/else")),
      Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())),
    );
  });
});
