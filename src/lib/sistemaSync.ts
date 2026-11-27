import "server-only";
import { QuoteError } from "./errors";
import { recentSaleOrders, type SaleOrder } from "./shipments";
import { sameRecord } from "./sistema";
import { fetchSale, recordLabel } from "./sistemaClient";

/** How far back the sync looks: the newest 50 shipments of the account. */
const SYNC_PAGES = 5;
/** At most this many sales per run: one read and maybe one write each, under the system's 60 calls a minute. */
const SYNC_SALES = 25;

export type SyncResult = {
  /** Sales read from the system. */
  sales: number;
  /** Labels sent (new situation or tracking). */
  sent: number;
  /** Labels the system already had exactly like Melhor Envio. */
  unchanged: number;
  /** Sales that could not be read or written now (number and reason; no customer data). */
  failed: { sale: number; reason: string }[];
};

/**
 * Sends to the system the current situation and tracking of the labels of its sales, read from
 * Melhor Envio on the server: what the Envios "Atualizar" button and the cron do. A label the
 * system already has the same way is not sent again; a cancelled one is only sent if the system
 * had it; one the system cancelled is never sent again (F2 answers ENVIO_CANCELADO).
 */
export async function syncSales(): Promise<SyncResult> {
  const orders = await recentSaleOrders(SYNC_PAGES);
  const bySale = new Map<number, SaleOrder[]>();
  for (const order of orders) bySale.set(order.sale, [...(bySale.get(order.sale) ?? []), order]);

  const result: SyncResult = { sales: 0, sent: 0, unchanged: 0, failed: [] };
  for (const [sale, saleOrders] of [...bySale].slice(0, SYNC_SALES)) {
    try {
      const known = new Map((await fetchSale(sale)).labels.map((label) => [label.id, label]));
      result.sales++;
      for (const { record } of saleOrders) {
        const label = known.get(record.melhorEnvioId);
        if (label && (sameRecord(record, label) || label.status === "cancelada")) {
          result.unchanged++;
          continue;
        }
        if (!label && record.situacao === "cancelada") continue;
        await recordLabel(sale, record);
        result.sent++;
      }
    } catch (error) {
      result.failed.push({ sale, reason: error instanceof QuoteError ? error.message : "erro inesperado" });
    }
  }
  return result;
}
