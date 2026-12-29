import { Effect, Option } from "effect";
import { runRoute } from "@/lib/effect/runtime";
import { matchLibrary, titleFromUrl } from "@/lib/libraries";
import { type FetchOptions, Net } from "@/lib/net";
import { USER_ADDS } from "@/lib/features";
import { rateLimited } from "@/lib/rateLimit";
import { classify } from "@/lib/types";
import type { ImportItem, ImportResult } from "@/lib/importTypes";
import { decodeRegistry, decodeRegistryIndex, type Registry, type RegistryIndexEntry } from "@/lib/catalog/registry";

export const runtime = "nodejs";

const MAX_ITEMS = 300;

const COMPONENT_TYPES = new Set(["registry:ui", "registry:component", "registry:block", undefined]);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

type Fetcher = Net["Service"];

const text = (net: Fetcher, url: string, options?: FetchOptions) => Effect.option(net.fetchText(url, options));

const json = (net: Fetcher, url: string) =>
  Effect.map(text(net, url, { accept: "application/json" }), (page) => {
    if (Option.isNone(page)) return null;
    try {
      return JSON.parse(page.value.text) as unknown;
    } catch {
      return null;
    }
  });

function decode(s: string) {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function scanLinks(html: string, page: URL) {
  const base = page.pathname.replace(/\/$/, "").replace(/(\/index)?\.html?$/, "");
  const found = new Map<string, { url: string; title: string; category?: string }>();
  let heading: string | undefined;
  const re = /<h([1-4])[^>]*>([\s\S]*?)<\/h\1>|<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    if (m[2] !== undefined) {
      heading =
        decode(m[2])
          .replace(/[\[(]\s*\d+\s*[\])]/g, "")
          .trim() || heading;
      continue;
    }
    let u: URL;
    try {
      u = new URL(m[3], page);
    } catch {
      continue;
    }
    if (u.hostname !== page.hostname) continue;
    const path = u.pathname.replace(/\/$/, "");
    if (!base || !path.startsWith(base + "/")) continue;
    u.search = "";
    u.hash = "";
    const key = u.href.replace(/\/$/, "");
    const text = decode(m[4])
      .replace(/\bnew\b$/i, "")
      .trim();
    const prev = found.get(key);
    if (prev) {
      if (prev.category && /new|latest|recent|featured|popular/i.test(prev.category)) prev.category = heading;
      continue;
    }
    found.set(key, { url: key, title: text && text.length < 80 ? text : titleFromUrl(key), category: heading });
  }
  return [...found.values()];
}

const fromSitemap = (net: Fetcher, page: URL) =>
  Effect.map(text(net, new URL("/sitemap.xml", page).href, { accept: "application/xml" }), (r) => {
    const out: { url: string; title: string }[] = [];
    if (Option.isNone(r)) return out;
    const base = page.pathname.replace(/\/$/, "").replace(/(\/index)?\.html?$/, "");
    const locs = [...r.value.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    for (const loc of locs) {
      try {
        const u = new URL(loc);
        if (u.hostname.replace(/^www\./, "") !== page.hostname.replace(/^www\./, "")) continue;
        if (!base || !u.pathname.replace(/\/$/, "").startsWith(base + "/")) continue;
        out.push({ url: u.href.replace(/\/$/, ""), title: titleFromUrl(u.href) });
      } catch {}
    }
    return out;
  });

let indexCache: { at: number; list: RegistryIndexEntry[] } | null = null;
const registryIndex = (net: Fetcher) =>
  Effect.gen(function* () {
    if (indexCache && Date.now() - indexCache.at < 6 * 3600_000) return indexCache.list;
    const list = decodeRegistryIndex(yield* json(net, "https://ui.shadcn.com/r/registries.json"));
    indexCache = { at: Date.now(), list };
    return list;
  });

type Found = { registry: Registry; install: (name: string) => string; ref: (name: string) => string };

const findRegistry = (net: Fetcher, page: URL, html: string, extraHtml: Effect.Effect<string>) =>
  Effect.gen(function* () {
    const host = page.hostname.replace(/^www\./, "");
    const tryRegistry = (url: string) =>
      Effect.map(json(net, url), (body) => {
        const r = decodeRegistry(body);
        return r?.items?.length ? r : null;
      });

    const entry = (yield* registryIndex(net)).find((e) => {
      try {
        return e.homepage && new URL(e.homepage).hostname.replace(/^www\./, "") === host;
      } catch {
        return false;
      }
    });
    if (entry?.url) {
      for (const cand of [
        entry.url.replace(/\{name\}(\.json)?/, "registry.json"),
        new URL("/r/registry.json", page).href,
      ]) {
        if (cand.includes("{")) continue;
        const r = yield* tryRegistry(cand);
        if (r)
          return {
            registry: r,
            install: (n) => `npx shadcn@latest add ${entry.name}/${n}`,
            ref: (n) => `${entry.name}/${n}`,
          } satisfies Found;
      }
    }

    const scan = (text: string) =>
      Effect.gen(function* () {
        const gh =
          text.match(/raw\.githubusercontent\.com\/([\w.-]+)\/([\w.-]+)\/([\w.-]+)\//) ??
          text.match(/shadcn(?:@[\w.-]+)?\s+add\s+([\w.-]+)\/([\w.-]+)\/[\w.-]+/);
        if (!gh) return null;
        const [owner, repo, branch] = [gh[1], gh[2], gh[3]];
        for (const b of branch ? [branch] : ["main", "master"]) {
          const r = yield* tryRegistry(`https://raw.githubusercontent.com/${owner}/${repo}/${b}/registry.json`);
          if (r)
            return {
              registry: r,
              install: (n) => `npx shadcn@latest add ${owner}/${repo}/${n}`,
              ref: (n) => `${owner}/${repo}/${n}`,
            } satisfies Found;
        }
        return null;
      });
    const viaHtml = (yield* scan(html)) ?? (yield* scan(yield* extraHtml));
    if (viaHtml) return viaHtml;

    for (const p of ["/r/registry.json", "/registry.json"]) {
      const r = yield* tryRegistry(new URL(p, page).href);
      if (r) {
        const origin = page.origin;
        return {
          registry: r,
          install: (n) => `npx shadcn@latest add ${origin}/r/${n}.json`,
          ref: (n) => `${origin}/r/${n}.json`,
        } satisfies Found;
      }
    }
    return null;
  });

export async function GET(req: Request) {
  if (!USER_ADDS) return Response.json({ error: "off" }, { status: 404 });
  return runRoute(
    "GET /api/import",
    Effect.gen(function* () {
      const limited = rateLimited(req, "fetch");
      if (limited) return limited;
      const net = yield* Net;
      const checked = yield* Effect.option(net.safeUrl(new URL(req.url).searchParams.get("url") ?? ""));
      if (Option.isNone(checked)) return Response.json({ error: "Not a public link" }, { status: 400 });
      const page = checked.value;

      const res = yield* text(net, page.href);
      const html = Option.isSome(res) && res.value.type.includes("html") ? res.value.text : "";
      const finalUrl = Option.isSome(res) ? new URL(res.value.url) : page;
      let links = html ? scanLinks(html, finalUrl) : [];
      let source: ImportResult["source"] = "links";
      if (links.length < 3) {
        const sm = yield* fromSitemap(net, finalUrl);
        if (sm.length > links.length) {
          links = sm;
          source = "sitemap";
        }
      }

      const first = links[0]?.url;
      const extraHtml = first
        ? Effect.map(text(net, first, { max: 600_000 }), (r) => (Option.isSome(r) ? r.value.text : ""))
        : Effect.succeed("");

      const library = matchLibrary(finalUrl.href).library;
      const reg = yield* findRegistry(net, finalUrl, html, extraHtml);
      let items: ImportItem[];

      if (reg) {
        source = "registry";
        const byKey = new Map(links.map((l) => [norm(l.url.split("/").at(-1) ?? ""), l]));
        const byTitle = new Map(links.map((l) => [norm(l.title), l]));
        items = reg.registry
          .items!.filter((i) => COMPONENT_TYPES.has(i.type) && !/-demo(-\d+)?$|^demo-|example/.test(i.name))
          .map((i) => {
            const title = i.title ?? titleFromUrl(i.name);
            const link = byKey.get(norm(i.name)) ?? byTitle.get(norm(title));
            const category = link && "category" in link ? link.category : i.categories?.[0];
            return {
              url: link?.url ?? `${finalUrl.href.replace(/\/$/, "")}/${i.name}`,
              title,
              description: i.description?.slice(0, 300),
              category,
              install: reg.install(i.name),
              registry: reg.ref(i.name),
              dependencies: i.dependencies?.length ? i.dependencies.slice(0, 12) : undefined,
              type: classify({ title, name: i.name, category, description: i.description }),
            };
          });
      } else {
        items = links.map((l) => {
          const category = "category" in l ? l.category : undefined;
          return {
            url: l.url,
            title: l.title,
            category,
            install: matchLibrary(l.url).install,
            type: classify({ title: l.title, category }),
          };
        });
      }

      if (!items.length) {
        return Response.json({ error: "No components found on that page" }, { status: 404 });
      }

      const body: ImportResult = {
        site: finalUrl.hostname.replace(/^www\./, ""),
        library,
        source,
        items: items.slice(0, MAX_ITEMS),
      };
      return Response.json(body, { headers: { "cache-control": "public, s-maxage=3600" } });
    }),
  );
}
