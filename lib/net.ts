import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Context, Effect, Layer, Schema } from "effect";
import { ServerConfig } from "@/lib/effect/serverConfig";
import { readCapped } from "./capped";
import { isPrivateAddress } from "./ip";
import { pinnedFetch } from "./pinned";

const UA = "Mozilla/5.0 (compatible; QuireBot/0.1; +https://github.com/rickmff/quire)";
const DEFAULT_MAX_BYTES = 2_000_000;
const DEFAULT_TIMEOUT = 8000;
const MAX_REDIRECTS = 4;

export class UnsafeUrl extends Schema.TaggedError<UnsafeUrl>()("UnsafeUrl", { url: Schema.String }) {}

export class FetchFailed extends Schema.TaggedError<FetchFailed>()("FetchFailed", {
  url: Schema.String,
  reason: Schema.Literals(["unsafe", "network", "timeout", "status", "redirect", "body"]),
  status: Schema.optionalKey(Schema.Number),
}) {}

export type SendOptions = { readonly accept: string; readonly max: number; readonly timeout: number };
export type Reply = {
  readonly status: number;
  readonly location: string | null;
  readonly type: string;
  readonly text: string;
};
export type FetchOptions = { readonly accept?: string; readonly max?: number; readonly timeout?: number };
export type Page = { readonly url: string; readonly text: string; readonly type: string };

const parse = (raw: string, base?: URL) => {
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
};

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

const timedOut = (error: unknown) =>
  error instanceof Error &&
  (error.name === "TimeoutError" || (error.cause instanceof Error && error.cause.name === "TimeoutError"));

const failure = (url: URL) => (error: unknown) =>
  error instanceof FetchFailed
    ? error
    : new FetchFailed({
        url: url.href,
        reason:
          (error as NodeJS.ErrnoException | null)?.code === "EPRIVATE"
            ? "unsafe"
            : timedOut(error)
              ? "timeout"
              : "network",
      });

async function exchange(url: URL, options: SendOptions, signal: AbortSignal, skipDnsCheck: boolean): Promise<Reply> {
  const res = await pinnedFetch(url, {
    signal,
    skipDnsCheck,
    timeout: options.timeout,
    headers: { "user-agent": UA, accept: options.accept },
  });
  const head = {
    status: res.status,
    location: res.headers.get("location"),
    type: res.headers.get("content-type") ?? "",
  };
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return { ...head, text: "" };
  }
  const text = await readCapped(res, options.max);
  if (text === null) throw new FetchFailed({ url: url.href, reason: "body" });
  return { ...head, text };
}

export class Transport extends Context.Service<
  Transport,
  {
    resolve(host: string): Effect.Effect<ReadonlyArray<string>>;
    send(url: URL, options: SendOptions): Effect.Effect<Reply, FetchFailed>;
  }
>()("quire/lib/net/Transport") {
  static readonly layer = Layer.effect(
    Transport,
    Effect.gen(function* () {
      const { skipDnsCheck } = yield* ServerConfig;
      return Transport.of({
        resolve: (host) =>
          Effect.tryPromise(() => lookup(host, { all: true })).pipe(
            Effect.map((found) => found.map((entry) => entry.address)),
            Effect.orElseSucceed(() => []),
          ),
        send: (url, options) =>
          Effect.tryPromise({
            try: (signal) => exchange(url, options, signal, skipDnsCheck),
            catch: failure(url),
          }),
      });
    }),
  );
}

export class Net extends Context.Service<
  Net,
  {
    safeUrl(raw: string): Effect.Effect<URL, UnsafeUrl>;
    fetchText(raw: string, options?: FetchOptions): Effect.Effect<Page, FetchFailed>;
  }
>()("quire/lib/net/Net") {
  static readonly layer = Layer.effect(
    Net,
    Effect.gen(function* () {
      const { skipDnsCheck } = yield* ServerConfig;
      const transport = yield* Transport;

      const shape = (raw: string) => {
        const url = parse(raw);
        if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password)
          return null;
        const host = hostOf(url);
        if (host === "localhost" || host.endsWith(".localhost")) return null;
        if (!skipDnsCheck && isIP(host) && isPrivateAddress(host)) return null;
        return url;
      };

      const safeUrl = Effect.fn("Net.safeUrl")(function* (raw: string) {
        const url = shape(raw);
        if (!url) return yield* new UnsafeUrl({ url: raw });
        const host = hostOf(url);
        if (skipDnsCheck || isIP(host)) return url;
        const addresses = yield* transport.resolve(host);
        if (!addresses.length || addresses.some((address) => isPrivateAddress(address)))
          return yield* new UnsafeUrl({ url: raw });
        return url;
      });

      const fetchText = Effect.fn("Net.fetchText")(function* (raw: string, options: FetchOptions = {}) {
        const send = {
          accept: options.accept ?? "text/html",
          max: options.max ?? DEFAULT_MAX_BYTES,
          timeout: options.timeout ?? DEFAULT_TIMEOUT,
        };
        let target = raw;
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const url = shape(target);
          if (!url) return yield* new FetchFailed({ url: target, reason: "unsafe" });
          const reply = yield* transport.send(url, send).pipe(
            Effect.timeoutOrElse({
              duration: send.timeout,
              orElse: () => Effect.fail(new FetchFailed({ url: url.href, reason: "timeout" })),
            }),
          );
          if (reply.status >= 300 && reply.status < 400) {
            const next = reply.location ? parse(reply.location, url) : null;
            if (!next) return yield* new FetchFailed({ url: url.href, reason: "redirect", status: reply.status });
            target = next.href;
            continue;
          }
          if (reply.status < 200 || reply.status >= 300)
            return yield* new FetchFailed({ url: url.href, reason: "status", status: reply.status });
          return { url: url.href, text: reply.text, type: reply.type };
        }
        return yield* new FetchFailed({ url: raw, reason: "redirect" });
      });

      return Net.of({ safeUrl, fetchText });
    }),
  );
}
