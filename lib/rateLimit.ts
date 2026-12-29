import "server-only";
import { Clock, Context, Effect, Layer, Option, Redacted, Schema } from "effect";
import { suspicious } from "@/lib/effect/log";
import { ServerConfig } from "@/lib/effect/serverConfig";
import { makeLimiter, tooMany, type RouteLimit } from "./limiter";

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", {
  route: Schema.String,
  client: Schema.String,
  retryAfter: Schema.Number,
}) {}

const secretOf = (config: ServerConfig["Service"]) =>
  Option.getOrUndefined(Option.map(config.proxySecret, Redacted.value));

export class RateLimit extends Context.Service<
  RateLimit,
  {
    readonly client: (req: Request) => string;
    readonly take: (req: Request, route: RouteLimit, cost?: number) => Effect.Effect<void, RateLimited>;
  }
>()("quire/lib/rateLimit/RateLimit") {
  static readonly layer = Layer.effect(
    RateLimit,
    Effect.gen(function* () {
      const limiter = makeLimiter(secretOf(yield* ServerConfig));

      const take = Effect.fnUntraced(function* (req: Request, route: RouteLimit, cost = 1) {
        const who = limiter.client(req);
        const retryAfter = limiter.take(who, route, cost, yield* Clock.currentTimeMillis);
        if (retryAfter === 0) return;
        yield* suspicious({ reason: "rate-limited", route, client: who });
        return yield* new RateLimited({ route, client: who, retryAfter });
      });

      return RateLimit.of({ client: limiter.client, take });
    }),
  );
}

export const orTooMany =
  (headers: Record<string, string> = {}) =>
  <E, R>(effect: Effect.Effect<Response, E, R>): Effect.Effect<Response, Exclude<E, RateLimited>, R> =>
    Effect.catch(effect, (error) =>
      error instanceof RateLimited
        ? Effect.succeed(tooMany(error.retryAfter, headers))
        : Effect.fail(error as Exclude<E, RateLimited>),
    );
