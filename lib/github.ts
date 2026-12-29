import "server-only";
import { Context, Effect, Layer, ManagedRuntime, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { memoMap, ServerLayer } from "@/lib/effect/runtime";
import { ServerConfig } from "@/lib/effect/serverConfig";

export class GitHubOff extends Schema.TaggedError<GitHubOff>()("GitHubOff", {}) {}

export class GitHubFailed extends Schema.TaggedError<GitHubFailed>()("GitHubFailed", {
  message: Schema.String,
  status: Schema.optionalKey(Schema.Number),
}) {}

export type TreeEntry = { readonly path: string; readonly sha: string | null };

export type PullRequest = {
  readonly parent: string;
  readonly branch: string;
  readonly title: string;
  readonly body: string;
  readonly entries: readonly TreeEntry[];
};

const Sha = Schema.Struct({ sha: Schema.String });
const Commit = Schema.Struct({ tree: Sha });
const Pull = Schema.Struct({ html_url: Schema.String });

const API = "https://api.github.com";

export class GitHub extends Context.Service<
  GitHub,
  {
    readonly enabled: boolean;
    readonly repo: string;
    readonly base: string;
    blob(content: Uint8Array): Effect.Effect<string, GitHubOff | GitHubFailed>;
    openPullRequest(pull: PullRequest): Effect.Effect<string, GitHubOff | GitHubFailed>;
  }
>()("quire/lib/github/GitHub") {
  static readonly layer = Layer.effect(
    GitHub,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const http = yield* HttpClient.HttpClient;
      const repo = config.githubRepo;

      const call = <S extends Schema.Constraint>(method: "GET" | "POST", path: string, answer: S, body?: unknown) =>
        Effect.gen(function* () {
          if (Option.isNone(config.githubToken)) return yield* new GitHubOff();
          const where = `GitHub ${method} ${path}`;
          const request = HttpClientRequest.make(method)(`${API}/repos/${repo}${path}`).pipe(
            HttpClientRequest.bearerToken(config.githubToken.value),
            HttpClientRequest.setHeaders({
              accept: "application/vnd.github+json",
              "x-github-api-version": "2022-11-28",
            }),
          );
          const response = yield* http
            .execute(body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body))
            .pipe(Effect.mapError((error) => new GitHubFailed({ message: `${where}: ${error.message}` })));
          if (response.status < 200 || response.status >= 300) {
            const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
            return yield* new GitHubFailed({
              message: `${where} ${response.status}: ${text.slice(0, 200)}`,
              status: response.status,
            });
          }
          return yield* HttpClientResponse.schemaBodyJson(answer)(response).pipe(
            Effect.mapError((error) => new GitHubFailed({ message: `${where}: ${error.message}` })),
          );
        });

      const blob = Effect.fn("GitHub.blob")(function* (content: Uint8Array) {
        const { sha } = yield* call("POST", "/git/blobs", Sha, {
          content: Buffer.from(content).toString("base64"),
          encoding: "base64",
        });
        return sha;
      });

      const openPullRequest = Effect.fn("GitHub.openPullRequest")(function* (pull: PullRequest) {
        const parent = yield* call("GET", `/git/commits/${pull.parent}`, Commit);
        const tree = yield* call("POST", "/git/trees", Sha, {
          base_tree: parent.tree.sha,
          tree: pull.entries.map((e) => ({ path: e.path, mode: "100644", type: "blob", sha: e.sha })),
        });
        const commit = yield* call("POST", "/git/commits", Sha, {
          message: pull.title,
          tree: tree.sha,
          parents: [pull.parent],
        });
        yield* call("POST", "/git/refs", Schema.Unknown, { ref: `refs/heads/${pull.branch}`, sha: commit.sha });
        const opened = yield* call("POST", "/pulls", Pull, {
          title: pull.title,
          head: pull.branch,
          base: config.githubBase,
          body: pull.body,
        });
        return opened.html_url;
      });

      return GitHub.of({
        enabled: Option.isSome(config.githubToken),
        repo,
        base: config.githubBase,
        blob,
        openPullRequest,
      });
    }),
  );
}

export const githubRuntime = ManagedRuntime.make(
  Layer.mergeAll(ServerLayer, GitHub.layer.pipe(Layer.provide(Layer.mergeAll(ServerLayer, FetchHttpClient.layer)))),
  { memoMap },
);

export const runGitHub = <A, E>(use: (gh: GitHub["Service"]) => Effect.Effect<A, E>, whenOff: () => Error) =>
  githubRuntime.runPromise(
    Effect.gen(function* () {
      const gh = yield* GitHub;
      if (!gh.enabled) return yield* Effect.fail(whenOff());
      return yield* use(gh);
    }),
  );
