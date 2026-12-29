import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Fiber, Layer, Option } from "effect";
import { TestClock } from "effect/testing";
import type { CatalogComponent } from "@/lib/catalog/schema";
import { ServerConfig } from "@/lib/effect/serverConfig";
import { FetchFailed, Net, type Reply, Transport } from "@/lib/net";
import { Source, type SourceRead } from "@/lib/source";

const component = (over: Partial<CatalogComponent>) =>
  ({
    id: "x/c",
    title: "X",
    library: "x",
    type: "other",
    triggers: [],
    tech: [],
    docs: "",
    ...over,
  }) as CatalogComponent;

const ok = (text: string): Reply => ({ status: 200, location: null, type: "text/plain", text });
const missing: Reply = { status: 404, location: null, type: "text/plain", text: "" };

type Answer = (url: string, attempt: number) => Effect.Effect<Reply, FetchFailed>;

const setup = (c: CatalogComponent, answer: Answer, rev?: string) => {
  const sent: string[] = [];
  const transport = Layer.succeed(
    Transport,
    Transport.of({
      resolve: () => Effect.succeed(["93.184.216.34"]),
      send: (url) =>
        Effect.suspend(() => {
          sent.push(url.href);
          return answer(url.href, sent.filter((u) => u === url.href).length);
        }),
    }),
  );
  const config = ServerConfig.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))));
  const net = Net.layer.pipe(Layer.provide(Layer.mergeAll(transport, config)));
  const layer = Source.layerWith(
    (id) => (id === c.id ? c : undefined),
    () => rev,
  ).pipe(Layer.provide(net));
  const read = Effect.gen(function* () {
    return yield* (yield* Source).read(c.id);
  });
  return { sent, layer, read };
};

const files = (read: SourceRead) => Option.match(read.source, { onNone: () => [], onSome: (s) => s.files });

describe("Source", () => {
  it.effect("reads the files of a registry item with their dependencies", () => {
    const registry = {
      files: [{ path: "a.tsx", target: "components/a.tsx", content: "export {}" }, { path: "b.tsx" }],
      dependencies: ["motion"],
    };
    const { read, layer } = setup(component({ item: "https://r.dev/a.json" }), () =>
      Effect.succeed(ok(JSON.stringify(registry))),
    );
    return Effect.gen(function* () {
      const out = yield* read;
      const source = Option.getOrThrow(out.source);
      assert.strictEqual(source.from, "https://r.dev/a.json");
      assert.deepStrictEqual(source.files, [{ path: "components/a.tsx", content: "export {}" }]);
      assert.deepStrictEqual(source.dependencies, ["motion"]);
      assert.isTrue(out.settled);
    }).pipe(Effect.provide(layer));
  });

  it.effect("falls back to GitHub when the registry has no file content", () => {
    const { read, sent, layer } = setup(
      component({ item: "https://r.dev/b.json", repo: "o/r", files: ["src/a b.tsx"] }),
      (url) => Effect.succeed(ok(url.endsWith(".json") ? "{}" : "const a = 1")),
    );
    return Effect.gen(function* () {
      const out = yield* read;
      assert.strictEqual(Option.getOrThrow(out.source).from, "https://github.com/o/r");
      assert.strictEqual(sent[1], "https://raw.githubusercontent.com/o/r/HEAD/src/a%20b.tsx");
    }).pipe(Effect.provide(layer));
  });

  it.effect("reads GitHub at the pinned commit and skips the live registry", () => {
    const rev = "a".repeat(40);
    const { read, sent, layer } = setup(
      component({ item: "https://r.dev/p.json", repo: "o/r", files: ["src/a.tsx"] }),
      () => Effect.succeed(ok("const a = 1")),
      rev,
    );
    return Effect.gen(function* () {
      const out = yield* read;
      assert.strictEqual(Option.getOrThrow(out.source).from, `https://github.com/o/r/tree/${rev}`);
      assert.deepStrictEqual(sent, [`https://raw.githubusercontent.com/o/r/${rev}/src/a.tsx`]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("ignores a revision that is not a full commit hash", () => {
    const { read, layer } = setup(
      component({ repo: "o/r", files: ["a.tsx"] }),
      () => Effect.succeed(ok("const a = 1")),
      "main/../x",
    );
    return Effect.gen(function* () {
      assert.strictEqual(Option.getOrThrow((yield* read).source).from, "https://github.com/o/r");
    }).pipe(Effect.provide(layer));
  });

  it.effect("clips large files and marks them truncated", () => {
    const { read, layer } = setup(component({ repo: "o/r", files: ["a", "b", "c", "d"] }), () =>
      Effect.succeed(ok("x".repeat(50_000))),
    );
    return Effect.gen(function* () {
      const out = files(yield* read);
      assert.deepInclude(out[0], { truncated: true });
      assert.isAtMost(
        out.reduce((n, f) => n + f.content.length, 0),
        120_000,
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect("reads the files of a component at the same time, in their order", () => {
    let open = 0;
    let most = 0;
    const { read, layer } = setup(component({ repo: "o/r", files: ["a", "b", "c", "d"] }), (url) =>
      Effect.gen(function* () {
        open++;
        most = Math.max(most, open);
        yield* Effect.sleep("100 millis");
        open--;
        return ok(url.slice(-1));
      }),
    );
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(read);
      yield* TestClock.adjust("100 millis");
      const out = yield* Fiber.join(fiber);
      assert.strictEqual(most, 4);
      assert.deepStrictEqual(
        files(out).map((f) => f.content),
        ["a", "b", "c", "d"],
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect("asks once when the same component is read twice at once", () => {
    const { read, sent, layer } = setup(component({ repo: "o/r", files: ["a", "b"] }), () =>
      Effect.as(Effect.sleep("50 millis"), ok("x")),
    );
    return Effect.gen(function* () {
      const both = yield* Effect.forkChild(Effect.all([read, read], { concurrency: "unbounded" }));
      yield* TestClock.adjust("50 millis");
      const [first, second] = yield* Fiber.join(both);
      assert.deepStrictEqual(first, second);
      assert.strictEqual(sent.length, 2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("tries a file once more after a server error", () => {
    const { read, sent, layer } = setup(component({ repo: "o/r", files: ["a"] }), (_, attempt) =>
      Effect.succeed(attempt === 1 ? { ...missing, status: 503 } : ok("const a = 1")),
    );
    return Effect.gen(function* () {
      const out = yield* read;
      assert.deepStrictEqual(files(out), [{ path: "a", content: "const a = 1" }]);
      assert.isTrue(out.settled);
      assert.strictEqual(sent.length, 2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps the answer for an hour, even when there is none", () => {
    const { read, sent, layer } = setup(component({ item: "https://r.dev/c.json" }), () => Effect.succeed(missing));
    return Effect.gen(function* () {
      assert.isTrue(Option.isNone((yield* read).source));
      yield* TestClock.adjust("59 minutes");
      assert.isTrue(Option.isNone((yield* read).source));
      assert.strictEqual(sent.length, 1);
      yield* TestClock.adjust("2 minutes");
      yield* read;
      assert.strictEqual(sent.length, 2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a read that failed on the network for a minute only", () => {
    const { read, sent, layer } = setup(component({ repo: "o/r", files: ["a"] }), (url) =>
      Effect.fail(new FetchFailed({ url, reason: "network" })),
    );
    return Effect.gen(function* () {
      const first = yield* read;
      assert.isTrue(Option.isNone(first.source));
      assert.isFalse(first.settled);
      assert.strictEqual(sent.length, 2);
      yield* read;
      assert.strictEqual(sent.length, 2);
      yield* TestClock.adjust("61 seconds");
      yield* read;
      assert.strictEqual(sent.length, 4);
    }).pipe(Effect.provide(layer));
  });
});
