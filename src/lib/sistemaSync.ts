import "server-only";
import { QuoteError } from "./errors";
import { recentSaleOrders, type SaleOrder } from "./shipments";
import { sameRecord } from "./sistema";
import { KEYS_PER_CALL, fetchSale, invoiceKeySales, recordLabel, type KeySale } from "./sistemaClient";

/** How far back the sync looks: the newest 50 shipments of the account. */
const SYNC_PAGES = 5;
/**
 * Calls to the system per run, F1 + F2 + F3 together, under its 60 a minute (runs are hours apart and
 * the button waits for the run to end). What does not fit goes in the next run.
 */
const CALL_BUDGET = 50;

export type SyncResult = {
  /** Sales read from the system. */
  sales: number;
  /** Labels sent (new situation or tracking). */
  sent: number;
  /** Sales that received a label now. */
  updated: number[];
  /** Labels the system already had exactly like Melhor Envio. */
  unchanged: number;
  /** Sales that could not be read or written now (number and reason; no customer data). */
  failed: { sale: number; reason: string }[];
  /** Why the run stopped early or skipped orders (call limit, F3 unavailable); null when complete. */
  notice: string | null;
};

const reasonOf = (error: unknown) => (error instanceof QuoteError ? error.message : "erro inesperado");
const isLimit = (error: unknown) => error instanceof QuoteError && error.status === 429;

const LIMIT_NOTICE = "O sistema pediu para esperar (limite de consultas). O resto vai na próxima atualização.";

/**
 * Sends to the system the current situation and tracking of the labels of its sales, read from
 * Melhor Envio on the server: what the Envios "Atualizar" button and the cron do. The sale of an
 * order is its "Venda N" tag; an order made outside the app (no tag) gets it from its NF-e key (F3).
 * A label the system already has the same way is not sent again; a cancelled one is only sent if the
 * system had it; one the system cancelled is never sent again (F2 answers ENVIO_CANCELADO).
 */
export async function syncSales(): Promise<SyncResult> {
  const result: SyncResult = { sales: 0, sent: 0, updated: [], unchanged: 0, failed: [], notice: null };
  let calls = 0;
  const orders = await recentSaleOrders(SYNC_PAGES);

  // Untagged orders: their sale comes from the NF-e key, in batches of 50 (the tag always wins).
  const keys = [...new Set(orders.filter((order) => order.sale === null).map((order) => order.invoiceKey))];
  const byKey = new Map<string, KeySale>();
  for (let start = 0; start < keys.length && result.notice === null; start += KEYS_PER_CALL) {
    calls++;
    try {
      for (const [key, found] of await invoiceKeySales(keys.slice(start, start + KEYS_PER_CALL))) byKey.set(key, found);
    } catch (error) {
      result.notice = isLimit(error) ? LIMIT_NOTICE : `Envios feitos fora do app não conferidos agora: ${reasonOf(error)}`;
    }
  }
  if (result.notice === LIMIT_NOTICE) return result;

  const bySale = new Map<number, SaleOrder[]>();
  for (const order of orders) {
    const found = order.sale === null ? byKey.get(order.invoiceKey) : undefined;
    const sale = order.sale ?? found?.sale;
    // The note of one envio of a sale with two origins: the label is recorded on that envio (D-323).
    const placed = found?.shipment && !order.record.remessa ? { ...order, record: { ...order.record, remessa: found.shipment } } : order;
    if (sale) bySale.set(sale, [...(bySale.get(sale) ?? []), placed]);
  }

  for (const [sale, saleOrders] of bySale) {
    if (calls >= CALL_BUDGET) {
      result.notice = "Muitas vendas para uma vez só: o resto vai na próxima atualização.";
      break;
    }
    try {
      calls++;
      const known = new Map((await fetchSale(sale)).labels.map((label) => [label.id, label]));
      result.sales++;
      for (const { record } of saleOrders) {
        const label = known.get(record.melhorEnvioId);
        if (label && (sameRecord(record, label) || label.status === "cancelada")) {
          result.unchanged++;
          continue;
        }
        if (!label && record.situacao === "cancelada") continue;
        calls++;
        await recordLabel(sale, record);
        result.sent++;
        if (!result.updated.includes(sale)) result.updated.push(sale);
      }
    } catch (error) {
      if (isLimit(error)) {
        result.notice = LIMIT_NOTICE;
        break;
      }
      result.failed.push({ sale, reason: reasonOf(error) });
    }
  }
  return result;
}
