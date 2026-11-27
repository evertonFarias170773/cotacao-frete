import { timingSafeEqual } from "node:crypto";
import { errorResponse } from "@/lib/routeHelpers";
import { sistemaConfigured } from "@/lib/sistemaClient";
import { syncSales } from "@/lib/sistemaSync";

/** Vercel sends "Authorization: Bearer <CRON_SECRET>" to cron paths when the variable exists. */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * GET /api/cron/sistema — the same as the Envios "Atualizar" button, every 2 hours (vercel.json),
 * so the tracking reaches the system without anyone clicking. Logs only counts and sale numbers.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Não autorizado." }, { status: 401 });
  if (!sistemaConfigured()) return Response.json({ error: "A integração com o sistema não está configurada." }, { status: 503 });

  try {
    const result = await syncSales();
    console.info(
      `[cron sistema] vendas ${result.sales}, enviados ${result.sent}, iguais ${result.unchanged}, falhas ${result.failed.map((f) => f.sale).join(",") || "0"}`,
    );
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, "api/cron/sistema");
  }
}
