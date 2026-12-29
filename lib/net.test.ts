import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, assert, beforeAll, describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Deferred, Effect, Exit, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { ServerConfig } from "@/lib/effect/serverConfig";
import { readCapped } from "./capped";
import { type FetchFailed, Net, type Reply, Transport } from "./net";

const ADDRESSES: Record<string, string> = {
  "public.example": "93.184.216.34",
  "rebind.example": "10.0.0.7",
  "metadata.example": "169.254.169.254",
};

const reply = (status: number, over: Partial<Reply> = {}): Reply => ({
  status,
  location: null,
  type: "text/html",
  text: "",
  ...over,
});

const config = (env: Record<string, string>) =>
  ServerConfig.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))));

const setup = (answer: (url: URL) => Effect.Effect<Reply, FetchFailed>, env: Record<string, string> = {}) => {
  const sent: string[] = [];
  const resolved: string[] = [];
  const transport = Layer.succeed(
    Transport,
    Transport.of({
      resolve: (host) =>
        Effect.sync(() => {
          resolved.push(host);
          return ADDRESSES[host] ? [ADDRESSES[host]] : [];
        }),
      send: (url) =>
        Effect.suspend(() => {
          sent.push(url.href);
          return answer(url);
        }),
    }),
  );
  return { sent, resolved, layer: Net.layer.pipe(Layer.provide(Layer.mergeAll(transport, config(env)))) };
};

describe("Net.safeUrl", () => {
  const { layer } = setup(() => Effect.succeed(reply(200)));

  it.effect("accepts a public http or https link", () =>
    Effect.gen(function* () {
      const url = yield* (yield* Net).safeUrl("https://public.example/docs");
      assert.strictEqual(url.href, "https://public.example/docs");
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ftp://public.example/",
    "http://localhost:3000/",
    "http://app.localhost/",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://[::ffff:10.0.0.1]/",
    "http://2130706433/",
    "http://rebind.example/",
    "http://metadata.example/latest",
    "https://user:secret@public.example/",
    "https://unknown.example/",
    "not a url",
  ])("refuses %s", (raw) =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit((yield* Net).safeUrl(raw));
      assert.isTrue(Exit.isFailure(exit));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("skips the address check, and only it, when the DNS check is off", () => {
    const open = setup(() => Effect.succeed(reply(200)), { QUIRE_SKIP_DNS_CHECK: "1" });
    return Effect.gen(function* () {
      const net = yield* Net;
      assert.strictEqual((yield* net.safeUrl("http://127.0.0.1:4000/")).href, "http://127.0.0.1:4000/");
      assert.isTrue(Exit.isFailure(yield* Effect.exit(net.safeUrl("http://localhost:4000/"))));
      assert.isTrue(Exit.isFailure(yield* Effect.exit(net.safeUrl("file:///etc/passwd"))));
    }).pipe(Effect.provide(open.layer));
  });
});

describe("Net.fetchText", () => {
  it.effect("follows a redirect to another public page", () => {
    const { sent, layer } = setup((url) =>
      Effect.succeed(
        url.pathname === "/start" ? reply(301, { location: "/moved" }) : reply(200, { text: "<html>ok</html>" }),
      ),
    );
    return Effect.gen(function* () {
      const page = yield* (yield* Net).fetchText("https://public.example/start");
      assert.deepStrictEqual(page, { url: "https://public.example/moved", text: "<html>ok</html>", type: "text/html" });
      assert.deepStrictEqual(sent, ["https://public.example/start", "https://public.example/moved"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("stops at a redirect into a private network", () => {
    const { sent, layer } = setup(() => Effect.succeed(reply(302, { location: "http://169.254.169.254/" })));
    return Effect.gen(function* () {
      const error = yield* Effect.flip((yield* Net).fetchText("https://public.example/"));
      assert.strictEqual(error.reason, "unsafe");
      assert.strictEqual(sent.length, 1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("gives up after too many redirects", () => {
    const { sent, layer } = setup(() => Effect.succeed(reply(302, { location: "/again" })));
    return Effect.gen(function* () {
      const error = yield* Effect.flip((yield* Net).fetchText("https://public.example/"));
      assert.strictEqual(error.reason, "redirect");
      assert.strictEqual(sent.length, 5);
    }).pipe(Effect.provide(layer));
  });

  it.effect("leaves the address of a host name to the transport, which checks it when it connects", () => {
    const { sent, resolved, layer } = setup(() => Effect.succeed(reply(200)));
    return Effect.gen(function* () {
      yield* (yield* Net).fetchText("https://public.example/a");
      assert.deepStrictEqual(sent, ["https://public.example/a"]);
      assert.deepStrictEqual(resolved, []);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reports the status of a page that is not there", () => {
    const { layer } = setup(() => Effect.succeed(reply(404)));
    return Effect.gen(function* () {
      const error = yield* Effect.flip((yield* Net).fetchText("https://public.example/gone"));
      assert.strictEqual(error.reason, "status");
      assert.strictEqual(error.status, 404);
    }).pipe(Effect.provide(layer));
  });

  it.effect("gives up on a page that does not answer in time", () => {
    const { layer } = setup(() => Effect.never);
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.flip((yield* Net).fetchText("https://public.example/", { timeout: 5000 })),
      );
      yield* TestClock.adjust("5 seconds");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual(error.reason, "timeout");
    }).pipe(Effect.provide(layer));
  });
});

describe("Transport", () => {
  let server: Server;
  let port = 0;
  const closed = new Map<string, () => void>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/hang") {
        req.socket.once("close", () => closed.get("/hang")?.());
        return;
      }
      if (req.url === "/big") return res.writeHead(200, { "content-type": "text/plain" }).end("a".repeat(5000));
      res.writeHead(404).end("missing");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  const live = (env: Record<string, string>) => Transport.layer.pipe(Layer.provide(config(env)));
  const OPEN = { QUIRE_SKIP_DNS_CHECK: "1" };
  const send = (path: string, options: { host?: string; max?: number; timeout?: number } = {}) =>
    Effect.gen(function* () {
      const transport = yield* Transport;
      return yield* transport.send(new URL(`http://${options.host ?? "127.0.0.1"}:${port}${path}`), {
        accept: "text/plain",
        max: options.max ?? 100_000,
        timeout: options.timeout ?? 2000,
      });
    });

  it.live("reads a page and stops at the byte limit", () =>
    Effect.gen(function* () {
      const big = yield* send("/big", { max: 1000 });
      assert.strictEqual(big.status, 200);
      assert.strictEqual(big.text.length, 1000);
      const missing = yield* send("/nope");
      assert.deepStrictEqual([missing.status, missing.text], [404, ""]);
    }).pipe(Effect.provide(live(OPEN))),
  );

  it.live("refuses a host that resolves to a private address", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(send("/big", { host: "localhost" }));
      assert.strictEqual(error.reason, "unsafe");
    }).pipe(Effect.provide(live({}))),
  );

  it.live("reports a page that does not answer as a timeout", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(send("/hang", { timeout: 200 }));
      assert.strictEqual(error.reason, "timeout");
    }).pipe(Effect.provide(live(OPEN))),
  );

  it.live("closes the connection when the read is interrupted", () =>
    Effect.gen(function* () {
      const gone = yield* Deferred.make<void>();
      closed.set("/hang", () => Deferred.doneUnsafe(gone, Exit.void));
      const fiber = yield* Effect.forkChild(send("/hang", { timeout: 30_000 }));
      yield* Effect.sleep("100 millis");
      yield* Fiber.interrupt(fiber);
      yield* Deferred.await(gone).pipe(Effect.timeout("2 seconds"));
    }).pipe(Effect.provide(live(OPEN))),
  );
});

describe("readCapped", () => {
  it("stops reading at the byte limit", async () => {
    const res = new Response("a".repeat(5000));
    expect(await readCapped(res, 1000)).toHaveLength(1000);
  });

  it("returns the whole body when it fits", async () => {
    expect(await readCapped(new Response("short"), 1000)).toBe("short");
  });
});
