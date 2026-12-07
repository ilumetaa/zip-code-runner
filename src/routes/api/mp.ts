import { createFileRoute } from "@tanstack/react-router";
import { handle } from "@/lib/mpServer";

export const Route = createFileRoute("/api/mp")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: Record<string, unknown> = {};
        try {
          const text = await request.text();
          body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
        } catch {
          return Response.json({ ok: false, error: "BAD REQUEST" }, { status: 400 });
        }
        const res = handle(body);
        return Response.json(res, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
