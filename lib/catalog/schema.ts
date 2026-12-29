import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";

const optional = Schema.optionalKey;
const Strings = Schema.Array(Schema.String);
const Numbers = Schema.Array(Schema.Finite);
const Primitive = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);

export const LiveVariant = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  value: optional(Primitive),
  options: Schema.Array(Schema.Struct({ value: Primitive, label: Schema.String })),
});
export type LiveVariant = Types.DeepMutable<typeof LiveVariant.Type>;

export const LiveDemo = Schema.Struct({
  src: Schema.String,
  frame: Numbers,
  view: Numbers,
  variants: optional(Schema.Array(LiveVariant)),
});
export type LiveDemo = Types.DeepMutable<typeof LiveDemo.Type>;

export const CatalogComponent = Schema.Struct({
  id: Schema.String,
  library: Schema.String,
  name: Schema.String,
  title: Schema.String,
  description: optional(Schema.String),
  category: optional(Schema.String),
  type: Schema.String,
  triggers: Strings,
  tech: Strings,
  engine: optional(Schema.String),
  dependencies: optional(Strings),
  docs: Schema.String,
  item: optional(Schema.String),
  install: optional(Schema.String),
  repo: optional(Schema.String),
  files: optional(Strings),
  preview: optional(Schema.String),
  live: optional(LiveDemo),
  note: optional(Schema.String),
  site: optional(Schema.String),
});
export type CatalogComponent = Types.DeepMutable<typeof CatalogComponent.Type>;

export const CatalogLibrary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  url: Schema.String,
  blurb: Schema.String,
  repo: optional(Schema.String),
  rev: optional(Schema.String),
  count: Schema.Finite,
});
export type CatalogLibrary = Types.DeepMutable<typeof CatalogLibrary.Type>;

export const Catalog = Schema.Struct({
  version: Schema.Literal(1),
  generatedAt: Schema.String,
  libraries: Schema.Array(CatalogLibrary),
  components: Schema.Array(CatalogComponent),
});
export type Catalog = Types.DeepMutable<typeof Catalog.Type>;
