import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock, TestConsole } from "effect/testing";
import { logError, logWarning } from "@/lib/effect/log";

describe("log", () => {
  it.effect("writes one JSON line per entry, warnings with console.warn and errors with console.error", () =>
    Effect.gen(function* () {
      yield* TestClock.adjust("2 seconds");
      yield* logWarning("rate-limited", { kind: "security", route: "mcp" });
      yield* logError("client error", { kind: "client-error", message: "x is undefined" });
      const [warning] = (yield* TestConsole.warnLines).map((line) => JSON.parse(String(line)));
      const [error] = (yield* TestConsole.errorLines).map((line) => JSON.parse(String(line)));
      assert.deepStrictEqual(warning, {
        message: "rate-limited",
        level: "WARN",
        timestamp: "1970-01-01T00:00:02.000Z",
        annotations: { kind: "security", route: "mcp" },
      });
      assert.strictEqual(error.level, "ERROR");
      assert.strictEqual(error.message, "client error");
      assert.deepStrictEqual(error.annotations, { kind: "client-error", message: "x is undefined" });
    }),
  );
});
