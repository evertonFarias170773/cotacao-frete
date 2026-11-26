"use client";

import { CheckCircle2, Link2, Loader2, PackageCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { callApi } from "@/lib/apiClient";
import { formatCurrency } from "@/lib/format";
import { saveSaleLink, saveSaleSync } from "@/lib/storage";
import { STATUS_LABELS, type ShipmentSummary } from "../shipments/ShipmentRow";

type Props = {
  existing: ShipmentSummary;
  /** Sale of the management system on screen; without it the shipment is only shown. */
  sale?: number;
};

const PRIMARY =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50";

/**
 * The NF-e is already in an active shipment of the account (made before, outside the
 * integration). Never contract again: show that shipment and, for a sale, record it there.
 */
export function ExistingShipment({ existing, sale }: Props) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);

  async function register() {
    if (!sale) return;
    setState("sending");
    setError(null);
    // Remembered first: even if the system fails now, the Envios screen keeps trying for this sale.
    saveSaleLink(existing.id, sale);
    try {
      const result = await callApi<{ signature: string }>("/api/sistema/envios", {
        method: "POST",
        body: { order: existing.id, sale },
      });
      saveSaleSync(existing.id, result.signature);
      setState("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível registrar agora.");
      setState("failed");
    }
  }

  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        Esta NF-e já está em um envio ativo da conta. Não é preciso contratar outro frete.
      </p>

      <div className="card space-y-1 p-4 text-sm" data-testid="existing-shipment">
        <p className="flex items-center gap-2 font-semibold">
          <PackageCheck className="h-4 w-4 text-accent-fg" aria-hidden />
          {existing.service || "Envio"}
        </p>
        <p className="text-zinc-600 dark:text-zinc-300">
          {formatCurrency(existing.price)} · {STATUS_LABELS[existing.status] ?? existing.status}
        </p>
        <p className="text-zinc-600 dark:text-zinc-300">
          {existing.recipient}
          {existing.destination ? ` · ${existing.destination}` : ""}
        </p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {existing.protocol}
          {existing.tracking ? ` · rastreio ${existing.tracking}` : ""}
        </p>
      </div>

      {sale !== undefined && state !== "done" && (
        <button type="button" onClick={() => void register()} disabled={state === "sending"} className={PRIMARY}>
          {state === "sending" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Link2 className="h-4 w-4" aria-hidden />}
          {state === "failed" ? "Tentar de novo" : `Registrar este envio na venda ${sale}`}
        </button>
      )}
      {state === "done" && (
        <p className="flex items-start gap-2 text-sm text-green-700 dark:text-green-400">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Registrado na venda {sale}. O rastreio segue pela tela Envios.
        </p>
      )}
      {state === "failed" && error && (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          Não registrado no sistema: {error}
        </p>
      )}
      <Link href="/envios" className="block text-center text-sm font-medium text-accent-fg underline">
        Ver na tela Envios
      </Link>
    </div>
  );
}
