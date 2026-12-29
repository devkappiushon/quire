import { assert, describe, it, vi } from "@effect/vitest";
import { Effect, Exit, Option } from "effect";
import { TestConsole } from "effect/testing";
import { Capture, runCaptureRoute } from "@/lib/capture";
import { recoverRoute, runRoute } from "@/lib/effect/runtime";
import { Net } from "@/lib/net";
import { ROUTE_LIMITS } from "@/lib/limiter";
import { orTooMany, RateLimit } from "@/lib/rateLimit";
import { runSourceRoute, Source } from "@/lib/source";

describe("recoverRoute", () => {
  it.effect("passes the route's answer through", () =>
    Effect.gen(function* () {
      const response = yield* recoverRoute("GET /ok")(Effect.succeed(new Response("ok", { status: 201 })));
      assert.strictEqual(response.status, 201);
    }),
  );

  it.effect("answers 500 and logs the cause when the route fails or dies", () =>
    Effect.gen(function* () {
      const failed = yield* recoverRoute("POST /fails")(Effect.fail("nope"));
      const died = yield* recoverRoute("POST /dies")(Effect.die(new Error("boom")));
      for (const response of [failed, died]) {
        assert.strictEqual(response.status, 500);
        assert.deepStrictEqual(yield* Effect.promise(() => response.json()), { error: "internal" });
      }
      const entries = (yield* TestConsole.errorLines).map((line) => JSON.parse(String(line)));
      assert.deepStrictEqual(
        entries.map((entry) => [entry.level, entry.message]),
        [
          ["ERROR", "POST /fails"],
          ["ERROR", "POST /dies"],
        ],
      );
      assert.include(entries[1].annotations.cause, "boom");
    }),
  );
});

describe("route runtimes", () => {
  it("runs a route on the server runtime with the network checks", async () => {
    const response = await runRoute(
      "GET /api/meta",
      Effect.gen(function* () {
        const refused = yield* Effect.exit((yield* Net).safeUrl("file:///etc/passwd"));
        return Response.json({ refused: Exit.isFailure(refused) });
      }),
    );
    assert.deepStrictEqual(await response.json(), { refused: true });
  });

  it("runs the capture routes on a runtime that adds the capture service", async () => {
    const response = await runCaptureRoute(
      "GET /api/status",
      Effect.gen(function* () {
        return Response.json({ capture: (yield* Capture).enabled });
      }),
    );
    assert.deepStrictEqual(await response.json(), { capture: false });
  });

  it("runs the source routes on a runtime that adds the source reader", async () => {
    const response = await runSourceRoute(
      "GET /api/source",
      Effect.gen(function* () {
        const { source, settled } = yield* (yield* Source).read("no/such-component");
        return Response.json({ found: Option.isSome(source), settled });
      }),
    );
    assert.deepStrictEqual(await response.json(), { found: false, settled: true });
  });

  it("shares one rate limit count between the route runtimes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const req = new Request("https://quire.fyi/api/capture", { headers: { "x-real-ip": "192.0.2.44" } });
    const take = Effect.gen(function* () {
      yield* (yield* RateLimit).take(req, "capture");
      return new Response(null, { status: 204 });
    }).pipe(orTooMany());
    for (let i = 0; i < ROUTE_LIMITS.capture.max; i++) assert.strictEqual((await runRoute("t", take)).status, 204);
    assert.strictEqual((await runCaptureRoute("t", take)).status, 429);
    assert.strictEqual((await runSourceRoute("t", take)).status, 429);
    vi.restoreAllMocks();
  });
});
