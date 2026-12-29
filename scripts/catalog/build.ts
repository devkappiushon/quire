import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { classify, OTHER, TYPES } from "../../lib/types.ts";
import { techFrom, triggersFor } from "../../lib/motion.ts";
import { Catalog, type CatalogComponent, type CatalogLibrary } from "../../lib/catalog/schema.ts";
import type { Registry, RegistryItem } from "../../lib/catalog/registry.ts";
import { dedupe } from "./dedupe.ts";
import { Git, type Checkout } from "./git.ts";
import { BuildFailed, ROOT } from "./shared.ts";
import { loadSources, type Source } from "./sources.ts";

const OUT = "lib/catalog/data.json";
const STAGE = "lib/catalog/stage.json";
const CAPTURES = "lib/catalog/captures.json";
const CONCURRENCY = 6;

const COMPONENT_TYPES = new Set(["registry:ui", "registry:component", "registry:block", undefined]);
const SKIP = /^(index|utils?|style|theme|demo|example)$|-(demo|example)(-\d+)?$/i;

const titleCase = (s: string) =>
  s
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\b(Ui|Ai|Otp|Toc|Faq|Cta|Css|Svg|Gl|3d)\b/g, (w) => w.toUpperCase());

const filePaths = (i: RegistryItem) =>
  (i.files ?? []).map((f) => (typeof f === "string" ? f : f.path)).filter((p): p is string => Boolean(p));
const fileTargets = (i: RegistryItem) =>
  (i.files ?? []).map((f) => (typeof f === "string" ? undefined : f.target?.replace(/^~\//, "")));

function entry(
  src: Source,
  raw: {
    name: string;
    title?: string;
    description?: string;
    category?: string;
    type?: string;
    dependencies?: readonly string[];
    files?: string[];
    docs?: string;
    kind?: string;
  },
): CatalogComponent {
  const deps = (raw.dependencies ?? []).map((d) => d.replace(/(?<=.)@[^/]*$/, ""));
  const partial = src.fullTitles && /^\S+$/.test(raw.title ?? "") && raw.name.includes("-");
  let title = raw.title && !partial && !/^[a-z0-9-]+$/.test(raw.title) ? raw.title : titleCase(raw.name);
  if (/^[A-Z][a-z]+[A-Z][A-Za-z0-9]*$/.test(title)) title = title.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const text = { title, name: raw.name, category: raw.category, description: raw.description };
  return {
    id: `${src.id}/${raw.name}`,
    library: src.id,
    name: raw.name,
    title,
    description: raw.description?.trim() || undefined,
    category: raw.category,
    type: [...TYPES, OTHER].some((t) => t.id === raw.kind) ? raw.kind! : classify(text),
    triggers: triggersFor(text),
    tech: techFrom(deps),
    dependencies: deps.length ? deps : undefined,
    docs: raw.docs ?? src.docs(raw.name, raw.category, raw.type),
    item: src.item?.(raw.name),
    install: src.install?.(raw.name),
    repo: src.repo,
    files: raw.files?.length ? raw.files : undefined,
  };
}

const MEDIA_DIR = /(^|\/)(og|covers?|previews?|thumbs?|thumbnails|screenshots?|posters?)(\/|$)/i;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function mediaIndex(files: readonly string[]) {
  const idx = new Map<string, string[]>();
  for (const f of files) {
    if (!/\.(webp|png|jpe?g|gif)$/i.test(f) || !MEDIA_DIR.test(f) || /\/blog\//.test(f)) continue;
    const base = f
      .split("/")
      .pop()!
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[-_.](dark|light|poster|preview|thumb)$/i, "");
    const k = norm(base);
    idx.set(k, [...(idx.get(k) ?? []), f]);
  }
  return idx;
}

function findMedia(idx: Map<string, string[]>, name: string, category?: string) {
  const keys = [name, name.replace(/^(components|primitives)-[a-z]+-/, ""), name.replace(/^[a-z]+-/, "")].map(norm);
  for (const k of keys) {
    let list = idx.get(k);
    if (!list) continue;
    if (category && list.length > 1) {
      const inCat = list.filter(
        (f) => f.toLowerCase().includes(norm(category).slice(0, 6)) || f.toLowerCase().includes(category.toLowerCase()),
      );
      if (inCat.length) list = inCat;
    }
    const pick = (re: RegExp) =>
      list!
        .filter((f) => re.test(f))
        .sort((a, b) => Number(/dark/i.test(b)) - Number(/dark/i.test(a)) || a.length - b.length)[0];
    return { image: pick(/\.(webp|png|jpe?g|gif)$/i) };
  }
  return {};
}

const parseJson = <T>(text: string, what: string) =>
  Effect.try({
    try: () => JSON.parse(text) as T,
    catch: (cause) => new BuildFailed({ message: `${what} is not JSON: ${String(cause)}` }),
  });

export const readJson = <T>(file: string, empty: T) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const full = path.join(ROOT, file);
    if (!(yield* fs.exists(full))) return empty;
    return yield* parseJson<T>(yield* fs.readFileString(full), file);
  });

function fromRegistry(src: Source, tree: Checkout, reg: Registry | RegistryItem[]) {
  const files = tree.files;
  const fileSet = new Set(files);
  const resolve = (p: string) => {
    const clean = p.replace(/^\.?\//, "");
    if (fileSet.has(clean)) return clean;
    return files.find((f) => f.endsWith("/" + clean));
  };
  const media = mediaIndex(files);
  const items: readonly RegistryItem[] = Array.isArray(reg) ? reg : (reg.items ?? []);
  const picked = new Map<string, RegistryItem>();
  for (const i of items) {
    if (!COMPONENT_TYPES.has(i.type) || SKIP.test(i.name) || src.skip?.test(i.name) || i.access === "pro") continue;
    if (!picked.has(i.name)) picked.set(i.name, i);
  }
  const out: CatalogComponent[] = [];
  for (const [name, i] of picked) {
    const paths = filePaths(i);
    const targets = fileTargets(i);
    const category = i.category ?? i.categories?.find((c: string) => c !== src.id);
    const c = entry(src, {
      name,
      title: i.title,
      description: i.description,
      category,
      type: i.type,
      dependencies: i.dependencies,
      docs: i.meta?.docs,
      kind: i.meta?.type,
      files: paths
        .map((p, n) => resolve(p) ?? (targets[n] && resolve(targets[n]!)))
        .filter((p): p is string => Boolean(p)),
    });
    const m = findMedia(media, name, c.category);
    if (m.image) c.preview = `https://cdn.jsdelivr.net/gh/${src.repo}@main/${m.image}`;
    out.push(c);
  }
  if (src.docsPages) {
    const { dir, base } = src.docsPages;
    const pages = files.filter((f) => f.startsWith(dir) && f.endsWith(".mdx"));
    for (const c of out) {
      const hit = pages.find((f) => f.endsWith(`/${c.name}.mdx`));
      if (hit) c.docs = base + hit.slice(dir.length, -4);
    }
  }
  return out;
}

const buildSource = (src: Source) =>
  Effect.gen(function* () {
    const git = yield* Git;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const tree = yield* git.checkout(src.repo);
    const text = src.registry ? yield* fs.readFileString(path.join(ROOT, src.registry)) : yield* tree.show(src.path);
    const reg = yield* parseJson<Registry | RegistryItem[]>(text, src.registry ?? `${src.repo}/${src.path}`);
    const components = fromRegistry(src, tree, reg);
    const library: CatalogLibrary = {
      id: src.id,
      name: src.name,
      url: src.url,
      blurb: src.blurb,
      repo: src.repo,
      rev: tree.rev,
      count: components.length,
    };
    return { library, components };
  });

type Built = Option.Option<{ readonly library: CatalogLibrary; readonly components: CatalogComponent[] }>;

const firstLine = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return (error instanceof Error ? error.message : String(error)).split("\n")[0];
};

const decodeCatalog = Schema.decodeUnknownEffect(Catalog, { onExcessProperty: "error", errors: "all" });

export const buildCatalog = Effect.fn("buildCatalog")(function* (only: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sources = yield* loadSources;
  const prev = yield* readJson<Catalog | null>(OUT, null);
  const picked = (src: Source) => !only.length || only.includes(src.id);

  const built = yield* Effect.forEach(
    sources,
    (src): Effect.Effect<Built, never, Git | FileSystem.FileSystem | Path.Path> =>
      picked(src)
        ? buildSource(src).pipe(
            Effect.asSome,
            Effect.catchCause((cause) => Effect.as(Console.error(`${src.id}: ${firstLine(cause)}`), Option.none())),
          )
        : Effect.succeedNone,
    { concurrency: CONCURRENCY },
  );

  const libraries: CatalogLibrary[] = [];
  let components: CatalogComponent[] = [];
  for (const [n, src] of sources.entries()) {
    const result = Option.getOrUndefined(built[n]);
    if (!picked(src)) {
      components.push(...(prev?.components.filter((c) => c.library === src.id) ?? []));
      const lib = prev?.libraries.find((l) => l.id === src.id);
      if (lib) libraries.push(lib);
      continue;
    }
    if (!result) continue;
    components.push(...result.components);
    libraries.push(result.library);
    yield* Console.log(`${src.id.padEnd(18)} ${result.components.length}`);
  }

  const shots = yield* readJson<Record<string, { image?: string; live?: CatalogComponent["live"] }> | null>(
    STAGE,
    null,
  );
  if (shots) {
    for (const c of components) {
      const s = shots[c.id];
      if (!s?.image) continue;
      c.preview = s.image;
      c.live = s.live;
    }
  }
  const captures = yield* readJson<Record<string, { image?: string }> | null>(CAPTURES, null);
  if (captures) {
    for (const c of components) {
      const s = captures[c.id];
      if (s && !c.preview && s.image) c.preview = s.image;
    }
  }

  components = dedupe(components);
  for (const l of libraries) l.count = components.filter((c) => c.library === l.id).length;
  const day = new Date(yield* Clock.currentTimeMillis).toISOString().slice(0, 10);
  const catalog: Catalog = { version: 1, generatedAt: day, libraries, components };
  const json = JSON.stringify(catalog);
  yield* decodeCatalog(JSON.parse(json)).pipe(
    Effect.mapError((issue) => new BuildFailed({ message: `the catalog does not match its schema: ${issue}` })),
  );
  yield* fs.writeFileString(path.join(ROOT, OUT), json);
  yield* Console.log(`\n${libraries.length} libraries, ${components.length} components -> ${OUT}`);
  return { libraries: libraries.length, components: components.length };
});
