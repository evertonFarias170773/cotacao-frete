import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { QuoteError } from "./errors";
import { saleLabelIds, type SaleLabelIds } from "./sistemaClient";

/**
 * Rules shared by the routes the site's documents page calls (server to server). Nothing here logs
 * or returns customer data: only the sale number and codes.
 */

/** Same minimum as the site: a shorter key is treated as no key. */
const MIN_KEY = 32;

const NO_STORE = { "Cache-Control": "no-store" };

const MESSAGES = {
  CHAVE: [401, "Chave inválida."],
  SEM_ETIQUETA: [404, "A etiqueta desta venda ainda não está pronta."],
  VENDA_NAO_ENCONTRADA: [404, "Venda não encontrada."],
  FRETE_SEM_ETIQUETA: [409, "O frete desta venda é FOB ou retirada: não há etiqueta."],
  MELHOR_ENVIO_INDISPONIVEL: [503, "O Melhor Envio não respondeu. Tente de novo em instantes."],
  SISTEMA_INDISPONIVEL: [503, "O sistema não respondeu. Tente de novo em instantes."],
} as const;

export function documentError(codigo: keyof typeof MESSAGES): Response {
  const [status, mensagem] = MESSAGES[codigo];
  return Response.json({ erro: { codigo, mensagem } }, { status, headers: NO_STORE });
}

export const documentJson = (body: unknown) => Response.json(body, { headers: NO_STORE });

/** x-api-key against SISTEMA_FRETE_KEY, in constant time. */
function hasKey(request: Request): boolean {
  const key = process.env.SISTEMA_FRETE_KEY?.trim() ?? "";
  const given = request.headers.get("x-api-key") ?? "";
  if (key.length < MIN_KEY || !given) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(key));
}

/** Key first, then the sale number: without the key nothing is looked up. */
export function documentGate(request: Request, numero: string): { sale: number } | { response: Response } {
  if (!hasKey(request)) return { response: documentError("CHAVE") };
  const sale = /^\d{1,9}$/.test(numero) ? Number(numero) : 0;
  return sale > 0 ? { sale } : { response: documentError("VENDA_NAO_ENCONTRADA") };
}

/** The recorded labels of the sale, or the answer that replaces them (404, 409 or 503). */
export async function documentLabels(
  sale: number,
  read: (sale: number) => Promise<SaleLabelIds> = saleLabelIds,
): Promise<{ ids: string[] } | { response: Response }> {
  let found: SaleLabelIds;
  try {
    found = await read(sale);
  } catch (error) {
    if (!(error instanceof QuoteError)) logKind(sale, error);
    return { response: documentError("SISTEMA_INDISPONIVEL") };
  }
  if (found.kind === "not-found") return { response: documentError("VENDA_NAO_ENCONTRADA") };
  if (found.kind === "no-label-freight") return { response: documentError("FRETE_SEM_ETIQUETA") };
  return { ids: found.ids };
}

/** Only the kind of failure: a message could quote the recipient's data. */
export function logKind(sale: number, error: unknown) {
  const status = error instanceof QuoteError ? ` ${error.status}` : "";
  console.error(`[api/vendas] venda ${sale}: ${error instanceof Error ? error.name : "erro"}${status}`);
}

/** The page asks every minute: repeated questions in this window make one call to the system (60 a minute there). */
const CACHE_MS = 30_000;
const CACHE_MAX = 500;
const cache = new Map<number, { until: number; value: SaleLabelIds }>();

export async function cachedLabelIds(sale: number): Promise<SaleLabelIds> {
  const hit = cache.get(sale);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await saleLabelIds(sale);
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(sale, { until: Date.now() + CACHE_MS, value });
  return value;
}
