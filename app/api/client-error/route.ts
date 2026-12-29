import { Effect } from "effect";
import { parseClientError } from "@/lib/clientError";
import { logError } from "@/lib/effect/log";
import { runRoute } from "@/lib/effect/runtime";
import { orTooMany, RateLimit } from "@/lib/rateLimit";
import { isCrossSite } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(req: Request) {
  return runRoute(
    "POST /api/client-error",
    Effect.gen(function* () {
      if (isCrossSite(req)) return new Response(null, { status: 403 });
      yield* (yield* RateLimit).take(req, "write");
      const error = parseClientError(yield* Effect.promise(() => req.text()));
      if (!error) return new Response(null, { status: 400 });
      yield* logError("client error", { kind: "client-error", ...error });
      return new Response(null, { status: 204 });
    }).pipe(orTooMany()),
  );
}
