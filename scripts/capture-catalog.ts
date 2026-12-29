import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import type { Catalog, CatalogComponent } from "../lib/catalog/schema.ts";
import { readJson } from "./catalog/build.ts";
import { ROOT } from "./catalog/shared.ts";

const DATA = "lib/catalog/data.json";
const OUT = "lib/catalog/captures.json";
const FAILED = "lib/catalog/no-preview.json";

class CaptureFailed extends Schema.TaggedError<CaptureFailed>()("CaptureFailed", { message: Schema.String }) {}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "item";

const request = (url: string, init: RequestInit, timeout: "30 seconds" | "120 seconds") =>
  Effect.tryPromise({
    try: (signal) => fetch(url, { ...init, signal }),
    catch: (cause) => new CaptureFailed({ message: cause instanceof Error ? cause.message : String(cause) }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () => Effect.fail(new CaptureFailed({ message: `no answer from ${url} in ${timeout}` })),
    }),
  );

const envToken = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* Effect.option(fs.readFileString(path.join(ROOT, "capture/.env")));
  return Option.getOrUndefined(text)?.match(/^\s*CAPTURE_TOKEN\s*=\s*["']?([^"'\r\n]+)/m)?.[1];
});

type Options = {
  readonly library: Option.Option<string>;
  readonly limit: Option.Option<number>;
  readonly parallel: number;
  readonly retry: boolean;
};

const captureAll = Effect.fnUntraced(function* (o: Options) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = (process.env.QUIRE_CAPTURE_URL || "http://localhost:8080").replace(/\/$/, "");
  const token = process.env.QUIRE_CAPTURE_TOKEN || (yield* envToken);
  if (!token) return yield* new CaptureFailed({ message: "Set QUIRE_CAPTURE_TOKEN, or CAPTURE_TOKEN in capture/.env" });

  const catalog = yield* readJson<Catalog>(DATA, { version: 1, generatedAt: "", libraries: [], components: [] });
  const shots = yield* readJson<Record<string, { image?: string }>>(OUT, {});
  const failed = yield* readJson<Record<string, string>>(FAILED, {});
  const only = Option.getOrUndefined(o.library);
  if (o.retry) for (const id of Object.keys(failed)) if (!only || id.startsWith(`${only}/`)) delete failed[id];

  const todo = catalog.components
    .filter((c) => !c.preview && !shots[c.id]?.image && !failed[c.id] && (!only || c.library === only))
    .slice(
      0,
      Option.getOrElse(o.limit, () => Infinity),
    );
  yield* Console.log(`${todo.length} to capture with ${base}`);

  const save = Effect.suspend(() =>
    Effect.all([
      fs.writeFileString(path.join(ROOT, OUT), JSON.stringify(shots, null, 1)),
      fs.writeFileString(path.join(ROOT, FAILED), JSON.stringify(failed, null, 1)),
    ]),
  );

  const captureOne = Effect.fnUntraced(function* (c: CatalogComponent) {
    const name = `previews/${slug(c.library)}/${slug(c.name)}.webp`;
    const r = yield* request(
      `${base}/capture`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ url: c.docs, width: 800 }),
      },
      "120 seconds",
    );
    const body: { image?: string; error?: string } = yield* Effect.promise(() => r.json().catch(() => ({})));
    if (!r.ok || !body.image) return yield* new CaptureFailed({ message: body.error || `capture ${r.status}` });
    const image = yield* request(body.image, {}, "30 seconds");
    if (!image.ok) return yield* new CaptureFailed({ message: `download ${image.status}` });
    const bytes = new Uint8Array(yield* Effect.promise(() => image.arrayBuffer()));
    const file = path.join(ROOT, "public", name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFile(file, bytes);
    return `/${name}`;
  });

  let done = 0;
  yield* Effect.forEach(
    todo,
    (c) =>
      captureOne(c).pipe(
        Effect.matchEffect({
          onSuccess: (image) =>
            Effect.sync(() => {
              shots[c.id] = { image };
            }),
          onFailure: (error) => {
            failed[c.id] = error.message.slice(0, 160);
            return Console.warn(`${c.id}: ${failed[c.id]}`);
          },
        }),
        Effect.andThen(
          Effect.suspend(() => (++done % 10 === 0 ? Effect.andThen(save, Console.log(`${done} done`)) : Effect.void)),
        ),
      ),
    { concurrency: o.parallel, discard: true },
  );
  yield* save;

  for (const c of catalog.components) {
    const s = shots[c.id];
    if (s?.image && !c.preview) c.preview = s.image;
  }
  yield* fs.writeFileString(path.join(ROOT, DATA), JSON.stringify(catalog));
  const missing = catalog.components.filter((c) => !c.preview).length;
  yield* Console.log(
    `${Object.keys(shots).length} captures saved. ${Object.keys(failed).length} failed (${FAILED}). ${missing} components still without a preview.`,
  );
});

const command = Command.make(
  "capture-catalog",
  {
    library: Flag.String("library").pipe(Flag.withDescription("Capture only this library"), Flag.optional),
    limit: Flag.Int("limit").pipe(Flag.withDescription("Capture at most this many components"), Flag.optional),
    parallel: Flag.Int("parallel").pipe(Flag.withDescription("Captures at the same time"), Flag.withDefault(3)),
    retry: Flag.Boolean("retry").pipe(
      Flag.withDescription("Try again the components that failed before"),
      Flag.withDefault(false),
    ),
  },
  (o) =>
    captureAll(o).pipe(
      Effect.catchTag("CaptureFailed", (e) =>
        Effect.andThen(
          Console.error(e.message),
          Effect.sync(() => {
            process.exitCode = 1;
          }),
        ),
      ),
    ),
).pipe(
  Command.withDescription("Captures a preview for each catalog component that has none, with the capture service"),
);

Command.run(command, { version: "1" }).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain);
