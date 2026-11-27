import { requireSession } from "@/lib/requireSession";
import { errorResponse } from "@/lib/routeHelpers";
import { sistemaConfigured } from "@/lib/sistemaClient";
import { syncSales } from "@/lib/sistemaSync";

/**
 * POST /api/sistema/sincronizar — the Envios "Atualizar" button: sends the system the current
 * situation and tracking of the labels of its sales (read from Melhor Envio, never from the browser).
 */
export async function POST(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sistemaConfigured()) return Response.json({ error: "A integração com o sistema não está configurada." }, { status: 503 });

  try {
    return Response.json(await syncSales(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, "api/sistema/sincronizar");
  }
}
