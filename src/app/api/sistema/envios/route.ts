import { z } from "zod";
import { requireSession } from "@/lib/requireSession";
import { errorResponse, parseBody } from "@/lib/routeHelpers";
import { saleLabelRecord } from "@/lib/shipments";
import { recordSignature } from "@/lib/sistema";
import { recordLabel } from "@/lib/sistemaClient";

const bodySchema = z.object({
  order: z.uuid({ error: "Identificador de envio inválido." }),
  /** Sent right after the app cancelled the label; Melhor Envio takes a while to show it. */
  canceled: z.boolean().optional(),
});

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
    const { sale, record } = await saleLabelRecord(body.data.order, body.data.canceled === true);
    await recordLabel(sale, record);
    return Response.json(
      { sale, situation: record.situacao, tracking: record.rastreio, signature: recordSignature(record) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error, "api/sistema/envios");
  }
}
