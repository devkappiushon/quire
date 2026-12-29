import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Layer, Option } from "effect";
import { Headers, HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { Capture } from "@/lib/capture";
import { ServerConfig } from "@/lib/effect/serverConfig";

const SERVICE = { QUIRE_CAPTURE_URL: "https://c.dev/", QUIRE_CAPTURE_TOKEN: "t" };

const setup = (userAdds: boolean, env: Record<string, string>, answer: () => Response) => {
  const sent: HttpClientRequest.HttpClientRequest[] = [];
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        sent.push(request);
        return HttpClientResponse.fromWeb(request, answer());
      }),
    ),
  );
  const config = ServerConfig.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))));
  const layer = Capture.layerFor(userAdds).pipe(Layer.provide(Layer.mergeAll(config, http)));
  return { sent, layer };
};

const bodyText = (request: HttpClientRequest.HttpClientRequest) =>
  request.body instanceof HttpBody.Uint8Array ? new TextDecoder().decode(request.body.body) : "";

describe("Capture", () => {
  it.effect("is off while adding by link is off, even with a capture service", () => {
    const { sent, layer } = setup(false, SERVICE, () => Response.json({ image: "i.webp" }));
    return Effect.gen(function* () {
      const capture = yield* Capture;
      assert.isFalse(capture.enabled);
      const exit = yield* Effect.exit(capture.shoot("https://x.dev"));
      assert.isTrue(Exit.isFailure(exit));
      assert.strictEqual(sent.length, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("is off without a token", () => {
    const { layer } = setup(true, { QUIRE_CAPTURE_URL: "https://c.dev" }, () => Response.json({}));
    return Effect.gen(function* () {
      assert.isFalse((yield* Capture).enabled);
    }).pipe(Effect.provide(layer));
  });

  it.effect("posts the link with the token when it is on", () => {
    const { sent, layer } = setup(true, SERVICE, () => Response.json({ image: "i.webp" }));
    return Effect.gen(function* () {
      const capture = yield* Capture;
      assert.isTrue(capture.enabled);
      assert.deepStrictEqual(yield* capture.shoot("https://x.dev"), { image: "i.webp" });
      const [request] = sent;
      assert.strictEqual(request.url, "https://c.dev/capture");
      assert.strictEqual(request.method, "POST");
      assert.deepStrictEqual(Headers.get(request.headers, "authorization"), Option.some("Bearer t"));
      assert.deepStrictEqual(JSON.parse(bodyText(request)), { url: "https://x.dev" });
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails when the service answers an error or an unknown shape", () =>
    Effect.gen(function* () {
      for (const answer of [() => new Response("down", { status: 503 }), () => Response.json({ img: 1 })]) {
        const { layer } = setup(true, SERVICE, answer);
        const error = yield* Effect.gen(function* () {
          return yield* Effect.flip((yield* Capture).shoot("https://x.dev"));
        }).pipe(Effect.provide(layer));
        assert.strictEqual(error._tag, "CaptureFailed");
      }
    }),
  );
});
