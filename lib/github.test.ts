import { assert, describe, expect, it, vi } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { Headers, HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ServerConfig } from "@/lib/effect/serverConfig";
import { GitHub, GitHubFailed, GitHubOff, runGitHub } from "@/lib/github";

const TOKEN = { QUIRE_GITHUB_TOKEN: "t" };

const setup = (env: Record<string, string>, ...answers: Response[]) => {
  const sent: HttpClientRequest.HttpClientRequest[] = [];
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        sent.push(request);
        return HttpClientResponse.fromWeb(request, answers.shift() ?? Response.json({}));
      }),
    ),
  );
  const config = ServerConfig.fromEnv(env);
  return { sent, layer: GitHub.layer.pipe(Layer.provide(Layer.mergeAll(config, http))) };
};

const sentBody = (request: HttpClientRequest.HttpClientRequest) =>
  request.body instanceof HttpBody.Uint8Array ? JSON.parse(new TextDecoder().decode(request.body.body)) : undefined;

describe("GitHub", () => {
  it.effect("is off without a token and sends nothing", () => {
    const { sent, layer } = setup({});
    return Effect.gen(function* () {
      const gh = yield* GitHub;
      assert.isFalse(gh.enabled);
      assert.instanceOf(yield* Effect.flip(gh.blob(new Uint8Array())), GitHubOff);
      assert.strictEqual(sent.length, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("uploads a blob as base64 with the token", () => {
    const { sent, layer } = setup({ ...TOKEN, QUIRE_GITHUB_REPO: "o/r" }, Response.json({ sha: "b1" }));
    return Effect.gen(function* () {
      assert.strictEqual(yield* (yield* GitHub).blob(new TextEncoder().encode("hi")), "b1");
      const [request] = sent;
      assert.strictEqual(request.method, "POST");
      assert.strictEqual(request.url, "https://api.github.com/repos/o/r/git/blobs");
      assert.deepStrictEqual(Headers.get(request.headers, "authorization"), Option.some("Bearer t"));
      assert.deepStrictEqual(Headers.get(request.headers, "x-github-api-version"), Option.some("2022-11-28"));
      assert.deepStrictEqual(sentBody(request), { content: "aGk=", encoding: "base64" });
    }).pipe(Effect.provide(layer));
  });

  it.effect("opens a pull request from a tree on top of the parent commit, against the base branch", () => {
    const { sent, layer } = setup(
      { ...TOKEN, QUIRE_GITHUB_BASE: "dev" },
      Response.json({ tree: { sha: "t0" } }),
      Response.json({ sha: "t1" }),
      Response.json({ sha: "c1" }),
      Response.json({ ref: "refs/heads/import/x" }),
      Response.json({ html_url: "https://pr" }),
    );
    return Effect.gen(function* () {
      const url = yield* (yield* GitHub).openPullRequest({
        parent: "p0",
        branch: "import/x",
        title: "Import X",
        body: "",
        entries: [{ path: "a.json", sha: "b1" }],
      });
      assert.strictEqual(url, "https://pr");
      assert.deepStrictEqual(
        sent.map((r) => `${r.method} ${r.url.split("/repos/rickmff/quire")[1]}`),
        ["GET /git/commits/p0", "POST /git/trees", "POST /git/commits", "POST /git/refs", "POST /pulls"],
      );
      assert.deepStrictEqual(sentBody(sent[1]), {
        base_tree: "t0",
        tree: [{ path: "a.json", mode: "100644", type: "blob", sha: "b1" }],
      });
      assert.deepStrictEqual(sentBody(sent[3]), { ref: "refs/heads/import/x", sha: "c1" });
      assert.strictEqual(sentBody(sent[4]).base, "dev");
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails with the status when GitHub refuses", () => {
    const { layer } = setup(TOKEN, new Response("bad", { status: 422 }));
    return Effect.gen(function* () {
      const error = yield* Effect.flip((yield* GitHub).blob(new Uint8Array()));
      assert.instanceOf(error, GitHubFailed);
      assert.strictEqual(error.status, 422);
      assert.include(error.message, "POST /git/blobs 422: bad");
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails when GitHub answers with an unexpected shape", () => {
    const { layer } = setup(TOKEN, Response.json({ nope: 1 }));
    return Effect.gen(function* () {
      assert.instanceOf(yield* Effect.flip((yield* GitHub).blob(new Uint8Array())), GitHubFailed);
    }).pipe(Effect.provide(layer));
  });
});

describe("runGitHub", () => {
  it("fails with the caller's error and calls nothing while GitHub is off", async () => {
    vi.stubEnv("QUIRE_GITHUB_TOKEN", "");
    let called = false;
    const run = runGitHub(
      () => {
        called = true;
        return Effect.void;
      },
      () => new Error("off"),
    );
    await expect(run).rejects.toThrow("off");
    assert.isFalse(called);
    vi.unstubAllEnvs();
  });
});
