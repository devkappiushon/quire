import "server-only";
import { Cause, Config, Effect, Layer, Logger, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Capture } from "@/lib/capture";
import { ServerConfig } from "./serverConfig";

export const LoggerLayer = Layer.unwrap(
  Effect.gen(function* () {
    const env = yield* Config.String("NODE_ENV").pipe(Config.withDefault("development"));
    return Logger.layer([env === "production" ? Logger.withLeveledConsole(Logger.formatJson) : Logger.consolePretty()]);
  }),
);

const BaseLayer = Layer.mergeAll(ServerConfig.layer, FetchHttpClient.layer);

export const ServerLayer = Layer.mergeAll(Capture.layer.pipe(Layer.provide(BaseLayer)), BaseLayer, LoggerLayer);

export type ServerServices = Layer.Success<typeof ServerLayer>;

export const serverRuntime = ManagedRuntime.make(ServerLayer);

export const internalError = () => Response.json({ error: "internal" }, { status: 500 });

export const recoverRoute =
  (name: string) =>
  <E, R>(effect: Effect.Effect<Response, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) => Effect.logError(name, Cause.pretty(cause)).pipe(Effect.as(internalError()))),
      Effect.withSpan(name),
    );

export const runRoute = <E>(name: string, effect: Effect.Effect<Response, E, ServerServices>) =>
  serverRuntime.runPromise(effect.pipe(recoverRoute(name)));
