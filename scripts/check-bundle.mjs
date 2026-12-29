import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const NEXT = new URL("../.next", import.meta.url).pathname;
const STATIC = join(NEXT, "static");
const MCP_ROUTE = join(NEXT, "server/app/api/mcp/route.js");
const MARK = "~effect/";

if (!existsSync(STATIC) || !existsSync(MCP_ROUTE)) {
  console.error("No build in .next. Run bun run build first.");
  process.exit(1);
}

const scripts = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return scripts(path);
    return entry.name.endsWith(".js") ? [path] : [];
  });

const withEffect = (files) => files.filter((file) => readFileSync(file, "utf8").includes(MARK));

const browser = scripts(STATIC);
const leaked = withEffect(browser);

if (leaked.length) {
  console.error(`Effect code reached the browser in ${leaked.length} chunk(s):`);
  for (const file of leaked) console.error(`  ${file.slice(STATIC.length + 1)}`);
  console.error("Keep Effect on the server and in scripts. Import catalog and registry shapes with import type.");
  process.exit(1);
}

const mcp = [
  MCP_ROUTE,
  ...[...readFileSync(MCP_ROUTE, "utf8").matchAll(/R\.c\("([^"]+)"\)/g)].map((m) => join(NEXT, m[1])),
];
const loaded = withEffect(mcp);

if (loaded.length) {
  console.error(`/api/mcp loads Effect code on its first request, from ${loaded.length} chunk(s):`);
  for (const file of loaded) console.error(`  ${file.slice(NEXT.length + 1)}`);
  console.error(
    "The MCP route runs without Effect. Import schemas with import type, and load Effect services with import().",
  );
  process.exit(1);
}

console.log(`No Effect code in ${browser.length} browser chunks or in the ${mcp.length} files /api/mcp loads.`);
