import "server-only";
import { Cache, Context, Duration, Effect, Exit, Layer, ManagedRuntime, Option, Semaphore } from "effect";
import { logWarning } from "@/lib/effect/log";
import { memoMap, routeRunner, ServerLayer } from "@/lib/effect/runtime";
import { componentById, libraryRev } from "./catalog";
import type { CatalogComponent } from "./catalog/schema";
import { registrySourceFromJson } from "./catalog/registry";
import { type FetchFailed, Net, type Page } from "./net";

export type SourceFile = { path: string; content: string; truncated?: boolean };
export type SourceResult = {
  from: string;
  files: SourceFile[];
  dependencies?: readonly string[];
  registryDependencies?: readonly string[];
};
export type SourceRead = { readonly source: Option.Option<SourceResult>; readonly settled: boolean };

const MAX_FILE = 40_000;
const MAX_TOTAL = 120_000;
const MAX_FILES = 6;
const MAX_PARALLEL = 16;
const TIMEOUT = 8000;
const KEEP = Duration.hours(1);
const RETRY_AFTER = Duration.minutes(1);
const CAPACITY = 500;
const REV = /^[0-9a-f]{40}$/;

const passing = (error: FetchFailed) =>
  error.reason === "network" || error.reason === "body" || (error.reason === "status" && (error.status ?? 0) >= 500);

const mayPass = (error: FetchFailed) => passing(error) || error.reason === "timeout" || error.status === 429;

function clip(files: SourceFile[]) {
  let total = 0;
  return files
    .filter((f) => f.content)
    .map((f) => {
      const room = Math.max(0, Math.min(MAX_FILE, MAX_TOTAL - total));
      total += Math.min(f.content.length, room);
      return f.content.length > room ? { ...f, content: f.content.slice(0, room), truncated: true } : f;
    })
    .filter((f) => f.content.length);
}

const rawUrl = (repo: string, at: string, path: string) =>
  `https://raw.githubusercontent.com/${repo}/${at}/${path.split("/").map(encodeURIComponent).join("/")}`;

const nothing: SourceRead = { source: Option.none(), settled: true };

export class Source extends Context.Service<Source, { read(id: string): Effect.Effect<SourceRead> }>()(
  "quire/lib/source/Source",
) {
  static readonly layerWith = (
    find: (id: string) => CatalogComponent | undefined,
    revOf: (c: CatalogComponent) => string | undefined,
  ) =>
    Layer.effect(
      Source,
      Effect.gen(function* () {
        const net = yield* Net;
        const gate = yield* Semaphore.make(MAX_PARALLEL);

        const get = (url: string, accept: string) =>
          gate.withPermit(net.fetchText(url, { accept, timeout: TIMEOUT })).pipe(
            Effect.retry({ times: 1, while: passing }),
            Effect.map((page) => ({ page: Option.some<Page>(page), settled: true })),
            Effect.catch((error) =>
              Effect.as(
                mayPass(error)
                  ? logWarning("source fetch failed", { url, reason: error.reason, status: error.status })
                  : Effect.void,
                { page: Option.none<Page>(), settled: !mayPass(error) },
              ),
            ),
          );

        const fromRegistry = (url: string) =>
          Effect.map(get(url, "application/json"), ({ page, settled }): SourceRead => {
            const item = Option.isSome(page) ? registrySourceFromJson(page.value.text) : undefined;
            const files: SourceFile[] = (item?.files ?? []).flatMap((f) =>
              typeof f === "object" && f.content !== undefined
                ? [{ path: f.target || f.path || "", content: f.content }]
                : [],
            );
            if (!item || !files.length) return { source: Option.none(), settled };
            return {
              settled,
              source: Option.some({
                from: url,
                files: clip(files),
                dependencies: item.dependencies,
                registryDependencies: item.registryDependencies,
              }),
            };
          });

        const fromGitHub = (repo: string, paths: readonly string[], rev?: string) =>
          Effect.forEach(
            paths.slice(0, MAX_FILES),
            (path) => Effect.map(get(rawUrl(repo, rev ?? "HEAD", path), "text/plain"), (read) => ({ ...read, path })),
            { concurrency: "unbounded" },
          ).pipe(
            Effect.map((reads): SourceRead => {
              const files = reads.flatMap((r) =>
                Option.isSome(r.page) ? [{ path: r.path, content: r.page.value.text }] : [],
              );
              const from = rev ? `https://github.com/${repo}/tree/${rev}` : `https://github.com/${repo}`;
              return {
                source: files.length ? Option.some({ from, files: clip(files) }) : Option.none(),
                settled: reads.every((r) => r.settled),
              };
            }),
          );

        const lookup = Effect.fnUntraced(function* (id: string) {
          const c = find(id);
          if (!c) return nothing;
          const rev = revOf(c);
          if (rev && REV.test(rev) && c.repo && c.files?.length) return yield* fromGitHub(c.repo, c.files, rev);
          const registry = c.item && /^https:\/\//.test(c.item) ? yield* fromRegistry(c.item) : nothing;
          if (Option.isSome(registry.source) || !c.repo || !c.files?.length) return registry;
          const github = yield* fromGitHub(c.repo, c.files);
          return { source: github.source, settled: registry.settled && github.settled };
        });

        const cache = yield* Cache.makeWith(lookup, {
          capacity: CAPACITY,
          timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value.settled ? KEEP : RETRY_AFTER),
        });

        return Source.of({ read: (id) => Cache.get(cache, id) });
      }),
    );

  static readonly layer = Source.layerWith(componentById, libraryRev);
}

export const sourceRuntime = ManagedRuntime.make(
  Layer.mergeAll(ServerLayer, Source.layer.pipe(Layer.provide(ServerLayer))),
  { memoMap },
);

export const runSourceRoute = routeRunner(sourceRuntime);

export const readSource = (id: string) =>
  sourceRuntime.runPromise(
    Effect.gen(function* () {
      return yield* (yield* Source).read(id);
    }),
  );
