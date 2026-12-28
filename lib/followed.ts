import type { Library } from "@/lib/store";

export function followedLibraries(lib: Library, catalogIds: string[], fresh: boolean): Set<string> {
  if (!lib.sources) return new Set(lib.mode === "curated" || fresh ? catalogIds : []);
  const followed = new Set(lib.sources);
  if (lib.mode === "scratch") return followed;
  const seen = new Set(lib.seen ?? lib.sources);
  for (const id of catalogIds) if (!seen.has(id)) followed.add(id);
  return followed;
}

export const withFollowed = (lib: Library, next: Iterable<string>, catalogIds: string[] | undefined): Library => ({
  ...lib,
  sources: [...next],
  ...(catalogIds ? { seen: [...catalogIds] } : {}),
});
