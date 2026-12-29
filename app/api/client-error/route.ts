import { Effect } from "effect";
import { parseClientError } from "@/lib/clientError";
import { runRoute } from "@/lib/effect/runtime";
import { rateLimited } from "@/lib/rateLimit";
import { isCrossSite } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(req: Request) {
  return runRoute(
    "POST /api/client-error",
    Effect.gen(function* () {
      if (isCrossSite(req)) return new Response(null, { status: 403 });
      const limited = rateLimited(req, "write");
      if (limited) return limited;
      const error = parseClientError(yield* Effect.promise(() => req.text()));
      if (!error) return new Response(null, { status: 400 });
      yield* Effect.logError("client error").pipe(Effect.annotateLogs({ kind: "client-error", ...error }));
      return new Response(null, { status: 204 });
    }),
  );
}
