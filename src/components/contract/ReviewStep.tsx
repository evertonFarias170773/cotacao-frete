"use client";

import { AlertTriangle } from "lucide-react";
import { formatCep, formatCurrency, formatDeliveryRange } from "@/lib/format";
import { priceChangeMessage } from "@/lib/priceChange";
import { freightDifference, type Requote } from "@/lib/requote";
import { documentName, invoiceName, type SistemaSale } from "@/lib/sistema";
import type { QuoteRequest } from "@/lib/schemas";
import type { QuoteOption } from "@/lib/types";
import type { CartResult, ContractDraft } from "./types";
import { StepShell } from "./StepShell";

type Props = {
  option: QuoteOption;
  quote: QuoteRequest;
  draft: ContractDraft;
  cart: CartResult;
  /** The sale of the system, when the label is for one: names the note (sale or simples remessa). */
  sale?: SistemaSale | null;
  /** Present when the contract quoted again for the invoice's CEP. */
  requote?: Requote;
  onBack: () => void;
  onNext: () => void;
};

export function ReviewStep({ option, quote, draft, cart, sale = null, requote, onBack, onNext }: Props) {
  const volumes = quote.volumes.reduce((total, volume) => total + volume.quantity, 0);
  const change = priceChangeMessage(option.price, cart.total);
  const { recipient, content } = draft;
  // Invoice checks from the XML (value) and from the server (issuer), shown before paying.
  const warnings = [...(draft.nfe?.warnings ?? []), ...(cart.warnings ?? [])];
  // Only the sale's own note gets its name: another XML or key chosen on screen is just an NF-e.
  const saleNote = sale && content.kind === "invoice" && content.key !== "" && content.key === sale.invoiceKey ? sale : null;
  const contentLabel =
    content.kind === "declaration"
      ? `Declaração: ${content.description}`
      : saleNote
        ? invoiceName(saleNote.invoiceKind, draft.nfe?.number ?? saleNote.invoiceNumber)
        : draft.source === "xml" && draft.nfe
        ? `NF-e nº ${draft.nfe.number}`
        : "Nota fiscal (NF-e)";

  const row = (label: string, value: React.ReactNode) => (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <dt className="text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );

  return (
    <StepShell back={{ label: "Editar", onClick: onBack }} next={{ label: `Pagar ${formatCurrency(cart.total)}`, onClick: onNext }}>
      {change && (
        <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{change} Confira antes de pagar.</span>
        </p>
      )}
      {warnings.map((warning) => (
        <p
          key={warning}
          className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{warning}</span>
        </p>
      ))}
      <dl className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {row("Serviço", `${option.company} · ${option.service}`)}
        {row("Prazo", formatDeliveryRange(option.deliveryMin, option.deliveryMax))}
        {row("Volumes", volumes === 1 ? "1 volume" : `${volumes} volumes`)}
        {row(
          "Destinatário",
          <span className="block">
            {recipient.name}
            {saleNote?.invoiceKind === "remessa" && (
              <span className="block text-xs font-normal text-zinc-500 dark:text-zinc-400">Recebedor da simples remessa</span>
            )}
            <span className="block text-xs font-normal text-zinc-500 dark:text-zinc-400">
              {recipient.document ? `${documentName(recipient.document)} · ` : ""}
              {recipient.address}, {recipient.number}
              {recipient.complement ? ` ${recipient.complement}` : ""} · {recipient.district} · {recipient.city}/
              {recipient.stateAbbr.toUpperCase()} · {formatCep(quote.destinationCep)}
            </span>
          </span>,
        )}
        {row(saleNote ? "Nota fiscal" : "Conteúdo", contentLabel)}
        {draft.agencyName && row("Agência", draft.agencyName)}
        {requote && row("Recotação", <RequoteSummary requote={requote} contracted={cart.total} />)}
        {row("Preço confirmado", <span className="text-lg font-bold">{formatCurrency(cart.total)}</span>)}
      </dl>
      {cart.orders.length > 1 && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Esta transportadora aceita um volume por etiqueta, então serão {cart.orders.length} etiquetas.
        </p>
      )}
    </StepShell>
  );
}

/** What goes in the order about the requote: both CEPs, both prices and who pays the difference. */
function RequoteSummary({ requote, contracted }: { requote: Requote; contracted: number }) {
  const diff = freightDifference(requote.charged, contracted);
  return (
    <span className="block" data-testid="review-requote">
      CEP {formatCep(requote.quotedCep)} → {formatCep(requote.invoiceCep)}
      <span className="block text-xs font-normal text-zinc-500 dark:text-zinc-400">
        Cobrado {formatCurrency(requote.charged)} · contratado {formatCurrency(contracted)}
      </span>
      {diff.kind === "maior" && (
        <span className="block text-xs font-semibold text-amber-800 dark:text-amber-200">
          Diferença de {formatCurrency(diff.difference)} a cargo da Dseg
        </span>
      )}
      {diff.kind === "menor" && (
        <span className="block text-xs font-normal text-zinc-500 dark:text-zinc-400">{formatCurrency(-diff.difference)} a menos que o cobrado</span>
      )}
    </span>
  );
}
