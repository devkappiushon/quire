import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Layer, Logger, Option } from "effect";
import { TestConsole } from "effect/testing";
import { Capture, runCaptureRoute } from "@/lib/capture";
import { LoggerLayer, recoverRoute, runRoute } from "@/lib/effect/runtime";
import { Net } from "@/lib/net";
import { runSourceRoute, Source } from "@/lib/source";

const collect = () => {
  const lines: Array<{ level: string; message: unknown }> = [];
  const layer = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      lines.push({ level: logLevel, message });
    }),
  ]);
  return { lines, layer };
};

describe("recoverRoute", () => {
  it.effect("passes the route's answer through", () =>
    Effect.gen(function* () {
      const response = yield* recoverRoute("GET /ok")(Effect.succeed(new Response("ok", { status: 201 })));
      assert.strictEqual(response.status, 201);
    }),
  );

  it.effect("answers 500 and logs the cause when the route fails or dies", () => {
    const { lines, layer } = collect();
    return Effect.gen(function* () {
      const failed = yield* recoverRoute("POST /fails")(Effect.fail("nope"));
      const died = yield* recoverRoute("POST /dies")(Effect.die(new Error("boom")));
      for (const response of [failed, died]) {
        assert.strictEqual(response.status, 500);
        assert.deepStrictEqual(yield* Effect.promise(() => response.json()), { error: "internal" });
      }
      assert.deepStrictEqual(
        lines.map((line) => line.level),
        ["Error", "Error"],
      );
      assert.include(JSON.stringify(lines[1].message), "boom");
    }).pipe(Effect.provide(layer));
  });
});

describe("LoggerLayer", () => {
  it.effect("writes one JSON line per entry in production, errors to stderr", () => {
    const production = LoggerLayer.pipe(
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { NODE_ENV: "production" } }))),
    );
    return Effect.gen(function* () {
      yield* Effect.logError("client error").pipe(Effect.annotateLogs({ kind: "client-error" }));
      yield* Effect.logInfo("served");
      const errors = yield* TestConsole.errorLines;
      assert.strictEqual(errors.length, 1);
      const entry = JSON.parse(String(errors[0]));
      assert.strictEqual(entry.level, "ERROR");
      assert.deepStrictEqual(entry.message, "client error");
      assert.deepStrictEqual(entry.annotations, { kind: "client-error" });
      assert.strictEqual((yield* TestConsole.infoLines).length, 1);
    }).pipe(Effect.provide(production));
  });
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
});
