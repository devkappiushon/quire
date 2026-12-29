import { Effect, Option, Schema } from "effect";

const loose = <S extends Schema.Top>(s: S) =>
  Schema.optionalKey(s.pipe(Schema.catchDecoding(() => Effect.succeedNone)));
const Text = Schema.String;
const Strings = Schema.Array(Schema.String);

const RegistryFile = Schema.Union([
  Text,
  Schema.Struct({ path: loose(Text), target: loose(Text), content: loose(Text), type: loose(Text) }),
]);

export const RegistryItem = Schema.Struct({
  name: Text,
  type: loose(Text),
  access: loose(Text),
  title: loose(Text),
  description: loose(Text),
  category: loose(Text),
  categories: loose(Strings),
  dependencies: loose(Strings),
  registryDependencies: loose(Strings),
  files: loose(Schema.Array(RegistryFile)),
  meta: loose(Schema.Struct({ docs: loose(Text), type: loose(Text) })),
});
export type RegistryItem = typeof RegistryItem.Type;

const RegistryHead = Schema.Struct({
  name: loose(Text),
  homepage: loose(Text),
  items: loose(Schema.Array(Schema.Unknown)),
});

export type Registry = Omit<typeof RegistryHead.Type, "items"> & { readonly items?: readonly RegistryItem[] };

const RegistrySource = Schema.Struct({
  files: loose(Schema.Array(RegistryFile)),
  dependencies: loose(Strings),
  registryDependencies: loose(Strings),
});
export type RegistrySource = typeof RegistrySource.Type;

const RegistryIndexEntry = Schema.Struct({ name: Text, homepage: loose(Text), url: loose(Text) });
export type RegistryIndexEntry = typeof RegistryIndexEntry.Type;

const item = Schema.decodeUnknownOption(RegistryItem);
const indexEntry = Schema.decodeUnknownOption(RegistryIndexEntry);
const head = Schema.decodeUnknownOption(RegistryHead);
const source = Schema.decodeUnknownOption(Schema.fromJsonString(RegistrySource));

export const decodeRegistryItem = (value: unknown): RegistryItem | undefined => Option.getOrUndefined(item(value));

export const registrySourceFromJson = (text: string): RegistrySource | undefined => Option.getOrUndefined(source(text));

export function decodeRegistry(value: unknown): Registry | undefined {
  const found = Option.getOrUndefined(head(value));
  if (!found) return undefined;
  const { items, ...rest } = found;
  return { ...rest, ...(items ? { items: items.flatMap((i) => Option.toArray(item(i))) } : {}) };
}

export const decodeRegistryIndex = (value: unknown): RegistryIndexEntry[] =>
  Array.isArray(value) ? value.flatMap((e) => Option.toArray(indexEntry(e))) : [];
