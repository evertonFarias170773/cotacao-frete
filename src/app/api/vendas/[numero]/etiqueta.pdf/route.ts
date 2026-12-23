import { documentError, documentGate, documentLabels, logKind } from "@/lib/saleDocuments";
import { LabelNotReadyError, labelsPdf } from "@/lib/shipments";

export const maxDuration = 60;
/** Answers 503 before the platform cuts the function. */
const DEADLINE_MS = 45_000;

async function withinDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("deadline")), DEADLINE_MS);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** GET — every valid label of the sale in one PDF, with the waybill for Azul Cargo and LATAM Cargo. */
export async function GET(request: Request, context: { params: Promise<{ numero: string }> }) {
  const gate = documentGate(request, (await context.params).numero);
  if ("response" in gate) return gate.response;
  const labels = await documentLabels(gate.sale, undefined, gate.shipment);
  if ("response" in labels) return labels.response;
  if (labels.ids.length === 0) return documentError("SEM_ETIQUETA");

  try {
    return new Response(await withinDeadline(labelsPdf(labels.ids)), {
      headers: {
        "Content-Type": "application/pdf",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `inline; filename="etiqueta-venda-${gate.sale}${gate.shipment ? `-${gate.shipment}` : ""}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof LabelNotReadyError) return documentError("SEM_ETIQUETA");
    logKind(gate.sale, error);
    return documentError("MELHOR_ENVIO_INDISPONIVEL");
  }
}
