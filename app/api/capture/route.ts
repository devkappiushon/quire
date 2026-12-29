import { Effect, Option, Schema } from "effect";
import { Capture, runCaptureRoute } from "@/lib/capture";
import { Net } from "@/lib/net";
import { clientAddress, rateLimited } from "@/lib/rateLimit";
import { isCrossSite, logSuspicious } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CaptureRequest = Schema.Struct({ url: Schema.String });
const readRequest = Schema.decodeUnknownOption(CaptureRequest);

export async function POST(req: Request) {
  return runCaptureRoute(
    "POST /api/capture",
    Effect.gen(function* () {
      const capture = yield* Capture;
      if (!capture.enabled) return Response.json({ error: "off" }, { status: 404 });
      if (isCrossSite(req)) {
        logSuspicious({ reason: "cross-site", route: "capture", client: clientAddress(req) });
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      const limited = rateLimited(req, "capture");
      if (limited) return limited;
      const body = readRequest(yield* Effect.promise(() => req.json().catch(() => null)));
      const net = yield* Net;
      const url = Option.isSome(body) ? yield* Effect.option(net.safeUrl(body.value.url)) : Option.none<URL>();
      if (Option.isNone(url)) return Response.json({ error: "bad-url" }, { status: 400 });
      return yield* capture.shoot(url.value.href).pipe(
        Effect.map((out) => Response.json(out)),
        Effect.catch((error) =>
          Effect.logWarning("capture failed", error).pipe(
            Effect.as(Response.json({ error: "failed" }, { status: 502 })),
          ),
        ),
      );
    }),
  );
}
