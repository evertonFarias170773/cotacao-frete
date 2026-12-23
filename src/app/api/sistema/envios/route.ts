import { z } from "zod";
import { requireSession } from "@/lib/requireSession";
import { errorResponse, parseBody } from "@/lib/routeHelpers";
import { saleLabelRecord } from "@/lib/shipments";
import { recordSignature, type SistemaSale } from "@/lib/sistema";
import { fetchSale, recordLabel } from "@/lib/sistemaClient";

const bodySchema = z.object({
  order: z.uuid({ error: "Identificador de envio inválido." }),
  /** Sent right after the app cancelled the label; Melhor Envio takes a while to show it. */
  canceled: z.boolean().optional(),
  /** Sale of an order made outside the integration (no "Venda N" tag); its NF-e key must match. */
  sale: z.number().int().positive().max(999_999_999).optional(),
});

/** The notes of a sale an untagged order may carry: each envio's (two origins) or the sale's own. */
function saleInvoices(sale: SistemaSale) {
  const notes = sale.shipments.length > 1
    ? sale.shipments.flatMap((item) => (item.invoice?.key ? [{ key: item.invoice.key, shipment: item.id }] : []))
    : [];
  return { sale: sale.number, invoices: notes.length > 0 ? notes : [{ key: sale.invoiceKey, shipment: null }] };
}

/**
 * POST /api/sistema/envios { order } — tells the management system about the label of one order.
 * Everything sent (sale, carrier, price, tracking, situation) is read from Melhor Envio here.
 */
export async function POST(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const body = await parseBody(request, bodySchema);
  if ("response" in body) return body.response;

  try {
    const linked = body.data.sale ? saleInvoices(await fetchSale(body.data.sale)) : undefined;
    const { sale, record } = await saleLabelRecord(body.data.order, body.data.canceled === true, linked);
    await recordLabel(sale, record);
    return Response.json(
      { sale, situation: record.situacao, tracking: record.rastreio, signature: recordSignature(record) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error, "api/sistema/envios");
  }
}
