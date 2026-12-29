import "server-only";
import { Context, Effect, Layer, ManagedRuntime, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { USER_ADDS } from "@/lib/features";
import { memoMap, routeRunner, ServerLayer } from "@/lib/effect/runtime";
import { ServerConfig } from "@/lib/effect/serverConfig";

export const Captured = Schema.Struct({ image: Schema.String });

export class CaptureOff extends Schema.TaggedError<CaptureOff>()("CaptureOff", {}) {}

export class CaptureFailed extends Schema.TaggedError<CaptureFailed>()("CaptureFailed", {
  cause: Schema.Defect(),
}) {}

export class Capture extends Context.Service<
  Capture,
  {
    readonly enabled: boolean;
    shoot(url: string): Effect.Effect<typeof Captured.Type, CaptureOff | CaptureFailed>;
  }
>()("quire/lib/capture/Capture") {
  static readonly layerFor = (userAdds: boolean) =>
    Layer.effect(
      Capture,
      Effect.gen(function* () {
        const config = yield* ServerConfig;
        const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
        const service = userAdds ? config.capture : Option.none();

        const shoot = Effect.fn("Capture.shoot")(function* (url: string) {
          if (Option.isNone(service)) return yield* new CaptureOff();
          return yield* HttpClientRequest.post(`${service.value.url.replace(/\/$/, "")}/capture`).pipe(
            HttpClientRequest.bearerToken(service.value.token),
            HttpClientRequest.bodyJsonUnsafe({ url }),
            client.execute,
            Effect.flatMap(HttpClientResponse.schemaBodyJson(Captured)),
            Effect.timeout("60 seconds"),
            Effect.mapError((cause) => new CaptureFailed({ cause })),
          );
        });

        return Capture.of({ enabled: Option.isSome(service), shoot });
      }),
    );

  static readonly layer = Capture.layerFor(USER_ADDS);
}

export const captureRuntime = ManagedRuntime.make(
  Layer.mergeAll(ServerLayer, Capture.layer.pipe(Layer.provide(Layer.mergeAll(ServerLayer, FetchHttpClient.layer)))),
  { memoMap },
);

export const runCaptureRoute = routeRunner(captureRuntime);
