import { Effect } from "effect";
import { Capture } from "@/lib/capture";
import { runRoute } from "@/lib/effect/runtime";

export const dynamic = "force-dynamic";

export async function GET() {
  return runRoute(
    "GET /api/status",
    Effect.gen(function* () {
      const capture = yield* Capture;
      return Response.json({ capture: capture.enabled });
    }),
  );
}
