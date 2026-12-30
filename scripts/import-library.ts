import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { Catalog } from "../lib/catalog/schema.ts";
import { buildCatalog, readJson } from "./catalog/build.ts";
import { Git } from "./catalog/git.ts";
import { LICENSES, NOTICES, writeNotices } from "./catalog/notices.ts";
import { ROOT } from "./catalog/shared.ts";
import { IMPORTED, readImported, type Imported } from "./catalog/sources.ts";
import {
  COMPONENT_TYPES,
  type DirectoryEntry,
  demoStyle,
  docsLayout,
  libraryName,
  findInDirectory,
  firstSentence,
  pickRegistry,
  hostedRegistry,
  registryCandidates,
  repoFromHtml,
  slug,
} from "./import/discover.ts";
import { judgeLicense, licenseFiles } from "./import/license.ts";

const LIBS = "stage/libs.json";
const SHOTS = "lib/catalog/stage.json";
const DATA = "lib/catalog/data.json";
const DIRECTORY = "https://raw.githubusercontent.com/shadcn-ui/ui/HEAD/apps/v4/registry/directory.json";
const STEPS = ["discover", "catalog", "stage", "record", "publish", "summary"] as const;
type Step = (typeof STEPS)[number];

class Usage extends Schema.TaggedError<Usage>()("Usage", { message: Schema.String }) {}
class Stop extends Schema.TaggedError<Stop>()("Stop", { message: Schema.String }) {}

const stop = (message: string) => Effect.fail(new Stop({ message }));
const log = (step: string, message: string) => Console.log(`[${step}] ${message}`);

const fetchText = (url: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const r = await fetch(url, { signal });
      return r.ok ? await r.text() : undefined;
    },
    catch: () => undefined,
  }).pipe(
    Effect.timeout("15 seconds"),
    Effect.orElseSucceed(() => undefined),
  );

const parse = <T>(text: string, what: string) =>
  Effect.try({ try: () => JSON.parse(text) as T, catch: () => new Stop({ message: `${what} is not JSON.` }) });

const writeJson = Effect.fnUntraced(function* (file: string, value: unknown) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const full = path.join(ROOT, file);
  const text = yield* Effect.promise(async () => {
    const prettier = await import("prettier");
    const options = await prettier.resolveConfig(full);
    return prettier.format(JSON.stringify(value, null, 2) + "\n", { ...options, filepath: full });
  });
  yield* fs.writeFileString(full, text);
});

type Options = {
  readonly input: Option.Option<string>;
  readonly repo: Option.Option<string>;
  readonly id: Option.Option<string>;
  readonly name: Option.Option<string>;
  readonly blurb: Option.Option<string>;
  readonly docs: Option.Option<string>;
  readonly registry: Option.Option<string>;
  readonly install: Option.Option<string>;
  readonly fullTitles: boolean;
  readonly keepPaths: boolean;
  readonly from: Step;
  readonly until: Step;
  readonly port: number;
  readonly only: Option.Option<string>;
};

const discover = Effect.fnUntraced(function* (o: Options) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* Git;
  const input = Option.getOrUndefined(o.input);

  const listedText = yield* fetchText(DIRECTORY);
  const directory = yield* parse<DirectoryEntry[]>(listedText ?? "[]", "The shadcn directory");
  const listed = input ? findInDirectory(directory, input) : undefined;
  const homepage = listed?.homepage ?? (input && /^https?:/.test(input) ? input : undefined);
  yield* log("discover", listed ? `listed in the shadcn directory as ${listed.name}` : "not in the shadcn directory");

  let repo = Option.getOrUndefined(o.repo);
  if (!repo && homepage) {
    const html = yield* fetchText(homepage);
    if (!html) return yield* stop(`could not load ${homepage}. Check the URL, or pass --repo owner/name.`);
    repo = repoFromHtml(html);
    if (!repo) return yield* stop(`${homepage} links to no GitHub repository. Pass --repo owner/name.`);
  }
  if (!repo) return yield* stop("no site and no repository. Pass a site URL or --repo owner/name.");
  yield* log("discover", `repository ${repo}`);

  const tree = yield* git.checkout(repo);
  const licenseFile = licenseFiles(tree.files)[0];
  const hosted = Option.getOrUndefined(o.registry);
  const wanted = [...new Set([licenseFile, "package.json", ...(hosted ? [] : registryCandidates(tree.files))])];
  const texts = new Map<string, string>();
  yield* Effect.forEach(
    wanted.filter((p): p is string => Boolean(p)),
    (p) => Effect.map(Effect.option(tree.show(p)), (text) => Option.map(text, (t) => texts.set(p, t))),
    { concurrency: 8, discard: true },
  );

  const declared = yield* Effect.orElseSucceed(
    Effect.try(() => JSON.parse(texts.get("package.json") ?? "{}").license as string | undefined),
    () => undefined,
  );
  const license = judgeLicense(licenseFile && texts.get(licenseFile), licenseFile, declared);
  if (!license.ok) return yield* stop(`license refused: ${license.reason}.`);
  yield* log("discover", `license ${license.spdx} (${licenseFile})`);

  const hostedText = hosted ? yield* Effect.option(fs.readFileString(path.join(ROOT, hosted))) : Option.none();
  if (hosted && Option.isNone(hostedText)) return yield* stop(`${hosted} does not exist.`);
  const registry = hosted
    ? hostedRegistry(hosted, Option.getOrThrow(hostedText))
    : pickRegistry(tree.files, (p) => texts.get(p) ?? "");
  if (!registry)
    return yield* stop(
      hosted
        ? `${hosted} lists no free components.`
        : "no shadcn registry.json that lists components in the repository. Save the site's /r/registry.json under scripts/catalog/registries/ and pass --registry.",
    );
  yield* log(
    "discover",
    `registry ${registry.path}: ${registry.count} components, ${registry.built ? "built items" : "source only"}`,
  );

  const scope = listed?.name.replace(/^@/, "");
  const id = Option.getOrUndefined(o.id) ?? slug(scope ?? repo.split("/")[1]);
  const site = (homepage ?? `https://github.com/${repo}`).replace(/\/$/, "");
  const names = registry.items.filter((i) => COMPONENT_TYPES.has(i.type ?? "")).map((i) => i.name);
  const docs = Option.match(o.docs, {
    onSome: (template) => ({ template, guessed: false }) as ReturnType<typeof docsLayout>,
    onNone: () => docsLayout(tree.files, site, names),
  });
  if (docs.guessed) yield* log("discover", `docs URL guessed as ${docs.template}; pass --docs to fix it`);
  const style = demoStyle(registry.items);
  const install = Option.getOrUndefined(o.install);

  const entry: Imported = {
    id,
    name:
      Option.getOrUndefined(o.name) ??
      libraryName(hosted ? Option.getOrUndefined(hostedText) : texts.get(registry.path)) ??
      id,
    url: site,
    blurb: Option.getOrUndefined(o.blurb) ?? (firstSentence(listed?.description) || `Components from ${repo}.`),
    repo,
    path: registry.path,
    ...(hosted ? { registry: hosted } : {}),
    ...(o.fullTitles ? { fullTitles: true } : {}),
    docs: docs.template,
    ...("pages" in docs && docs.pages ? { docsPages: docs.pages } : {}),
    item: listed?.url,
    scope,
    ...(install ? { install } : {}),
    license: license.spdx,
  };
  const imported = (yield* readImported).filter((i) => i.id !== id);
  yield* writeJson(IMPORTED, [...imported, entry]);

  const libs = yield* readJson<Record<string, unknown>>(LIBS, {});
  libs[id] = hosted
    ? { repo, index: hosted, roots: [""], demos: style, ...(o.keepPaths ? { keepPaths: true } : {}) }
    : {
        repo,
        dir: registry.dir,
        roots: [registry.root],
        demos: style,
        keepPaths: true,
        examples: style === "suffix",
      };
  yield* writeJson(LIBS, libs);
  yield* fs.makeDirectory(path.join(ROOT, LICENSES), { recursive: true });
  yield* fs.writeFileString(path.join(ROOT, LICENSES, `${id}.txt`), `${texts.get(license.file)?.trim()}\n`);
  yield* Effect.sync(() => writeNotices(ROOT));
  yield* log("discover", `wrote ${id} to ${IMPORTED} and ${LIBS}, and its licence to ${NOTICES}`);
  const out = path.join(ROOT, "stage", "out");
  yield* fs.makeDirectory(out, { recursive: true });
  yield* fs.writeFileString(
    path.join(out, "discover.json"),
    JSON.stringify({ ...entry, components: registry.count, docsGuessed: docs.guessed }, null, 1),
  );
  return id;
});

const run = Effect.fnUntraced(function* (step: string, cmd: string, args: readonly string[], cwd = ROOT) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* log(step, [cmd, ...args].join(" "));
  const code = yield* spawner.exitCode(
    ChildProcess.make(cmd, args, { cwd, stdin: "ignore", stdout: "inherit", stderr: "inherit" }),
  );
  if (code !== 0) return yield* stop(`${step} failed (${cmd} exited with ${code}).`);
});

const waitFor = (url: string) =>
  fetchText(url).pipe(
    Effect.filterOrFail(
      (page) => page !== undefined,
      () => new Stop({ message: `the stage server did not answer at ${url}.` }),
    ),
    Effect.retry(Schedule.spaced("1 second")),
    Effect.timeoutOrElse({ duration: "2 minutes", orElse: () => stop(`the stage server did not answer at ${url}.`) }),
  );

const record = Effect.fnUntraced(function* (id: string, port: number, only: readonly string[]) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const path = yield* Path.Path;
  const url = `http://localhost:${port}/`;
  if (yield* fetchText(url))
    return yield* stop(
      `port ${port} is already in use, maybe by a stage server left from an earlier run. Stop it or pass --port.`,
    );
  yield* log("record", `starting the stage on port ${port}`);
  yield* Effect.scoped(
    Effect.gen(function* () {
      yield* spawner.spawn(
        ChildProcess.make("npx", ["vite", "--logLevel", "warn"], {
          cwd: path.join(ROOT, "stage", `app-${id}`),
          env: { PORT: String(port) },
          extendEnv: true,
          stdin: "ignore",
          stdout: "inherit",
          stderr: "inherit",
          shell: process.platform === "win32",
        }),
      );
      yield* waitFor(url);
      yield* run("record", "node", ["capture.mjs", id, String(port), `out/${id}`, ...only], path.join(ROOT, "stage"));
    }),
  );
});

type Report = Record<string, { error?: string; errs?: string[]; skip?: string }>;

const summary = Effect.fnUntraced(function* (id: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const data = yield* readJson<Catalog>(DATA, { version: 1, generatedAt: "", libraries: [], components: [] });
  const shots = yield* readJson<Record<string, { image?: string; live?: unknown }>>(SHOTS, {});
  const report = yield* readJson<Report>(`stage/out/${id}/report.json`, {});
  const demos = yield* readJson<{ name: string; demo: string | null }[]>(`stage/app-${id}/demos.json`, []);
  const rows = data.components
    .filter((c) => c.library === id)
    .map((c) => {
      const s = shots[c.id];
      const problems = [
        !demos.find((d) => d.name === c.name)?.demo && "no demo",
        ...["dark"].flatMap((t) => [report[`${c.name}|${t}`]?.error, ...(report[`${c.name}|${t}`]?.errs ?? [])]),
      ].filter((p): p is string => Boolean(p));
      return {
        id: c.id,
        title: c.title,
        image: Boolean(s?.image),
        live: Boolean(s?.live),
        problems: [...new Set(problems)],
      };
    });
  const review = rows.filter((r) => !r.image || r.problems.length);
  const result = {
    library: id,
    components: rows.length,
    withImage: rows.filter((r) => r.image).length,
    withLive: rows.filter((r) => r.live).length,
    review,
  };
  const out = path.join(ROOT, "stage", "out", id);
  yield* fs.makeDirectory(out, { recursive: true });
  yield* fs.writeFileString(path.join(out, "summary.json"), JSON.stringify(result, null, 1));
  const md = [
    `# ${id}`,
    "",
    `- ${result.components} components`,
    `- ${result.withImage} with light and dark images`,
    `- ${result.withLive} with a live demo`,
    "",
    review.length ? "## To review" : "Nothing to review.",
    "",
    ...review.map((r) => `- \`${r.id}\`: ${r.image ? "" : "no preview. "}${r.problems.join("; ")}`),
    "",
  ].join("\n");
  yield* fs.writeFileString(path.join(out, "summary.md"), md);
  yield* Console.log("\n" + md);
  yield* log("summary", `wrote stage/out/${id}/summary.md`);
});

const importLibrary = Effect.fnUntraced(function* (o: Options) {
  const path = yield* Path.Path;
  const stage = path.join(ROOT, "stage");
  if (STEPS.indexOf(o.from) > STEPS.indexOf(o.until))
    return yield* new Usage({ message: `--from ${o.from} comes after --until ${o.until}.` });
  if (Option.isNone(o.input) && Option.isNone(o.repo) && Option.isNone(o.id))
    return yield* new Usage({
      message: "Pass a site URL or @scope, or --repo owner/name, or --id when starting after discover. See --help.",
    });
  const runs = (s: Step) => STEPS.indexOf(s) >= STEPS.indexOf(o.from) && STEPS.indexOf(s) <= STEPS.indexOf(o.until);

  let id = Option.getOrElse(o.id, () => "");
  if (runs("discover")) id = yield* discover(o);
  if (!id) return yield* stop("pass --id when starting after the discover step.");
  if (runs("catalog")) {
    yield* log("catalog", `build-catalog ${id}`);
    yield* buildCatalog([id]);
  }
  if (runs("stage")) {
    yield* run("stage", "sh", ["setup.sh", id], stage);
    yield* run("stage", "bash", ["build.sh", "..", id], stage);
  }
  const only = Option.match(o.only, { onNone: () => [], onSome: (list) => list.split(",").filter(Boolean) });
  if (runs("record")) yield* record(id, o.port, only);
  if (runs("publish")) yield* run("publish", "node", ["publish.mjs", "..", id], stage);
  if (runs("summary")) yield* summary(id);
});

const text = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const stopped = (message: string) =>
  Effect.andThen(
    Console.error(`\nStopped: ${message}`),
    Effect.sync(() => {
      process.exitCode = 2;
    }),
  );

const command = Command.make(
  "import",
  {
    input: Argument.String("site").pipe(
      Argument.withDescription("The library's site URL, or its @scope in the shadcn directory"),
      Argument.optional,
    ),
    repo: text("repo", "GitHub repository, owner/name, when the site does not link to it"),
    id: text("id", "Catalog id of the library; needed when starting after discover"),
    name: text("name", "Library name"),
    blurb: text("blurb", "One line about the library"),
    docs: text("docs", "Docs URL template, e.g. https://site/docs/{name}"),
    registry: text("registry", "A saved registry.json under scripts/catalog/registries/"),
    install: text("install", "Install command template, e.g. npx tool add {name}"),
    fullTitles: Flag.Boolean("full-titles").pipe(
      Flag.withDescription("Build titles from names when the registry gives one-word titles"),
      Flag.withDefault(false),
    ),
    keepPaths: Flag.Boolean("keep-paths").pipe(
      Flag.withDescription("Keep the registry's file paths on the stage"),
      Flag.withDefault(false),
    ),
    from: Flag.Literals("from", STEPS).pipe(Flag.withDescription("First step to run"), Flag.withDefault("discover")),
    until: Flag.Literals("until", STEPS).pipe(Flag.withDescription("Last step to run"), Flag.withDefault("summary")),
    port: Flag.Int("port").pipe(Flag.withDescription("Port of the stage server"), Flag.withDefault(5190)),
    only: text("only", "Record only these components, comma separated"),
  },
  (o) =>
    importLibrary(o).pipe(
      Effect.catchTags({
        Usage: (e) =>
          Effect.andThen(
            Console.error(e.message),
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        Stop: (e) => stopped(e.message),
        BuildFailed: (e) => stopped(e.message),
        GitFailed: (e) =>
          stopped(
            `git ${[e.args[0], ...e.args.filter((a) => a.startsWith("https://"))].join(" ")} failed: ${e.message}`,
          ),
      }),
    ),
).pipe(Command.withDescription("Imports a shadcn-registry library into the Quire catalog"));

Command.run(command, { version: "1" }).pipe(
  Effect.provide(Git.layer.pipe(Layer.provideMerge(BunServices.layer))),
  BunRuntime.runMain,
);
