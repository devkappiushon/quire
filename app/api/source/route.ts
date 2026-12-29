import { Effect, Option } from "effect";
import { componentById } from "@/lib/catalog";
import { rateLimited } from "@/lib/rateLimit";
import { runSourceRoute, Source } from "@/lib/source";

export const runtime = "nodejs";

const SETTLED = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
const PARTIAL = "private, max-age=60";

export async function GET(req: Request) {
  return runSourceRoute(
    "GET /api/source",
    Effect.gen(function* () {
      const limited = rateLimited(req, "fetch");
      if (limited) return limited;
      const c = componentById(new URL(req.url).searchParams.get("id") ?? "");
      if (!c) return Response.json({ error: "not-found" }, { status: 404 });
      const { source, settled } = yield* (yield* Source).read(c.id);
      if (Option.isNone(source)) return Response.json({ error: "unavailable", docs: c.docs }, { status: 404 });
      return Response.json(source.value, { headers: { "cache-control": settled ? SETTLED : PARTIAL } });
    }),
  );
}
