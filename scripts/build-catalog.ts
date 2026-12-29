import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import { buildCatalog } from "./catalog/build.ts";
import { Git } from "./catalog/git.ts";

const command = Command.make(
  "build-catalog",
  {
    ids: Argument.String("id").pipe(
      Argument.withDescription("Rebuild only these libraries and keep the others as they are"),
      Argument.variadic(),
    ),
  },
  ({ ids }) =>
    buildCatalog(ids).pipe(
      Effect.catchTag("BuildFailed", (e) =>
        Effect.andThen(
          Console.error(e.message),
          Effect.sync(() => {
            process.exitCode = 1;
          }),
        ),
      ),
    ),
).pipe(Command.withDescription("Builds lib/catalog/data.json from each library's registry.json"));

Command.run(command, { version: "1" }).pipe(
  Effect.provide(Git.layer.pipe(Layer.provideMerge(BunServices.layer))),
  BunRuntime.runMain,
);
