import { ORIGIN_IDS, type OriginId } from "@/config/origins";
import type { QuoteOptions, QuoteRequest, Volume } from "./schemas";
import { requestSignature } from "./signature";
import type { QuoteOption } from "./types";

const ORIGIN_KEY = "cotador:lastOrigin";
const HISTORY_KEY = "cotador:history";
const HISTORY_MAX = 10;

export type HistoryEntry = {
  id: string;
  /** Epoch milliseconds. */
  at: number;
  originId: OriginId;
  destinationCep: string;
  volumes: Volume[];
  options: QuoteOptions;
  bestPrice: number;
  bestService: string;
  bestCompany: string;
};

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Storage may be full or blocked (private mode); persistence is optional.
  }
}

export function loadLastOrigin(): OriginId | null {
  const value = read(ORIGIN_KEY);
  return value && (ORIGIN_IDS as readonly string[]).includes(value) ? (value as OriginId) : null;
}

export function saveLastOrigin(id: OriginId): void {
  write(ORIGIN_KEY, id);
}

export function loadHistory(): HistoryEntry[] {
  const raw = read(HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

/** Adds an entry to the front of the history, keeping at most HISTORY_MAX entries. */
export function pushHistory(entry: HistoryEntry): HistoryEntry[] {
  const next = [entry, ...loadHistory().filter((e) => e.id !== entry.id)].slice(0, HISTORY_MAX);
  write(HISTORY_KEY, JSON.stringify(next));
  return next;
}

/** Builds the history record for a successful quote from the request and its cheapest option. */
export function createHistoryEntry(request: QuoteRequest, best: QuoteOption): HistoryEntry {
  const now = Date.now();
  return {
    // Same inputs reuse the same id, so repeating a quote moves it up instead of duplicating it.
    id: requestSignature(request),
    at: now,
    originId: request.originId,
    destinationCep: request.destinationCep,
    volumes: request.volumes,
    options: request.options,
    bestPrice: best.price,
    bestService: best.service,
    bestCompany: best.company,
  };
}

const PENDING_KEY = "cotador:pendingPayment";

export type PendingPix = { paymentId: string; amount: number; qrCodeUrl: string; copyPaste: string; expiresAt?: string };

/** Orders waiting for a PIX to land, kept so a closed tab can resume without paying twice. */
export type PendingPayment = {
  orders: string[];
  total: number;
  /** Human summary, e.g. "Correios · PAC para Maria". */
  label: string;
  pix: PendingPix;
  /** Epoch milliseconds. */
  createdAt: number;
};

export function savePendingPayment(pending: PendingPayment): void {
  write(PENDING_KEY, JSON.stringify(pending));
}

export function loadPendingPayment(): PendingPayment | null {
  const raw = read(PENDING_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingPayment>;
    const valid =
      Array.isArray(value.orders) &&
      value.orders.every((id) => typeof id === "string") &&
      typeof value.total === "number" &&
      typeof value.pix?.paymentId === "string" &&
      typeof value.pix?.copyPaste === "string";
    return valid ? (value as PendingPayment) : null;
  } catch {
    return null;
  }
}

export function clearPendingPayment(): void {
  try {
    globalThis.localStorage?.removeItem(PENDING_KEY);
  } catch {
    // Storage may be blocked; nothing to clear then.
  }
}

const SALE_SYNC_KEY = "cotador:sistemaEnvios";
const SALE_SYNC_MAX = 300;

/** What the management system already accepted per Melhor Envio order ("situação|rastreio"). */
function loadSaleSyncMap(): Record<string, string> {
  const raw = read(SALE_SYNC_KEY);
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function loadSaleSync(order: string): string | null {
  const value = loadSaleSyncMap()[order];
  return typeof value === "string" ? value : null;
}

export function saveSaleSync(order: string, signature: string): void {
  const entries = Object.entries(loadSaleSyncMap()).filter(([id]) => id !== order);
  entries.push([order, signature]);
  write(SALE_SYNC_KEY, JSON.stringify(Object.fromEntries(entries.slice(-SALE_SYNC_MAX))));
}

const SALE_LINK_KEY = "cotador:sistemaVinculos";

/**
 * Orders made outside the integration (no "Venda N" tag) that the user registered in a sale, so
 * the Envios screen keeps sending their tracking to that sale.
 */
function loadSaleLinks(): Record<string, number> {
  const raw = read(SALE_LINK_KEY);
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function loadSaleLink(order: string): number | null {
  const value = loadSaleLinks()[order];
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

export function saveSaleLink(order: string, sale: number): void {
  const entries = Object.entries(loadSaleLinks()).filter(([id]) => id !== order);
  entries.push([order, sale]);
  write(SALE_LINK_KEY, JSON.stringify(Object.fromEntries(entries.slice(-SALE_SYNC_MAX))));
}
