import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { ROOT } from "./shared.ts";

export class GitFailed extends Schema.TaggedError<GitFailed>()("GitFailed", {
  args: Schema.Array(Schema.String),
  message: Schema.String,
}) {}

export type Checkout = {
  readonly files: readonly string[];
  readonly rev: string;
  readonly show: (path: string) => Effect.Effect<string, GitFailed>;
};

const text = <E>(stream: Stream.Stream<Uint8Array, E>) => Stream.mkString(Stream.decodeText(stream));

export class Git extends Context.Service<
  Git,
  { readonly checkout: (repo: string) => Effect.Effect<Checkout, GitFailed> }
>()("quire/scripts/catalog/git/Git") {
  static readonly layerAt = (cacheDir: string) =>
    Layer.effect(
      Git,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const git = (args: readonly string[], cwd?: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const child = yield* spawner.spawn(ChildProcess.make("git", args, { cwd, stdin: "ignore" }));
              const [out, err, code] = yield* Effect.all([text(child.stdout), text(child.stderr), child.exitCode], {
                concurrency: "unbounded",
              });
              if (code !== 0) {
                const message = err.split("\n").find(Boolean) ?? `git exited with ${code}`;
                return yield* new GitFailed({ args, message });
              }
              return out;
            }),
          ).pipe(
            Effect.catchTag("PlatformError", (error) => Effect.fail(new GitFailed({ args, message: error.message }))),
          );

        const clone = (repo: string) =>
          Effect.gen(function* () {
            const dir = path.join(cacheDir, repo.replace("/", "__"));
            const there = yield* Effect.orElseSucceed(fs.exists(dir), () => false);
            if (!there) {
              yield* Effect.orDie(fs.makeDirectory(cacheDir, { recursive: true }));
              yield* git([
                "clone",
                "-q",
                "--depth",
                "1",
                "--filter=blob:none",
                "--no-checkout",
                `https://github.com/${repo}`,
                dir,
              ]);
            }
            return dir;
          });

        const read = (repo: string) =>
          Effect.gen(function* () {
            const dir = yield* clone(repo);
            const [listing, head] = yield* Effect.all(
              [git(["ls-tree", "-r", "--name-only", "HEAD"], dir), git(["rev-parse", "HEAD"], dir)],
              { concurrency: "unbounded" },
            );
            return {
              files: listing.split("\n").filter(Boolean),
              rev: head.trim(),
              show: (file: string) => git(["show", `HEAD:${file}`], dir),
            } satisfies Checkout;
          });

        const checkouts = yield* Cache.make({ lookup: read, capacity: 256 });
        return Git.of({ checkout: (repo) => Cache.get(checkouts, repo) });
      }),
    );

  static readonly layer = Git.layerAt(`${ROOT}.cache/catalog`);
}
