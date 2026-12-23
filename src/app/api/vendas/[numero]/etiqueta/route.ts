import { cachedLabelIds, documentGate, documentJson, documentLabels } from "@/lib/saleDocuments";

/** GET — { pronta }: does the sale have a label recorded? Melhor Envio is never called here. */
export async function GET(request: Request, context: { params: Promise<{ numero: string }> }) {
  const gate = documentGate(request, (await context.params).numero);
  if ("response" in gate) return gate.response;
  const labels = await documentLabels(gate.sale, cachedLabelIds, gate.shipment);
  return "response" in labels ? labels.response : documentJson({ pronta: labels.ids.length > 0 });
}
