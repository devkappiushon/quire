import { randomUUID } from "node:crypto";
import { Effect, Option, Redacted } from "effect";
import { start } from "workflow/api";
import { runRoute } from "@/lib/effect/runtime";
import { ServerConfig } from "@/lib/effect/serverConfig";
import { isAdmin, parseRequest } from "@/lib/imports";
import { orTooMany, RateLimit } from "@/lib/rateLimit";
import { suspicious } from "@/lib/effect/log";
import { importLibrary } from "@/workflows/import-library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return runRoute(
    "POST /api/library-imports",
    Effect.gen(function* () {
      const limits = yield* RateLimit;
      yield* limits.take(req, "write");
      const config = yield* ServerConfig;
      if (!isAdmin(req, Option.getOrUndefined(Option.map(config.adminToken, Redacted.value)))) {
        yield* suspicious({ reason: "not-admin", route: "library-imports", client: limits.client(req) });
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      const request = parseRequest(yield* Effect.promise(() => req.json().catch(() => null)));
      if (!request) return Response.json({ error: "bad-request" }, { status: 400 });
      const importId = randomUUID().replace(/-/g, "").slice(0, 16);
      const run = yield* Effect.promise(() =>
        start(importLibrary, [importId, request, config.githubRepo, config.revision]),
      );
      return Response.json({ importId, runId: run.runId }, { status: 202 });
    }).pipe(orTooMany()),
  );
}
