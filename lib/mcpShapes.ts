import { Schema } from "effect";

const Strings = Schema.Array(Schema.String);
const optional = Schema.optionalKey;

export const Card = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  library: Schema.String,
  type: Schema.String,
  motion: optional(Strings),
  tech: optional(Strings),
  engine: optional(Schema.String),
  description: optional(Schema.String),
  note: optional(Schema.String),
  docs: Schema.String,
  install: optional(Schema.String),
});

export const Full = Schema.Struct({
  ...Card.fields,
  siteCategory: optional(Schema.String),
  dependencies: optional(Strings),
  preview: optional(Schema.String),
  liveDemo: optional(Schema.String),
  sourceAvailable: Schema.Boolean,
  rebuildWithUiSdk: optional(Schema.Struct({ imports: Strings, docs: Schema.String, how: Schema.String })),
});

export const RecommendOut = Schema.Struct({
  read: Schema.Struct({ types: Strings, motion: Strings }),
  groups: optional(
    Schema.Array(Schema.Struct({ type: Schema.String, typeId: Schema.String, references: Schema.Array(Card) })),
  ),
  references: optional(Schema.Array(Card)),
  motionGuidance: Schema.String,
  next: Schema.String,
});

export const SearchOut = Schema.Struct({
  total: Schema.Finite,
  count: Schema.Finite,
  offset: Schema.Finite,
  has_more: Schema.Boolean,
  next_offset: optional(Schema.Finite),
  items: Schema.Array(Card),
});

export const ManyOut = Schema.Struct({
  items: Schema.Array(Full),
  missing: Schema.Array(Schema.Struct({ id: Schema.String, hint: Schema.String })),
});

export const SourceOut = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  library: Schema.String,
  readable: Schema.Boolean,
  from: optional(Schema.String),
  notice: optional(Schema.String),
  install: optional(Schema.String),
  docs: Schema.String,
  dependencies: optional(Strings),
  files: optional(
    Schema.Array(Schema.Struct({ path: Schema.String, content: Schema.String, truncated: optional(Schema.Boolean) })),
  ),
  note: optional(Schema.String),
});

const countFields = { id: Schema.String, name: optional(Schema.String), count: Schema.Finite };
const Count = Schema.Struct(countFields);

export const FiltersOut = Schema.Struct({
  types: Schema.Array(Schema.Struct({ ...countFields, family: Schema.String })),
  triggers: Schema.Array(Count),
  tech: Schema.Array(Count),
  engines: Schema.Array(Count),
  libraries: Schema.Array(Count),
});

export const LibrariesOut = Schema.Struct({
  libraries: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      url: Schema.String,
      about: Schema.String,
      components: Schema.Finite,
    }),
  ),
});

export type CardResult = typeof Card.Type;
export type FullResult = typeof Full.Type;
export type RecommendResult = typeof RecommendOut.Type;
export type SearchResult = typeof SearchOut.Type;
export type ManyResult = typeof ManyOut.Type;
export type SourceResult = typeof SourceOut.Type;
export type FiltersResult = typeof FiltersOut.Type;
export type LibrariesResult = typeof LibrariesOut.Type;
