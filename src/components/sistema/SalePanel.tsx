"use client";

import { ArrowLeftRight, ClipboardList, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { callApi } from "@/lib/apiClient";
import { formatCep, formatCurrency, formatKg, onlyDigits } from "@/lib/format";
import {
  activeLabels,
  currentShipment,
  documentName,
  freightName,
  hasManyShipments,
  invoiceName,
  shipmentName,
  type SistemaSale,
} from "@/lib/sistema";
import { ShipmentChoice } from "./ShipmentChoice";

type Props = {
  sale: SistemaSale | null;
  /** Number from the link of the system (/?venda=123), loaded once on opening. */
  initialNumber?: string;
  disabled: boolean;
  onLoad: (sale: SistemaSale) => void;
  onClear: () => void;
};

const PRIMARY =
  "inline-flex h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";
const SECONDARY =
  "inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-300 px-3 text-sm font-medium transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";
const WARNING = "rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100";

const SITUATION: Record<string, string> = { gerada: "gerada", postada: "postada", cancelada: "cancelada" };

/** Drops ?venda= from the address once the sale is on screen, so a reload does not bring it back after "Limpar". */
function forgetLinkNumber() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("venda")) return;
  url.searchParams.delete("venda");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

/** Fills the quote and the label from a sale of the management system: recipient, NF-e, boxes, chosen freight. */
export function SalePanel({ sale, initialNumber, disabled, onLoad, onClear }: Props) {
  const [number, setNumber] = useState(() => onlyDigits(initialNumber ?? "").slice(0, 9));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A sale with two origins (block 161): its envios, until one is chosen for the label.
  const [choices, setChoices] = useState<SistemaSale | null>(null);
  const autoLoaded = useRef(false);

  async function search(value = number, shipment?: string) {
    const digits = onlyDigits(value);
    if (!digits) {
      setError("Informe o número da venda.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const query = shipment ? `?remessa=${encodeURIComponent(shipment)}` : "";
      const { sale: loaded } = await callApi<{ sale: SistemaSale }>(`/api/sistema/vendas/${digits}${query}`);
      forgetLinkNumber();
      // Two envios: one label at a time, each with only what is that envio's.
      if (!shipment && hasManyShipments(loaded)) {
        setChoices(loaded);
      } else {
        setChoices(null);
        onLoad(loaded);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível falar com o sistema agora.");
    } finally {
      setBusy(false);
    }
  }

  // The link of the system opens the app with the sale already loaded (guarded against React's double run).
  const searchRef = useRef(search);
  useEffect(() => {
    searchRef.current = search;
  });
  useEffect(() => {
    if (autoLoaded.current || !initialNumber) return;
    autoLoaded.current = true;
    const digits = onlyDigits(initialNumber).slice(0, 9);
    if (digits) void searchRef.current(digits);
  }, [initialNumber]);

  const boxes = sale?.boxes.reduce((total, box) => total + box.quantity, 0) ?? 0;
  const existing = sale ? activeLabels(sale) : [];
  const envio = sale ? currentShipment(sale) : null;

  function clear() {
    setNumber("");
    setError(null);
    setChoices(null);
    onClear();
  }

  /** Back to the envios of the sale, read again (the other envio may have a label by now). */
  function otherShipment() {
    if (!sale) return;
    const saleNumber = String(sale.number);
    onClear();
    void search(saleNumber);
  }

  return (
    <section className="card space-y-3 p-4" aria-labelledby="sale-title">
      <h2 id="sale-title" className="flex items-center gap-2 text-base font-semibold">
        <ClipboardList className="h-5 w-5 text-accent-fg" aria-hidden />
        Venda do sistema
      </h2>

      {!sale && choices && (
        <div className="space-y-3" data-testid="sale-shipments">
          <p className="text-sm">
            <span className="font-semibold">
              Venda {choices.number} · {choices.recipient.name}
            </span>{" "}
            tem {choices.shipments.length} envios, cada um com a sua nota e a sua etiqueta. Escolha um por vez.
          </p>
          <ul className="grid gap-2 lg:grid-cols-1">
            {choices.shipments.map((item) => (
              <ShipmentChoice key={item.id} shipment={item} busy={busy || disabled} onChoose={() => void search(String(choices.number), item.id)} />
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <button type="button" onClick={clear} disabled={busy || disabled} className={SECONDARY}>
            <X className="h-4 w-4" aria-hidden />
            Limpar
          </button>
        </div>
      )}

      {!sale && !choices && (
        <>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">A venda preenche a cotação e a etiqueta, com a nota fiscal.</p>
          <div className="flex gap-2">
            <label htmlFor="sale-number" className="sr-only">
              Número da venda no sistema
            </label>
            <input
              id="sale-number"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Nº da venda"
              value={number}
              onChange={(event) => setNumber(onlyDigits(event.target.value).slice(0, 9))}
              onKeyDown={(event) => {
                // The field sits inside the quote form: Enter searches the sale instead of quoting.
                if (event.key === "Enter") {
                  event.preventDefault();
                  void search();
                }
              }}
              disabled={busy || disabled}
              className="field flex-1"
            />
            <button type="button" onClick={() => void search()} disabled={busy || disabled} className={PRIMARY}>
              {busy ? "Buscando…" : "Buscar"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </>
      )}

      {sale && (
        <>
          <div className="space-y-0.5 text-sm" data-testid="sale-summary">
            <p className="font-semibold">
              Venda {sale.number} · {sale.recipient.name}
            </p>
            {envio && (
              <p className="font-semibold text-accent-fg" data-testid="sale-shipment">
                {shipmentName(envio)} · sai de {envio.originName}
              </p>
            )}
            <p className="text-zinc-600 dark:text-zinc-300">
              {sale.recipient.city}/{sale.recipient.stateAbbr} · CEP {formatCep(sale.postalCode)}
            </p>
            {boxes > 0 && (
              <p className="text-zinc-600 dark:text-zinc-300">
                {formatKg(sale.totalWeight)} em {boxes} {boxes === 1 ? "caixa" : "caixas"}
              </p>
            )}
            {sale.chosen && (
              <p className="text-zinc-600 dark:text-zinc-300">
                Frete da venda: {freightName(sale.chosen)}
                {sale.chosen.price !== null ? ` · ${formatCurrency(sale.chosen.price)}` : ""}
                {sale.chosen.days !== null ? ` · ${sale.chosen.days} ${sale.chosen.days === 1 ? "dia útil" : "dias úteis"}` : ""}
              </p>
            )}
          </div>

          {(sale.invoice || sale.invoiceKey) && (
            <div className="space-y-0.5 rounded-xl bg-accent-soft px-3 py-2 text-sm text-accent-fg" data-testid="sale-invoice">
              <p>
                <span className="font-semibold">{invoiceName(sale.invoiceKind, sale.invoice?.nfe.number ?? sale.invoiceNumber)}</span>{" "}
                {sale.invoice ? "carregada da venda" : "pela chave"}: vai junto na etiqueta.
              </p>
              <p className="text-xs">
                Destinatário{sale.invoiceKind === "remessa" ? " (recebedor)" : ""}: {sale.recipient.name}
                {sale.recipient.document ? ` · ${documentName(sale.recipient.document)}` : ""}
              </p>
            </div>
          )}

          {existing.length > 0 && (
            <div role="alert" className="space-y-1 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">
              <p className="flex items-center gap-1.5 font-semibold">
                <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
                {envio
                  ? existing.length === 1
                    ? "Este envio já tem etiqueta"
                    : `Este envio já tem ${existing.length} etiquetas`
                  : existing.length === 1
                    ? "Esta venda já tem etiqueta"
                    : `Esta venda já tem ${existing.length} etiquetas`}
              </p>
              <ul className="list-disc space-y-0.5 pl-5 text-xs">
                {existing.map((label) => (
                  <li key={label.id}>
                    {freightName(label)}
                    {label.price !== null ? ` · ${formatCurrency(label.price)}` : ""}
                    {label.tracking ? ` · rastreio ${label.tracking}` : ""} · {SITUATION[label.status] ?? label.status}
                  </li>
                ))}
              </ul>
              <p className="text-xs">Contratar outro frete gera mais uma etiqueta e mais um pagamento.</p>
            </div>
          )}

          {sale.warnings.map((warning) => (
            <p key={warning} className={WARNING}>
              {warning}
            </p>
          ))}

          <div className="flex flex-wrap gap-2">
            {envio && (
              <button type="button" onClick={otherShipment} disabled={disabled || busy} className={SECONDARY}>
                <ArrowLeftRight className="h-4 w-4" aria-hidden />
                Trocar de envio
              </button>
            )}
            <button type="button" onClick={clear} disabled={disabled} className={SECONDARY}>
              <X className="h-4 w-4" aria-hidden />
              Limpar
            </button>
          </div>
        </>
      )}
    </section>
  );
}
