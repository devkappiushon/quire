import "server-only";
import { Context, Layer, Option, Redacted } from "effect";

export type Env = Readonly<Record<string, string | undefined>>;

export type CaptureService = { readonly url: string; readonly token: Redacted.Redacted<string> };

const text = (env: Env, name: string) => Option.fromNullishOr(env[name] || undefined);

const secret = (env: Env, name: string) => Option.map(text(env, name), (value) => Redacted.make(value));

const textOr = (env: Env, name: string, fallback: string) => Option.getOrElse(text(env, name), () => fallback);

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
  static readonly read = (env: Env) =>
    ServerConfig.of({
      capture: Option.all({ url: text(env, "QUIRE_CAPTURE_URL"), token: secret(env, "QUIRE_CAPTURE_TOKEN") }),
      proxySecret: secret(env, "QUIRE_PROXY_SECRET"),
      adminToken: secret(env, "QUIRE_ADMIN_TOKEN"),
      githubToken: secret(env, "QUIRE_GITHUB_TOKEN"),
      githubRepo: textOr(env, "QUIRE_GITHUB_REPO", "rickmff/quire"),
      githubBase: textOr(env, "QUIRE_GITHUB_BASE", "main"),
      revision: textOr(env, "VERCEL_GIT_COMMIT_SHA", "main"),
      skipDnsCheck: env.QUIRE_SKIP_DNS_CHECK === "1",
    });

  static readonly fromEnv = (env: Env) => Layer.sync(ServerConfig, () => ServerConfig.read(env));

  static readonly layer = ServerConfig.fromEnv(process.env);
}
