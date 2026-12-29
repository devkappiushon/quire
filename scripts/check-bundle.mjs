import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const STATIC = new URL("../.next/static", import.meta.url).pathname;
const MARK = "~effect/";

if (!existsSync(STATIC)) {
  console.error("No .next/static folder. Run bun run build first.");
  process.exit(1);
}

const scripts = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return scripts(path);
    return entry.name.endsWith(".js") ? [path] : [];
  });

const all = scripts(STATIC);
const leaked = all.filter((file) => readFileSync(file, "utf8").includes(MARK));

if (leaked.length) {
  console.error(`Effect code reached the browser in ${leaked.length} chunk(s):`);
  for (const file of leaked) console.error(`  ${file.slice(STATIC.length + 1)}`);
  console.error("Keep Effect on the server and in scripts. Import catalog and registry shapes with import type.");
  process.exit(1);
}

console.log(`No Effect code in ${all.length} browser chunks.`);
