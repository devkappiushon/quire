import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { BuildFailed, ROOT } from "./shared.ts";

export type Source = {
  id: string;
  name: string;
  url: string;
  blurb: string;
  repo: string;
  path: string;
  license: string;
  registry?: string;
  fullTitles?: boolean;
  docs: (name: string, category?: string, type?: string) => string;
  item?: (name: string) => string;
  install?: (name: string) => string;
  skip?: RegExp;
  docsPages?: { dir: string; base: string };
};

const shadcnAdd = (url: string) => `npx shadcn@latest add ${url}`;

export type Imported = {
  id: string;
  name: string;
  url: string;
  blurb: string;
  repo: string;
  path: string;
  registry?: string;
  fullTitles?: boolean;
  docs: string;
  docsPages?: { dir: string; base: string };
  item?: string;
  scope?: string;
  install?: string;
  license: string;
};

const fill = (template: string, name: string, type?: string) =>
  template.replaceAll("{name}", name).replaceAll("{kind}", type === "registry:block" ? "blocks" : "components");

const fromImport = (i: Imported): Source => ({
  id: i.id,
  name: i.name,
  url: i.url,
  blurb: i.blurb,
  repo: i.repo,
  path: i.path,
  license: i.license,
  registry: i.registry,
  fullTitles: i.fullTitles,
  docs: (n, _category, type) => fill(i.docs, n, type),
  docsPages: i.docsPages,
  item: i.item ? (n) => fill(i.item!, n) : undefined,
  install: (n) =>
    i.install ? fill(i.install, n) : shadcnAdd(i.scope ? `@${i.scope}/${n}` : i.item ? fill(i.item, n) : n),
});

export const CURATED: Source[] = [
  {
    id: "magicui",
    name: "Magic UI",
    url: "https://magicui.design",
    blurb: "Animated components and effects for landing pages.",
    repo: "magicuidesign/magicui",
    path: "apps/www/public/r/registry.json",
    license: "MIT",
    docs: (n) => `https://magicui.design/docs/components/${n}`,
    item: (n) => `https://magicui.design/r/${n}.json`,
    install: (n) => shadcnAdd(`@magicui/${n}`),
  },
  {
    id: "animate-ui",
    name: "Animate UI",
    url: "https://animate-ui.com",
    blurb: "Animated primitives and components built on Motion.",
    repo: "imskyleen/animate-ui",
    path: "apps/v1/apps/www/public/r/registry.json",
    license: "MIT + Commons Clause",
    docs: (n) =>
      `https://animate-ui.com/docs/${n.replace(/^(components|primitives)-/, "$1/").replace(/^(components|primitives)\/(animate|radix|base|headless|buttons|backgrounds|community|effects|texts)-/, "$1/$2/")}`,
    item: (n) => `https://animate-ui.com/r/${n}.json`,
    install: (n) => shadcnAdd(`@animate-ui/${n}`),
    skip: /^(demo|icons)-/,
  },
];

export const IMPORTED = "scripts/catalog/imported.json";

export const readImported = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(ROOT, IMPORTED);
  if (!(yield* fs.exists(file))) return [] as Imported[];
  const text = yield* fs.readFileString(file);
  return yield* Effect.try({
    try: () => JSON.parse(text) as Imported[],
    catch: (cause) => new BuildFailed({ message: `${IMPORTED} is not JSON: ${String(cause)}` }),
  });
});

export const loadSources = Effect.map(readImported, (imported) => [...CURATED, ...imported.map(fromImport)]);
