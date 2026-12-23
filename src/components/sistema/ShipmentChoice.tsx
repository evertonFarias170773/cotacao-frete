"use client";

import { Package, TriangleAlert } from "lucide-react";
import { formatCep, formatCurrency, formatKg } from "@/lib/format";
import { freightName, invoiceName, shipmentName, type SaleShipment } from "@/lib/sistema";

const SITUATION: Record<string, string> = { gerada: "gerada", postada: "postada", cancelada: "cancelada" };

const PRIMARY =
  "inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";

const quantity = (value: number | null, unit: string) =>
  value === null ? "" : `${value.toLocaleString("pt-BR")}${unit ? ` ${unit}` : ""} `;

/** "3,6 kg líquido · 2 caixas, 4 kg bruto" */
function weightLine(shipment: SaleShipment): string {
  const parts: string[] = [];
  if (shipment.netWeight !== null) parts.push(`${formatKg(shipment.netWeight)} líquido`);
  if (shipment.boxes !== null) {
    const boxes = `${shipment.boxes} ${shipment.boxes === 1 ? "caixa" : "caixas"}`;
    parts.push(shipment.grossWeight !== null ? `${boxes}, ${formatKg(shipment.grossWeight)} bruto` : boxes);
  }
  return parts.join(" · ") || "sem peso informado";
}

/** NF-e chosen for one envio: what the label of this envio goes with. */
function NoteLine({ shipment }: { shipment: SaleShipment }) {
  if (!shipment.invoice) {
    return (
      <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Sem nota autorizada: emita a nota deste envio no sistema antes da etiqueta.
      </p>
    );
  }
  return <p>Nota: {invoiceName(shipment.invoice.kind, shipment.invoice.number)}</p>;
}

/**
 * One envio of a sale with two origins (block 161): origin, items, weight, quoted service, note and
 * label situation. The label is made for one envio at a time; an envio without its note cannot start.
 */
export function ShipmentChoice({ shipment, busy, onChoose }: { shipment: SaleShipment; busy: boolean; onChoose: () => void }) {
  const active = shipment.labels.filter((label) => label.status !== "cancelada");
  return (
    <li className="card space-y-2 p-3 text-sm" data-testid={`shipment-${shipment.id}`}>
      <p className="flex items-center gap-2 font-semibold">
        <Package className="h-4 w-4 shrink-0 text-accent-fg" aria-hidden />
        {shipmentName(shipment)}
      </p>
      <div className="space-y-0.5 text-xs text-zinc-600 dark:text-zinc-300">
        <p>
          Sai de {shipment.originName || "origem não informada"}
          {shipment.originCep ? ` · CEP ${formatCep(shipment.originCep)}` : ""}
        </p>
        {shipment.items.length > 0 && (
          <p>
            Itens:{" "}
            {shipment.items
              .map((item) => `${quantity(item.quantity, item.unit)}${item.name}${item.options ? ` (${item.options})` : ""}`)
              .join("; ")}
          </p>
        )}
        <p>Peso: {weightLine(shipment)}</p>
        {shipment.quoted && (
          <p>
            Frete cotado: {freightName(shipment.quoted)}
            {shipment.quoted.price !== null ? ` · ${formatCurrency(shipment.quoted.price)}` : ""}
            {shipment.quoted.days !== null ? ` · ${shipment.quoted.days} ${shipment.quoted.days === 1 ? "dia útil" : "dias úteis"}` : ""}
          </p>
        )}
        <NoteLine shipment={shipment} />
        <p>
          Etiqueta:{" "}
          {active.length === 0
            ? "ainda não feita"
            : active
                .map((label) => `${freightName(label)}${label.tracking ? ` · rastreio ${label.tracking}` : ""} · ${SITUATION[label.status] ?? label.status}`)
                .join("; ")}
          {shipment.dispatched ? ` · despachado${shipment.dispatched.tracking ? ` (${shipment.dispatched.tracking})` : ""}` : ""}
        </p>
      </div>
      <button type="button" onClick={onChoose} disabled={busy || !shipment.invoice} className={PRIMARY}>
        {active.length > 0 ? "Abrir este envio (já tem etiqueta)" : "Fazer a etiqueta deste envio"}
      </button>
    </li>
  );
}
