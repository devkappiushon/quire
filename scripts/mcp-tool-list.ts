import { writeFileSync } from "node:fs";
import { toolListFromSchemas } from "../lib/mcpSchemas";

const FILE = new URL("../lib/mcpToolList.json", import.meta.url);
const tools = toolListFromSchemas();

writeFileSync(FILE, `${JSON.stringify(tools, null, 2)}\n`);
console.log(`Wrote ${tools.length} tools to lib/mcpToolList.json.`);
