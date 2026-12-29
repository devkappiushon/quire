import "server-only";
import { Cause, Config, Effect, Layer, Logger, ManagedRuntime } from "effect";
import { Net, Transport } from "@/lib/net";
import { ServerConfig } from "./serverConfig";

export const LoggerLayer = Layer.unwrap(
  Effect.gen(function* () {
    const env = yield* Config.String("NODE_ENV").pipe(Config.withDefault("development"));
    return Logger.layer([env === "production" ? Logger.withLeveledConsole(Logger.formatJson) : Logger.consolePretty()]);
  }),
);

export const ServerLayer = Layer.mergeAll(Net.layer.pipe(Layer.provide(Transport.layer)), LoggerLayer).pipe(
  Layer.provideMerge(ServerConfig.layer),
);

export type ServerServices = Layer.Success<typeof ServerLayer>;

export const memoMap = Layer.makeMemoMapUnsafe();

export const serverRuntime = ManagedRuntime.make(ServerLayer, { memoMap });

export const internalError = () => Response.json({ error: "internal" }, { status: 500 });

export const recoverRoute =
  (name: string) =>
  <E, R>(effect: Effect.Effect<Response, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) => Effect.logError(name, Cause.pretty(cause)).pipe(Effect.as(internalError()))),
    );

export const routeRunner =
  <R, ER>(runtime: ManagedRuntime.ManagedRuntime<R, ER>) =>
  <E>(name: string, effect: Effect.Effect<Response, E, R>) =>
    runtime.runPromise(effect.pipe(recoverRoute(name)));

export const runRoute = routeRunner(serverRuntime);
