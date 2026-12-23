import { requireSession } from "@/lib/requireSession";
import { errorResponse } from "@/lib/routeHelpers";
import { SHIPMENT_ID } from "@/lib/sistema";
import { fetchSale } from "@/lib/sistemaClient";

const SALE_NUMBER = /^\d{1,9}$/;

/**
 * GET /api/sistema/vendas/1234[?remessa=porto-alegre] — the sale of the management system, reduced to
 * what the label needs; with `remessa`, one envio of a sale with two origins (D-323).
 */
export async function GET(request: Request, context: { params: Promise<{ numero: string }> }) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const raw = (await context.params).numero;
  const number = SALE_NUMBER.test(raw) ? Number(raw) : 0;
  if (number <= 0) return Response.json({ error: "Informe o número da venda." }, { status: 400 });
  const shipment = new URL(request.url).searchParams.get("remessa");
  if (shipment !== null && !SHIPMENT_ID.test(shipment)) return Response.json({ error: "Envio da venda inválido." }, { status: 400 });

  try {
    return Response.json({ sale: await fetchSale(number, shipment) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, "api/sistema/vendas");
  }
}
