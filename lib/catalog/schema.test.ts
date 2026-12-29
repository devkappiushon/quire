import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import data from "./data.json";
import { Catalog } from "./schema";

const check = Schema.decodeUnknownResult(Catalog, { onExcessProperty: "error", errors: "all" });
const problem = (value: unknown) => {
  const r = check(value);
  return Result.isSuccess(r) ? "" : r.failure.message;
};

describe("catalog data", () => {
  it("matches the catalog schema with no unknown fields", () => {
    expect(problem(data)).toBe("");
  });

  it("names the component field that breaks the schema", () => {
    const [first, ...rest] = data.components;
    expect(problem({ ...data, components: [{ ...first, triggers: "hover" }, ...rest] })).toContain("triggers");
    expect(problem({ ...data, components: [{ ...first, prevew: "/x.webp" }, ...rest] })).toContain("prevew");
    expect(problem({ ...data, version: 2 })).toContain("version");
  });
});
