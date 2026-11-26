"use client";

import { CheckCircle2, Loader2, RotateCw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { callApi } from "@/lib/apiClient";
import { expectedSignature } from "@/lib/sistema";
import { loadSaleSync, saveSaleSync } from "@/lib/storage";

type Props = {
  order: string;
  sale: number;
  /** Melhor Envio status of the order and its tracking, as last read. */
  status: string;
  tracking: string | null;
  /** The app has just cancelled this label. */
  canceled?: boolean;
  /** The order has no "Venda N" tag: it was linked to the sale on screen (its NF-e is checked). */
  linked?: boolean;
};

type Attempt = { signature: string; state: "sending" | "done" | "failed"; error: string | null };

/** Already accepted by the system; a cancellation recorded by the app is final, even while Melhor Envio still shows the label. */
const accepted = (stored: string | null, expected: string) =>
  stored !== null && (stored === expected || stored.startsWith("cancelada|"));

/**
 * Tells the management system about the label of one order, by itself, whenever there is something
 * new (generated, tracking, posted, cancelled). A failure never touches the label: it only offers
 * to try again.
 */
export function SaleRegistration({ order, sale, status, tracking, canceled = false, linked = false }: Props) {
  const expected = expectedSignature(canceled ? "canceled" : status, tracking);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const sentFor = useRef<string | null>(null);
  const alreadyAccepted = expected !== null && accepted(loadSaleSync(order), expected);

  async function send(signature: string) {
    setAttempt({ signature, state: "sending", error: null });
    try {
      const result = await callApi<{ signature: string }>("/api/sistema/envios", {
        method: "POST",
        body: { order, ...(canceled ? { canceled: true } : {}), ...(linked ? { sale } : {}) },
      });
      saveSaleSync(order, result.signature);
      setAttempt({ signature, state: "done", error: null });
    } catch (err) {
      setAttempt({ signature, state: "failed", error: err instanceof Error ? err.message : null });
    }
  }

  // The effect below needs the latest closure without re-running on every render.
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  // Sends once per new signature (React's development double run included).
  useEffect(() => {
    if (!expected || alreadyAccepted || sentFor.current === expected) return;
    sentFor.current = expected;
    void sendRef.current(expected);
  }, [expected, alreadyAccepted]);

  if (!expected) return null;
  const state = alreadyAccepted ? "done" : attempt?.signature === expected ? attempt.state : "sending";

  if (state === "done") {
    return (
      <p className="flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        Registrado na venda {sale} do sistema.
      </p>
    );
  }
  if (state === "sending") {
    return (
      <p className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400" role="status">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Registrando na venda {sale}…
      </p>
    );
  }
  return (
    <div className="space-y-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100" role="alert">
      <p className="flex items-start gap-1.5">
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          Não registrado no sistema (venda {sale}).{attempt?.error ? ` ${attempt.error}` : ""} A etiqueta continua válida.
        </span>
      </p>
      <button
        type="button"
        onClick={() => void send(expected)}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 px-3 font-medium transition hover:bg-amber-100 dark:border-amber-800 dark:hover:bg-amber-900/40"
      >
        <RotateCw className="h-3.5 w-3.5" aria-hidden />
        Tentar de novo
      </button>
    </div>
  );
}
