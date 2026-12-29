import { describe, expect, it } from "vitest";
import { catalog, compareTitles, facets, readBrief, search } from "./index";

describe("search", () => {
  it("ranks a title match first", () => {
    const { items } = search(catalog.components, { query: "globe" });
    expect(items[0].title.toLowerCase()).toContain("globe");
  });

  it("expands synonyms", () => {
    const viaSynonym = search(catalog.components, { query: "modal" }).total;
    const direct = search(catalog.components, { query: "dialog" }).total;
    expect(viaSynonym).toBe(direct);
  });

  it("filters by type and library and caps the limit at 50", () => {
    const { items } = search(catalog.components, { type: "button", library: "Magic UI", limit: 500 });
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(50);
    expect(items.every((c) => c.type === "button" && c.library === "magicui")).toBe(true);
  });

  it("returns nothing for words no component has", () => {
    expect(search(catalog.components, { query: "zzqqxx" }).total).toBe(0);
  });

  it("sorts results with the same score by title", () => {
    const titles = search(catalog.components, { type: "button", limit: 50 }).items.map((c) => c.title);
    expect(titles.length).toBeGreaterThan(1);
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
  });

  it("gives the same answers on a repeated search", () => {
    const first = search(catalog.components, { query: "magnetic button", limit: 12 });
    const again = search(catalog.components, { query: "magnetic button", limit: 12 });
    expect(again).toEqual(first);
  });
});

describe("compareTitles", () => {
  it("orders every pair of catalog titles the way localeCompare does", () => {
    const titles = catalog.components.map((c) => c.title);
    const wrong = titles.flatMap((a) =>
      titles.filter((b) => Math.sign(compareTitles(a, b)) !== Math.sign(a.localeCompare(b))).map((b) => `${a} | ${b}`),
    );
    expect(wrong).toEqual([]);
  });

  it("puts a lowercase title before the same title in capitals", () => {
    expect(compareTitles("Line chart", "Line Chart")).toBe(-1);
    expect(compareTitles("Line Chart", "Line chart")).toBe(1);
    expect(compareTitles("Line chart", "Line chart")).toBe(0);
  });
});

describe("readBrief", () => {
  it("reads component types and motion from a plain brief", () => {
    const read = readBrief("pricing page with a playful toggle and a magnetic button");
    expect(read.types).toContain("button");
    expect(read.triggers).toContain("hover");
  });
});

describe("facets", () => {
  it("counts every component once per type", () => {
    const f = facets(catalog.components);
    expect(f.types.reduce((n, t) => n + t.count, 0)).toBe(catalog.components.length);
  });
});

describe("the catalog's source pins", () => {
  it("names a full commit for every library that has a repository", async () => {
    const { libraries } = await import("./index");
    for (const l of libraries.filter((x) => x.repo)) expect(l.rev, l.id).toMatch(/^[0-9a-f]{40}$/);
  });
});
