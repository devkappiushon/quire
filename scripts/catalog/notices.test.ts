import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import catalog from "../../lib/catalog/data.json";
import { NOTICES, readNotices, renderNotices } from "./notices";
import { ROOT } from "./shared";

const sample = [
  {
    id: "one",
    name: "One UI",
    repo: "acme/one",
    license: "MIT",
    text: "MIT License\n\nCopyright (c) Acme",
    custom: false,
  },
  { id: "two", name: "Two UI", repo: "acme/two", license: "Apache-2.0", text: "Apache License", custom: true },
];

describe("renderNotices", () => {
  it("gives each library a table row with its build folder and licence", () => {
    const text = renderNotices(sample);
    expect(text).toContain(
      "| [One UI](https://github.com/acme/one) components, built for live demos | `public/stage/one/` | MIT |",
    );
    expect(text).toContain(
      "`public/stage/two/`, `stage/custom/two/` (demos written or patched for Quire) | Apache-2.0 |",
    );
  });

  it("prints each library's licence text under its name, in the order given", () => {
    const text = renderNotices(sample);
    expect(text).toContain("## One UI\n\n```text\nMIT License\n\nCopyright (c) Acme\n```");
    expect(text.indexOf("## One UI")).toBeLessThan(text.indexOf("## Two UI"));
  });

  it("keeps the notice for the shadcn/ui tooltip", () => {
    expect(renderNotices(sample)).toContain("## shadcn/ui\n\n```text\nMIT License\n\nCopyright (c) 2023 shadcn");
  });
});

describe("readNotices", () => {
  it("covers every library in the catalog", () => {
    const ids = readNotices(ROOT).map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(catalog.libraries.map((l) => l.id)));
  });

  it("names the library whose licence text is missing", () => {
    const empty = mkdtempSync(join(tmpdir(), "quire-notices-"));
    expect(() => readNotices(empty)).toThrow("scripts/catalog/licenses/magicui.txt");
  });
});

describe("THIRD_PARTY_NOTICES.md", () => {
  it("is what bun run notices writes", () => {
    expect(readFileSync(join(ROOT, NOTICES), "utf8")).toBe(renderNotices(readNotices(ROOT)));
  });
});
