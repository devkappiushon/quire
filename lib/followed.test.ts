import { describe, expect, it } from "vitest";
import { followedLibraries, withFollowed } from "./followed";
import type { Library } from "./store";

const base: Library = { version: 1, bookmarks: [], collections: [] };
const ids = ["magicui", "animate-ui", "bklit"];

describe("followedLibraries", () => {
  it("follows every library on a fresh or curated library", () => {
    expect([...followedLibraries(base, ids, true)]).toEqual(ids);
    expect([...followedLibraries({ ...base, mode: "curated" }, ids, false)]).toEqual(ids);
    expect([...followedLibraries(base, ids, false)]).toEqual([]);
  });

  it("adds libraries the catalog gained after the list was saved", () => {
    const lib: Library = { ...base, mode: "curated", sources: ["magicui", "animate-ui"] };
    expect([...followedLibraries(lib, ids, false)].sort()).toEqual([...ids].sort());
  });

  it("keeps a library the visitor turned off", () => {
    const lib: Library = { ...base, mode: "curated", sources: ["magicui"], seen: ids };
    expect([...followedLibraries(lib, ids, false)]).toEqual(["magicui"]);
  });

  it("adds nothing on a library started from scratch", () => {
    const lib: Library = { ...base, mode: "scratch", sources: ["magicui"] };
    expect([...followedLibraries(lib, ids, false)]).toEqual(["magicui"]);
  });

  it("records the libraries the choice was made against", () => {
    expect(withFollowed(base, ["magicui"], ids)).toMatchObject({ sources: ["magicui"], seen: ids });
    expect(withFollowed(base, ["magicui"], undefined)).not.toHaveProperty("seen");
  });
});
