import "server-only";
import { Config, Context, Effect, Layer, Option, Redacted } from "effect";

const text = (name: string) => Config.option(Config.String(name));

const secret = (name: string) => text(name).pipe(Config.map(Option.map((value: string) => Redacted.make(value))));

const textOr = (name: string, fallback: string) => text(name).pipe(Config.map(Option.getOrElse(() => fallback)));

export type CaptureService = { readonly url: string; readonly token: Redacted.Redacted<string> };

export class ServerConfig extends Context.Service<
  ServerConfig,
  {
    readonly capture: Option.Option<CaptureService>;
    readonly proxySecret: Option.Option<Redacted.Redacted<string>>;
    readonly adminToken: Option.Option<Redacted.Redacted<string>>;
    readonly githubToken: Option.Option<Redacted.Redacted<string>>;
    readonly githubRepo: string;
    readonly githubBase: string;
    readonly revision: string;
    readonly skipDnsCheck: boolean;
  }
>()("quire/lib/effect/serverConfig/ServerConfig") {
  static readonly layer = Layer.effect(
    ServerConfig,
    Effect.gen(function* () {
      const captureUrl = yield* text("QUIRE_CAPTURE_URL");
      const captureToken = yield* secret("QUIRE_CAPTURE_TOKEN");
      return ServerConfig.of({
        capture: Option.all({ url: captureUrl, token: captureToken }),
        proxySecret: yield* secret("QUIRE_PROXY_SECRET"),
        adminToken: yield* secret("QUIRE_ADMIN_TOKEN"),
        githubToken: yield* secret("QUIRE_GITHUB_TOKEN"),
        githubRepo: yield* textOr("QUIRE_GITHUB_REPO", "rickmff/quire"),
        githubBase: yield* textOr("QUIRE_GITHUB_BASE", "main"),
        revision: yield* textOr("VERCEL_GIT_COMMIT_SHA", "main"),
        skipDnsCheck: Option.contains(yield* text("QUIRE_SKIP_DNS_CHECK"), "1"),
      });
    }),
  );
}
