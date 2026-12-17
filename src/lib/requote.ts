import { formatCep } from "./format";
import type { QuoteRequest } from "./schemas";
import type { QuoteOption, QuoteResult } from "./types";

/**
 * When the invoice's CEP differs from the quoted one, the label must go to the invoice's CEP, so
 * the contract quotes again for it. The customer was charged the original freight; the difference,
 * when the new freight costs more, is on Dseg.
 */

const toCents = (value: number) => Math.round(value * 100);

/** The same request, for the invoice's CEP: same origin, boxes and options. */
export const requoteRequest = (quote: QuoteRequest, invoiceCep: string): QuoteRequest => ({
  ...quote,
  destinationCep: invoiceCep,
});

/** The original service in the new quote, when the carrier still serves the new CEP. */
export const sameService = (result: QuoteResult, original: QuoteOption): QuoteOption | null =>
  result.available.find((option) => option.id === original.id) ?? null;

/** Why the original service is missing from the new quote, when Melhor Envio says it. */
export function unavailableReason(result: QuoteResult, original: QuoteOption): string | null {
  const comparable = (value: string) => value.trim().toLowerCase();
  const found = result.unavailable.find(
    (item) => comparable(item.name) === comparable(original.service) && comparable(item.company) === comparable(original.company),
  );
  return found?.reason ?? null;
}

export type FreightDifference = {
  /** New freight minus the charged one, in reais (positive: Dseg pays the difference). */
  difference: number;
  kind: "maior" | "menor" | "igual";
};

export function freightDifference(charged: number, contracted: number): FreightDifference {
  const cents = toCents(contracted) - toCents(charged);
  return { difference: cents / 100, kind: cents > 0 ? "maior" : cents < 0 ? "menor" : "igual" };
}

/** What the order keeps about a requote. Prices in reais. */
export type Requote = {
  quotedCep: string;
  invoiceCep: string;
  /** Freight the customer was charged. */
  charged: number;
};

/**
 * Melhor Envio tag that keeps the requote in the order itself (the app has no database): the
 * contracted freight is the order's own price, read back with it.
 * "Recotado 13189-106 para 13184-273, cobrado 25.30"
 */
export const requoteTag = (requote: Requote) =>
  `Recotado ${formatCep(requote.quotedCep)} para ${formatCep(requote.invoiceCep)}, cobrado ${requote.charged.toFixed(2)}`;

const REQUOTE_TAG = /^Recotado (\d{5})-?(\d{3}) para (\d{5})-?(\d{3}), cobrado (\d{1,7}\.\d{2})$/;

export function requoteFromTags(tags: (string | null | undefined)[]): Requote | null {
  for (const tag of tags) {
    const match = REQUOTE_TAG.exec(tag?.trim() ?? "");
    if (match) return { quotedCep: match[1] + match[2], invoiceCep: match[3] + match[4], charged: Number(match[5]) };
  }
  return null;
}

/** Sent to the system with the label (F2): what was quoted, what the invoice says and who pays the difference. */
export type RequoteRecord = {
  cepCotado: string;
  cepNota: string;
  freteCobradoCentavos: number;
  freteContratadoCentavos: number | null;
  diferencaCentavos: number | null;
};

export function requoteRecord(requote: Requote, contracted: number | null): RequoteRecord {
  const charged = toCents(requote.charged);
  const paid = contracted === null ? null : toCents(contracted);
  return {
    cepCotado: requote.quotedCep,
    cepNota: requote.invoiceCep,
    freteCobradoCentavos: charged,
    freteContratadoCentavos: paid,
    diferencaCentavos: paid === null ? null : paid - charged,
  };
}
