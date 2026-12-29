import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeArgs, type InputSchema } from "./mcpArgs";
import { SCHEMAS, toolListFromSchemas } from "./mcpSchemas";
import { TOOLS, toolList, type ToolName } from "./mcpTools";

const long = (n: number) => "a".repeat(n);

const strings = [
  "magicui/globe",
  "  magicui/globe  ",
  "",
  "   ",
  "ab",
  " ab ",
  "abc",
  long(40),
  long(41),
  long(60),
  long(61),
  long(160),
  long(161),
  long(200),
  long(201),
  long(500),
  long(501),
  "😀😀",
  "hover",
  "HOVER",
  " hover",
  "wiggle",
];

const others = [undefined, null, true, 0, 1, 2, 4, 8, 9, 12, 50, 51, -1, 2.5, Number.NaN, 1e20, "3", {}, [], ["x"]];

const values = [...strings, ...others, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 2];

const idLists = [
  [],
  ["magicui/globe"],
  ["magicui/globe", " shadcn/accordion "],
  ["ab"],
  [" ab "],
  [5],
  [null],
  Array.from({ length: 20 }, (_, i) => `lib/item-${i}`),
  Array.from({ length: 21 }, (_, i) => `lib/item-${i}`),
  "magicui/globe",
];

const valid: Record<ToolName, Record<string, unknown>> = {
  quire_recommend: { brief: "pricing page with a toggle", perType: 3 },
  quire_search_components: { query: "button", type: "button", trigger: "hover", tech: "GSAP", limit: 5, offset: 2 },
  quire_get_component: { id: "magicui/globe" },
  quire_get_components: { ids: ["magicui/globe"] },
  quire_get_component_source: { id: "magicui/globe" },
  quire_get_filters: {},
  quire_list_libraries: {},
};

function cases(name: ToolName) {
  const base = valid[name];
  const out: unknown[] = [base, {}, null, "text", 5, [], [base], { ...base, extra: "kept or dropped" }];
  for (const key of Object.keys(base)) {
    const { [key]: _dropped, ...without } = base;
    out.push(without);
    for (const value of key === "ids" ? [...idLists, ...others] : values) out.push({ ...base, [key]: value });
  }
  return out;
}

const listed = new Map(toolList().map((t) => [t.name, t.inputSchema as InputSchema]));

describe("the MCP tool list", () => {
  it("is what the Effect schemas give (run bun run mcp:tools after changing a tool)", () => {
    expect(JSON.parse(JSON.stringify(toolListFromSchemas()))).toEqual(toolList());
  });

  it("has an input schema for every tool", () => {
    expect([...listed.keys()]).toEqual(TOOLS.map((t) => t.name));
  });
});

describe("decodeArgs", () => {
  it.each(TOOLS.map((t) => t.name))("accepts and decodes the same arguments as Effect Schema for %s", (name) => {
    const effect = Schema.decodeUnknownResult(SCHEMAS[name].input, { errors: "all" });
    for (const input of cases(name)) {
      const ours = decodeArgs(listed.get(name)!, input);
      const theirs = effect(input);
      expect({ input, ok: ours.ok }).toEqual({ input, ok: Result.isSuccess(theirs) });
      if (ours.ok && Result.isSuccess(theirs))
        expect({ input, value: ours.value }).toEqual({ input, value: theirs.success });
    }
  });

  it("names the field and the rule in each issue", () => {
    const search = listed.get("quire_search_components")!;
    const out = decodeArgs(search, { limit: 0, trigger: "wiggle", query: 5 });
    expect(out).toEqual({
      ok: false,
      issues: [
        "query: Expected a string",
        "trigger: Expected one of hover, click, scroll, cursor, drag, typing, entrance, loop, state",
        "limit: Expected a value from 1 to 50",
      ],
    });
    expect(decodeArgs(listed.get("quire_recommend")!, {})).toEqual({ ok: false, issues: ["brief: Missing key"] });
    expect(decodeArgs(listed.get("quire_get_components")!, { ids: ["magicui/globe", "  "] })).toEqual({
      ok: false,
      issues: ["ids.1: Expected at least 3 characters"],
    });
    expect(decodeArgs(listed.get("quire_get_filters")!, "text")).toEqual({
      ok: false,
      issues: ["arguments: Expected an object"],
    });
  });

  it("fills defaults and trims text", () => {
    expect(decodeArgs(listed.get("quire_search_components")!, { query: "  dock " })).toEqual({
      ok: true,
      value: { query: "dock", limit: 12, offset: 0 },
    });
  });

  it("refuses a schema type it does not know", () => {
    expect(decodeArgs({ type: "number" }, 1)).toEqual({
      ok: false,
      issues: ["arguments: Unsupported schema type number"],
    });
  });
});
