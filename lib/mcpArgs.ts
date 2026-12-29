export type InputSchema = {
  readonly type?: string;
  readonly properties?: Readonly<Record<string, InputSchema>>;
  readonly required?: readonly string[];
  readonly items?: InputSchema;
  readonly enum?: readonly unknown[];
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly default?: unknown;
};

export type Decoded =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly issues: string[] };

const FAILED = Symbol("failed");

const where = (path: string) => path || "arguments";

const join = (path: string, key: string | number) => (path ? `${path}.${key}` : String(key));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function decodeString(schema: InputSchema, value: unknown, path: string, issues: string[]): unknown {
  if (typeof value !== "string") return fail(issues, path, "Expected a string");
  if (schema.enum)
    return schema.enum.includes(value) ? value : fail(issues, path, `Expected one of ${schema.enum.join(", ")}`);
  const { minLength = 0, maxLength = Infinity } = schema;
  if (value.length > maxLength) return fail(issues, path, `Expected at most ${maxLength} characters`);
  if (value.length < minLength) return fail(issues, path, `Expected at least ${minLength} characters`);
  const trimmed = value.trim();
  if (trimmed.length < minLength) return fail(issues, path, `Expected at least ${minLength} characters besides spaces`);
  return trimmed;
}

function decodeInteger(schema: InputSchema, value: unknown, path: string, issues: string[]): unknown {
  if (typeof value !== "number" || !Number.isInteger(value)) return fail(issues, path, "Expected an integer");
  const { minimum = -Infinity, maximum = Infinity } = schema;
  if (value < minimum || value > maximum)
    return fail(
      issues,
      path,
      maximum === Infinity ? `Expected at least ${minimum}` : `Expected a value from ${minimum} to ${maximum}`,
    );
  return value;
}

function decodeArray(schema: InputSchema, value: unknown, path: string, issues: string[]): unknown {
  if (!Array.isArray(value)) return fail(issues, path, "Expected an array");
  const { minItems = 0, maxItems = Infinity } = schema;
  if (value.length < minItems || value.length > maxItems)
    return fail(issues, path, `Expected ${minItems} to ${maxItems} items`);
  const out: unknown[] = [];
  let failed = false;
  value.forEach((item, i) => {
    const decoded = schema.items ? decodeValue(schema.items, item, join(path, i), issues) : item;
    if (decoded === FAILED) failed = true;
    else out.push(decoded);
  });
  return failed ? FAILED : out;
}

function decodeObject(schema: InputSchema, value: unknown, path: string, issues: string[]): unknown {
  if (!isRecord(value)) return fail(issues, path, "Expected an object");
  const properties = schema.properties ?? {};
  const keys = Object.keys(properties);
  if (!keys.length) return { ...value };
  const required = schema.required ?? [];
  const out: Record<string, unknown> = {};
  let failed = false;
  for (const key of keys) {
    const field = properties[key];
    if (!Object.hasOwn(value, key)) {
      if ("default" in field) out[key] = field.default;
      else if (required.includes(key)) {
        fail(issues, join(path, key), "Missing key");
        failed = true;
      }
      continue;
    }
    const decoded = decodeValue(field, value[key], join(path, key), issues);
    if (decoded === FAILED) failed = true;
    else out[key] = decoded;
  }
  return failed ? FAILED : out;
}

function decodeValue(schema: InputSchema, value: unknown, path: string, issues: string[]): unknown {
  switch (schema.type) {
    case "object":
      return decodeObject(schema, value, path, issues);
    case "array":
      return decodeArray(schema, value, path, issues);
    case "string":
      return decodeString(schema, value, path, issues);
    case "integer":
      return decodeInteger(schema, value, path, issues);
    default:
      return fail(issues, path, `Unsupported schema type ${String(schema.type)}`);
  }
}

function fail(issues: string[], path: string, message: string): typeof FAILED {
  issues.push(`${where(path)}: ${message}`);
  return FAILED;
}

export function decodeArgs(schema: InputSchema, value: unknown): Decoded {
  const issues: string[] = [];
  const decoded = decodeValue(schema, value, "", issues);
  return decoded === FAILED ? { ok: false, issues } : { ok: true, value: decoded };
}
