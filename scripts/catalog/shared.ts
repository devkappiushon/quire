import { fileURLToPath } from "node:url";
import * as Schema from "effect/Schema";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export class BuildFailed extends Schema.TaggedError<BuildFailed>()("BuildFailed", {
  message: Schema.String,
}) {}
