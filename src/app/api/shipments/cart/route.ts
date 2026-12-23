import { contractRequestSchema } from "@/lib/recipient";
import { requireSession } from "@/lib/requireSession";
import { errorResponse, orderIdsSchema, parseBody } from "@/lib/routeHelpers";
import { ExistingShipmentError, addToCart, removeFromCart } from "@/lib/shipments";
import { checkShipmentContract } from "@/lib/sistemaClient";

/** Puts an accepted quote in the Melhor Envio cart and returns the confirmed price. */
export async function POST(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const body = await parseBody(request, contractRequestSchema);
  if ("response" in body) return body.response;

  try {
    // One envio of a sale with two origins: its origin and its own note, checked with the system first.
    await checkShipmentContract(body.data);
    return Response.json(await addToCart(body.data), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    // The NF-e is already in an active shipment: the screen shows it instead of contracting again.
    if (error instanceof ExistingShipmentError) {
      return Response.json({ error: error.message, existing: error.existing }, { status: 409 });
    }
    return errorResponse(error, "api/shipments/cart");
  }
}

/** Removes cart items the user gave up on before paying. */
export async function DELETE(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const body = await parseBody(request, orderIdsSchema);
  if ("response" in body) return body.response;

  await removeFromCart(body.data.orders);
  return Response.json({ ok: true });
}
