import fs from "node:fs";
import path from "node:path";

const [repo, out = "scripts/catalog/registries/boardui.json", demos = "stage/custom/boardui"] = process.argv.slice(2);
const abs = (p: string) => path.join(repo, p);
const HOME = "https://www.boardui.com";
const INDEX = "components/application/docs/components-index.ts";
const PREVIEWS = "components/application/docs/component-previews-free.tsx";
const STYLES = ["styles/globals.css", "styles/theme.css", "styles/typography.css"];

const SECTIONS: Record<string, { type: string; kind?: string }> = {
  components: { type: "registry:ui" },
  blocks: { type: "registry:block" },
  charts: { type: "registry:block", kind: "chart" },
  TEMPLATE_ENTRIES: { type: "registry:block" },
};
const MAIN: Record<string, string> = {
  sidebar: "components/application/dashboard/dashboard-sidebar.tsx",
  "chat-starter": "components/application/agent-chat/agent-chat.tsx",
};
const TYPE: Record<string, string> = {
  announcement: "notification",
  meter: "progress",
  "search-field": "input",
  dropdown: "menu",
  "tree-view": "list",
  "auth-card": "form",
};
const FRAME: Record<string, [number, number]> = { "chat-starter": [560, 382] };

type Entry = { slug: string; title: string; description: string; section: string };
const entries: Entry[] = [];
let section = "";
for (const line of fs.readFileSync(abs(INDEX), "utf8").split("\n")) {
  const head = line.match(/^(?:export )?const (\w+)\b/);
  if (head) section = head[1];
  const m = line.match(
    /name: "([^"]+)", href: "\/components\/([\w-]+)", description: "([^"]+)", tier: "(\w+)", status: "(\w+)"/,
  );
  if (m && SECTIONS[section] && m[4] === "free" && m[5] === "shipped")
    entries.push({ title: m[1], slug: m[2], description: m[3], section });
}

const previews = fs.readFileSync(abs(PREVIEWS), "utf8");
const shown = new Set([...previews.matchAll(/^ {2}"\/components\/([\w-]+)": /gm)].map((m) => m[1]));

function walk(dir: string): string[] {
  return fs.readdirSync(abs(dir), { withFileTypes: true }).flatMap((e) => {
    const p = path.posix.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
const sources = walk("components").filter((p) => /\.tsx?$/.test(p) && !p.includes("/docs/"));

function resolve(from: string, spec: string) {
  const base = spec.startsWith("@/")
    ? spec.slice(2)
    : path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  return [base, base + ".ts", base + ".tsx", base + "/index.ts", base + "/index.tsx"].find(
    (p) => fs.existsSync(abs(p)) && fs.statSync(abs(p)).isFile(),
  );
}

function closure(start: string) {
  const seen = new Set<string>([start]);
  const queue = [start];
  const npm = new Set<string>();
  while (queue.length) {
    const at = queue.shift()!;
    if (!/\.tsx?$/.test(at)) continue;
    const text = fs.readFileSync(abs(at), "utf8");
    for (const m of text.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (spec.startsWith(".") || spec.startsWith("@/")) {
        const hit = resolve(at, spec);
        if (!hit || seen.has(hit) || !/\.(tsx?|css)$/.test(hit)) continue;
        seen.add(hit);
        queue.push(hit);
      } else {
        const pkg = spec.match(/^(@[^/]+\/[^/]+|[^/]+)/)![1];
        if (!/^(react|react-dom|next)$/.test(pkg)) npm.add(pkg);
      }
    }
  }
  return { files: [...seen], npm: [...npm].sort() };
}

const fileOf = (p: string, main: boolean) => ({
  path: p,
  type: p.endsWith(".css") ? "registry:style" : main ? "registry:ui" : "registry:lib",
});
const pascal = (s: string) => s.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase());

fs.mkdirSync(demos, { recursive: true });
const items: object[] = [];
for (const e of entries) {
  const main = MAIN[e.slug] ?? sources.find((p) => path.posix.basename(p) === `${e.slug}.tsx`);
  if (!main) {
    console.warn(`${e.slug}: no source file`);
    continue;
  }
  const { files, npm } = closure(main);
  const { type } = SECTIONS[e.section];
  const kind = TYPE[e.slug] ?? SECTIONS[e.section].kind;
  items.push({
    name: e.slug,
    type,
    title: e.title,
    description: e.description,
    dependencies: npm,
    registryDependencies: shown.has(e.slug) ? ["@boardui/previews"] : ["@boardui/theme"],
    meta: { docs: `${HOME}/components/${e.slug}`, ...(kind ? { type: kind } : {}) },
    files: [main, ...files.filter((p) => p !== main).sort()].map((p) => fileOf(p, p === main)),
  });
  if (!shown.has(e.slug)) {
    console.warn(`${e.slug}: no preview, its demo is written by hand`);
    continue;
  }
  const [w, h] = FRAME[e.slug] ?? [400, 230];
  fs.writeFileSync(
    path.join(demos, `${e.slug}.tsx`),
    `import "@/styles/globals.css";
import "@fontsource-variable/inter";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import { FREE_COMPONENT_PREVIEWS } from "@/components/application/docs/component-previews-free";

const Preview = FREE_COMPONENT_PREVIEWS["/components/${e.slug}"]!;

export default function ${pascal(e.slug)}Demo() {
  return (
    <DirectionProvider locale="en-US">
      <div
        className="group/card relative overflow-hidden [container-type:inline-size]"
        style={{ width: ${w}, height: ${h}, fontFamily: "'Inter Variable', sans-serif" }}
      >
        <Preview />
      </div>
    </DirectionProvider>
  );
}
`,
  );
}

const theme = closure("components/foundations/direction/direction.tsx");
const preview = closure(PREVIEWS);
items.push(
  {
    name: "theme",
    type: "registry:lib",
    dependencies: ["@fontsource-variable/inter", ...theme.npm],
    files: [...STYLES, ...theme.files].map((p) => fileOf(p, false)),
  },
  {
    name: "previews",
    type: "registry:lib",
    dependencies: preview.npm,
    registryDependencies: ["@boardui/theme"],
    files: preview.files.sort().map((p) => fileOf(p, false)),
  },
);

fs.writeFileSync(
  out,
  JSON.stringify(
    { $schema: "https://ui.shadcn.com/schema/registry.json", name: "boardui", homepage: HOME, items },
    null,
    2,
  ) + "\n",
);
console.log(`${entries.length} cards, ${items.length} items, ${fs.readdirSync(demos).length} demos`);
