import { Schema } from "effect";
import { libraryName, typeById } from "./catalog";
import type { CatalogComponent } from "./catalog/schema";
import { triggerById } from "./motion";
import { UI_SDK_DOCS, engineName, uiSdkParts } from "./engine";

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

export function card(c: CatalogComponent): typeof Card.Type {
  return {
    id: c.id,
    title: c.title,
    library: libraryName(c),
    type: typeById(c.type).name,
    ...(c.triggers.length ? { motion: c.triggers.map((t) => triggerById(t)?.name ?? t) } : {}),
    ...(c.tech.length ? { tech: c.tech } : {}),
    ...(c.engine ? { engine: engineName(c.engine) } : {}),
    ...(c.description ? { description: c.description } : {}),
    ...(c.note ? { note: c.note } : {}),
    docs: c.docs,
    ...(c.install ? { install: c.install } : {}),
  };
}

export function full(c: CatalogComponent, base: string): typeof Full.Type {
  return {
    ...card(c),
    ...(c.category ? { siteCategory: c.category } : {}),
    ...(c.dependencies?.length ? { dependencies: c.dependencies } : {}),
    ...(c.preview ? { preview: c.preview.startsWith("/") ? `${base}${c.preview}` : c.preview } : {}),
    ...(c.live ? { liveDemo: `${base}${c.live.src}` } : {}),
    sourceAvailable: Boolean(c.item || (c.repo && c.files?.length)),
    ...uiSdk(c),
  };
}

function uiSdk(c: CatalogComponent) {
  const parts = uiSdkParts(c);
  if (!parts.length || c.engine === "ui-sdk") return {};
  return {
    rebuildWithUiSdk: {
      imports: parts.map((p) => `@ui-sdk/react/${p}`),
      docs: UI_SDK_DOCS,
      how: `Keep the look and motion of this reference and take the behavior (focus, keyboard, dismissal, ARIA) from UI SDK${c.engine ? ` instead of ${engineName(c.engine)}` : ""}.`,
    },
  };
}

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
