import { Effect } from "effect";
import { Capture, runCaptureRoute } from "@/lib/capture";

export const dynamic = "force-dynamic";

export async function GET() {
  return runCaptureRoute(
    "GET /api/status",
    Effect.gen(function* () {
      const capture = yield* Capture;
      return Response.json({ capture: capture.enabled });
    }),
  );
}
