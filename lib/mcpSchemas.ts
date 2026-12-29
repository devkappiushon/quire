import { Effect, Schema, SchemaTransformation } from "effect";
import { ENGINES, type EngineId } from "./engine";
import { FiltersOut, Full, LibrariesOut, ManyOut, RecommendOut, SearchOut, SourceOut } from "./mcpShapes";
import { MAX_IDS, TOOLS, type ToolName } from "./mcpTools";
import { TRIGGERS } from "./motion";

const TRIGGER_IDS = TRIGGERS.map((t) => t.id) as [string, ...string[]];
const ENGINE_IDS = Object.keys(ENGINES) as EngineId[];

const minLength = (n: number) => Schema.isMinLength(n, { toJsonSchema: () => ({ minLength: n }) });

const text = (max: number, description: string, min = 0) =>
  (min ? Schema.String.check(minLength(min), Schema.isMaxLength(max)) : Schema.String.check(Schema.isMaxLength(max)))
    .annotate({ description })
    .pipe(Schema.decode(SchemaTransformation.trim()), Schema.check(Schema.isMinLength(min)));

const count = (min: number, max: number | undefined, fallback: number, description: string) =>
  Schema.Int.check(
    max === undefined ? Schema.isGreaterThanOrEqualTo(min) : Schema.isBetween({ minimum: min, maximum: max }),
  )
    .annotate({ description, default: fallback })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(fallback)));

const componentId = text(
  160,
  "Quire component id, library/name, e.g. magicui/magic-card. Find ids with quire_search_components.",
  3,
);

const filters = {
  type: Schema.optionalKey(
    text(60, "Component type id, e.g. button, navbar, text-effect. quire_get_filters lists every id."),
  ),
  trigger: Schema.optionalKey(Schema.Literals(TRIGGER_IDS).annotate({ description: "What starts the motion." })),
  tech: Schema.optionalKey(
    text(40, "Animation tech, case-insensitive, e.g. GSAP, Motion, Three.js. quire_get_filters lists every value."),
  ),
  library: Schema.optionalKey(
    text(80, "Library id or name, e.g. magicui or Magic UI. quire_list_libraries lists them."),
  ),
  engine: Schema.optionalKey(text(40, `Headless engine behind the behavior, id or name: ${ENGINE_IDS.join(", ")}.`)),
};

export const Recommend = Schema.Struct({
  brief: text(
    500,
    "What you are building and the feel you want, e.g. 'pricing page with a playful toggle and card hover'.",
    3,
  ),
  perType: count(1, 8, 4, "References per component type, 1 to 8."),
});

export const Search = Schema.Struct({
  query: Schema.optionalKey(text(200, "Words, e.g. 'magnetic button', 'text scramble', 'dock'.")),
  ...filters,
  limit: count(1, 50, 12, "Results per page, 1 to 50."),
  offset: count(0, undefined, 0, "Results to skip. Pass next_offset from the last page."),
});

export const One = Schema.Struct({ id: componentId });

export const Many = Schema.Struct({
  ids: Schema.Array(componentId)
    .check(Schema.isMinLength(1), Schema.isMaxLength(MAX_IDS))
    .annotate({
      description: `Up to ${MAX_IDS} Quire component ids, e.g. ["magicui/magic-card", "shadcn/accordion"].`,
    }),
});

export const NoArgs = Schema.Record(Schema.String, Schema.Unknown);

export type RecommendArgs = typeof Recommend.Type;
export type SearchArgs = typeof Search.Type;
export type OneArgs = typeof One.Type;
export type ManyArgs = typeof Many.Type;

export const SCHEMAS = {
  quire_recommend: { input: Recommend, output: RecommendOut },
  quire_search_components: { input: Search, output: SearchOut },
  quire_get_component: { input: One, output: Full },
  quire_get_components: { input: Many, output: ManyOut },
  quire_get_component_source: { input: One, output: SourceOut },
  quire_get_filters: { input: NoArgs, output: FiltersOut },
  quire_list_libraries: { input: NoArgs, output: LibrariesOut },
} satisfies Record<ToolName, { input: Schema.Constraint; output: Schema.Constraint }>;

const jsonSchema = (s: Schema.Constraint, onExcessProperty: "ignore" | "error") => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(s, { onExcessProperty });
  const { additionalProperties, ...rest } = schema;
  return {
    ...(rest.type === "object" && !rest.properties ? { properties: {} } : {}),
    ...rest,
    ...(additionalProperties === undefined || additionalProperties === true ? {} : { additionalProperties }),
    ...(Object.keys(definitions).length ? { $defs: definitions } : {}),
  };
};

export const toolListFromSchemas = () =>
  TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: jsonSchema(SCHEMAS[t.name].input, "ignore"),
    outputSchema: jsonSchema(SCHEMAS[t.name].output, "error"),
    annotations: {
      title: t.title,
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: Boolean(t.openWorld),
    },
  }));
