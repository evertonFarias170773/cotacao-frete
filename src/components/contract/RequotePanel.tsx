"use client";

import { AlertTriangle, Loader2, RotateCw } from "lucide-react";
import { useState } from "react";
import { formatCep, formatCurrency, formatDeliveryRange } from "@/lib/format";
import { requestQuote } from "@/lib/quoteClient";
import { freightDifference, requoteRequest, sameService, unavailableReason } from "@/lib/requote";
import type { QuoteRequest } from "@/lib/schemas";
import type { QuoteOption, QuoteResult } from "@/lib/types";

/** The freight the customer paid: the sale's, or the original quote's when the sale has none. */
export type ChargedFreight = { price: number; label: string };

export type RequoteState = { request: QuoteRequest; result: QuoteResult; selectedId: number | null };

type Props = {
  quote: QuoteRequest;
  original: QuoteOption;
  invoiceCep: string;
  charged: ChargedFreight;
  state: RequoteState | null;
  onChange: (state: RequoteState | null) => void;
};

const name = (option: { company: string; service: string }) => `${option.company} · ${option.service}`;

/**
 * Quotes again for the invoice's CEP without leaving the contract: same boxes and options, the
 * original service marked when it still serves the new CEP, and the charged freight beside it.
 */
export function RequotePanel({ quote, original, invoiceCep, charged, state, onChange }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    const request = requoteRequest(quote, invoiceCep);
    try {
      const result = await requestQuote(request);
      onChange({ request, result, selectedId: sameService(result, original)?.id ?? null });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível recotar.");
    } finally {
      setLoading(false);
    }
  }

  if (!state) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void run()}
          disabled={loading}
          data-testid="requote-button"
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RotateCw className="h-4 w-4" aria-hidden />}
          Recotar para o CEP da nota ({formatCep(invoiceCep)})
        </button>
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
    );
  }

  const same = sameService(state.result, original);
  const selected = state.result.available.find((option) => option.id === state.selectedId) ?? null;
  const reason = same ? null : unavailableReason(state.result, original);
  const diff = selected ? freightDifference(charged.price, selected.price) : null;

  return (
    <div className="space-y-3" data-testid="requote-panel">
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="card p-3">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Frete cobrado do cliente</p>
          <p className="text-lg font-bold tabular-nums">{formatCurrency(charged.price)}</p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {name(original)} · CEP {formatCep(quote.destinationCep)} · {charged.label}
          </p>
        </div>
        <div className="card p-3">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Frete novo</p>
          <p className="text-lg font-bold tabular-nums">{selected ? formatCurrency(selected.price) : "—"}</p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {selected ? name(selected) : "Escolha uma opção"} · CEP {formatCep(invoiceCep)}
          </p>
        </div>
      </div>

      {!same && (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {name(original)} não atende o CEP {formatCep(invoiceCep)}
          {reason ? ` (${reason})` : ""}.{" "}
          {state.result.available.length > 0 ? "Escolha outra opção abaixo." : ""}
        </p>
      )}

      {diff?.kind === "maior" && (
        <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>Diferença de {formatCurrency(diff.difference)} a cargo da Dseg.</span>
        </p>
      )}
      {diff?.kind === "menor" && (
        <p className="rounded-xl bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
          O frete novo custa {formatCurrency(-diff.difference)} a menos que o cobrado.
        </p>
      )}
      {diff?.kind === "igual" && (
        <p className="rounded-xl bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
          Mesmo valor do frete cobrado.
        </p>
      )}

      {state.result.available.length === 0 ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          Nenhuma transportadora atende o CEP {formatCep(invoiceCep)} com estes volumes.
        </p>
      ) : (
        <div role="radiogroup" aria-label={`Opções para o CEP ${formatCep(invoiceCep)}`} className="space-y-1.5">
          {state.result.available.map((option) => {
            const checked = option.id === state.selectedId;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => onChange({ ...state, selectedId: option.id })}
                className={`card flex w-full items-center gap-3 p-2.5 text-left text-sm transition ${
                  checked ? "border-accent bg-accent-soft ring-2 ring-accent" : "hover:border-zinc-300 dark:hover:border-zinc-700"
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {name(option)}
                    {option.id === original.id ? " (mesma da cotação)" : ""}
                  </span>
                  <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                    {formatDeliveryRange(option.deliveryMin, option.deliveryMax)}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(option.price)}</span>
              </button>
            );
          })}
        </div>
      )}
      <button
        type="button"
        onClick={() => void run()}
        disabled={loading}
        className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RotateCw className="h-3.5 w-3.5" aria-hidden />}
        Recotar de novo
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
