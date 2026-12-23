import "server-only";
import { z } from "zod";
import { QuoteError } from "./errors";
import { mockSistemaFetch } from "./sistemaMock";
import { getOrigin } from "@/config/origins";
import type { ContractRequest } from "./recipient";
import {
  currentShipment,
  otherShipmentKey,
  saleLabelsSchema,
  saleResponseSchema,
  shipmentName,
  toSistemaSale,
  type LabelRecord,
  type SistemaSale,
} from "./sistema";

const TIMEOUT_MS = 15_000;

export const SISTEMA_UNAVAILABLE = "Não foi possível falar com o sistema agora.";

/** Reasons the system gives (409) for a sale that gets no label, in the app's words. */
const BLOCKS: Record<string, string> = {
  SEM_NOTA: "A venda ainda não tem NF-e autorizada. Emita a nota no sistema antes da etiqueta.",
  NAO_APROVADA: "A venda não está aprovada no sistema. Só venda aprovada gera etiqueta.",
  FRETE_SEM_ETIQUETA: "O frete desta venda é FOB ou retirada: não há etiqueta a gerar.",
  ENVIO_CANCELADO: "Essa etiqueta já está cancelada no sistema.",
};

type Config = { url: string; key: string; mock: boolean };

/** The site's door for the label app, used when SISTEMA_API_URL is not set. */
export const DEFAULT_SISTEMA_API_URL = "https://www.dsegbrasil.com.br/api/sistema/frete";

/**
 * The key is SISTEMA_FRETE_KEY, the same name and value as on the site (SISTEMA_API_KEY is
 * accepted too). SISTEMA_API_URL is optional, up to /frete; "mock" answers with fictitious
 * sales, only outside Vercel production (local tests).
 */
function sistemaConfig(): Config | null {
  const url = process.env.SISTEMA_API_URL?.trim().replace(/\/+$/, "") || DEFAULT_SISTEMA_API_URL;
  if (url === "mock") return process.env.VERCEL_ENV === "production" ? null : { url, key: "", mock: true };
  const key = process.env.SISTEMA_FRETE_KEY?.trim() || process.env.SISTEMA_API_KEY?.trim();
  return key ? { url, key, mock: false } : null;
}

export function sistemaConfigured(): boolean {
  return sistemaConfig() !== null;
}

/** Logs only the sale number and what went wrong: never the key, names or addresses. */
function logFailure(sale: number, reason: string) {
  console.error(`[sistema] venda ${sale}: ${reason}`);
}

type Reply = { status: number; body: unknown };

async function call(config: Config, path: string, init: { method: "GET" | "POST"; body?: unknown; timeoutMs?: number }): Promise<Reply | null> {
  if (config.mock) return mockSistemaFetch(init.method, path, init.body);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? TIMEOUT_MS);
  try {
    const response = await fetch(`${config.url}${path}`, {
      method: init.method,
      headers: {
        Accept: "application/json",
        "x-api-key": config.key,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
      cache: "no-store",
    });
    const body: unknown = await response.json().catch(() => null);
    return { status: response.status, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const errorCode = (body: unknown): string => {
  const erro = (body as { erro?: { codigo?: unknown } } | null)?.erro;
  return typeof erro?.codigo === "string" ? erro.codigo : "";
};

/** The field the system refused (400 CAMPO_INVALIDO), when it is one of the label's own fields. */
const FIELDS = new Set(["melhorEnvioId", "transportadora", "servico", "valorPagoCentavos", "rastreio", "linkRastreio", "situacao", "remessa"]);
const errorField = (body: unknown): string | null => {
  const campo = (body as { erro?: { campo?: unknown } } | null)?.erro?.campo;
  return typeof campo === "string" && FIELDS.has(campo) ? campo : null;
};

/** Turns any non-2xx answer into a message the screen can show. */
function failure(sale: number, reply: Reply | null): QuoteError {
  if (!reply) {
    logFailure(sale, "sem resposta");
    return new QuoteError(502, SISTEMA_UNAVAILABLE);
  }
  const code = errorCode(reply.body);
  if (reply.status === 404 && code === "REMESSA_NAO_ENCONTRADA") return new QuoteError(404, SHIPMENT_NOT_FOUND);
  if (reply.status === 404) return new QuoteError(404, "Venda não encontrada no sistema.");
  if (reply.status === 409 && BLOCKS[code]) return new QuoteError(409, BLOCKS[code]);
  if (reply.status === 429) return new QuoteError(429, "Muitas consultas seguidas ao sistema. Espere 1 minuto.");
  if (reply.status === 400 && code === "CAMPO_INVALIDO") {
    // Trying again sends the same data: this one needs a fix, not a retry.
    const field = errorField(reply.body);
    logFailure(sale, `campo inválido${field ? ` ${field}` : ""}`);
    return new QuoteError(422, `O sistema recusou os dados do envio${field ? ` (campo ${field})` : ""}. Avise o suporte do app.`);
  }
  if (reply.status === 401) {
    logFailure(sale, "chave recusada");
    return new QuoteError(502, "O sistema recusou a chave de acesso. Confira a configuração.");
  }
  logFailure(sale, `HTTP ${reply.status}${code ? ` ${code}` : ""}`);
  return new QuoteError(502, SISTEMA_UNAVAILABLE);
}

function requireConfig(): Config {
  const config = sistemaConfig();
  if (!config) throw new QuoteError(503, "A integração com o sistema não está configurada.");
  return config;
}

export const SHIPMENT_NOT_FOUND = "Esta venda não tem este envio no sistema.";

/** `/vendas/8060` or, for one envio of a sale with two origins (D-323), `/vendas/8060?remessa=porto-alegre`. */
const salePath = (number: number, shipment?: string | null) =>
  `/vendas/${number}${shipment ? `?remessa=${encodeURIComponent(shipment)}` : ""}`;

/**
 * One sale, reduced to what the quote and the label need. Read-only. With `shipment`, only that envio
 * of a sale with two origins: its note, boxes, freight and labels (the blocks of F1 are the envio's).
 */
export async function fetchSale(number: number, shipment?: string | null): Promise<SistemaSale> {
  const config = requireConfig();
  const reply = await call(config, salePath(number, shipment), { method: "GET" });
  if (!reply || reply.status < 200 || reply.status >= 300) throw failure(number, reply);

  const parsed = saleResponseSchema.safeParse(reply.body);
  if (!parsed.success) {
    logFailure(number, "resposta inesperada");
    throw new QuoteError(502, SISTEMA_UNAVAILABLE);
  }
  return toSistemaSale(parsed.data);
}

/** The documents page waits at most 10 s for an answer. */
const LABELS_TIMEOUT_MS = 8_000;

export type SaleLabelIds = { kind: "labels"; ids: string[] } | { kind: "not-found" } | { kind: "no-label-freight" };

/**
 * Melhor Envio ids of the labels recorded for a sale, without the cancelled ones. Only the records:
 * a sale that cannot be quoted (no CEP, too many boxes) still answers. A sale not approved or without
 * an NF-e has no label to hand out.
 */
export async function saleLabelIds(number: number, shipment?: string | null): Promise<SaleLabelIds> {
  const config = requireConfig();
  const reply = await call(config, salePath(number, shipment), { method: "GET", timeoutMs: LABELS_TIMEOUT_MS });
  const code = errorCode(reply?.body);
  if (reply?.status === 404 && code === "NAO_ENCONTRADA") return { kind: "not-found" };
  if (shipment && reply?.status === 404 && code === "REMESSA_NAO_ENCONTRADA") return singleShipmentLabels(config, number, shipment);
  if (reply?.status === 409 && code === "FRETE_SEM_ETIQUETA") return { kind: "no-label-freight" };
  if (reply?.status === 409 && (code === "SEM_NOTA" || code === "NAO_APROVADA")) return { kind: "labels", ids: [] };
  if (!reply || reply.status < 200 || reply.status >= 300) throw failure(number, reply);

  const parsed = saleLabelsSchema.safeParse(reply.body);
  if (!parsed.success || parsed.data.numero !== number) {
    logFailure(number, "resposta inesperada");
    throw new QuoteError(502, SISTEMA_UNAVAILABLE);
  }
  const ids = (parsed.data.envios ?? []).filter((label) => label.situacao !== "cancelada").map((label) => label.melhorEnvioId);
  return { kind: "labels", ids: [...new Set(ids)] };
}

/**
 * The envio asked is not one of a sale with two origins (D-323 answers 404 REMESSA_NAO_ENCONTRADA): a
 * sale of one origin whose only envio is the one asked gives its labels; any other sale gives none
 * ("aguardando"), so the labels of another envio never go out (rule of the site's block 163).
 */
async function singleShipmentLabels(config: Config, number: number, shipment: string): Promise<SaleLabelIds> {
  const reply = await call(config, salePath(number), { method: "GET", timeoutMs: LABELS_TIMEOUT_MS });
  if (!reply || reply.status < 200 || reply.status >= 300) return { kind: "labels", ids: [] };
  const parsed = saleLabelsSchema.extend({ remessas: z.array(z.looseObject({ id: z.string() })).nullish() }).safeParse(reply.body);
  const only = parsed.success && parsed.data.numero === number && parsed.data.remessas?.length === 1 ? parsed.data.remessas[0] : null;
  if (!parsed.success || only?.id !== shipment) return { kind: "labels", ids: [] };
  const ids = (parsed.data.envios ?? []).filter((label) => label.situacao !== "cancelada").map((label) => label.melhorEnvioId);
  return { kind: "labels", ids: [...new Set(ids)] };
}

/** At most this many NF-e keys per F3 call. */
export const KEYS_PER_CALL = 50;

const keySalesSchema = z.looseObject({
  vendas: z
    .array(z.looseObject({ chave: z.string(), numero: z.coerce.number().int().positive(), remessa: z.string().nullish() }))
    .nullish(),
});

/** The sale of an NF-e key and, for the note of one envio of a sale with two origins (D-323), the envio. */
export type KeySale = { sale: number; shipment: string | null };

/**
 * F3: the sale of each NF-e key (up to 50), for orders made outside the app. Keys without a sale of
 * the system are simply missing from the answer.
 */
export async function salesByInvoiceKeys(keys: string[]): Promise<Map<string, number>> {
  return new Map([...(await invoiceKeySales(keys))].map(([key, found]) => [key, found.sale]));
}

/** F3 with the envio of each note (`remessa`), when the note is of one envio of the sale. */
export async function invoiceKeySales(keys: string[]): Promise<Map<string, KeySale>> {
  const config = requireConfig();
  const chaves = [...new Set(keys)].slice(0, KEYS_PER_CALL);
  if (chaves.length === 0) return new Map();
  const reply = await call(config, "/notas/vendas", { method: "POST", body: { chaves } });
  if (!reply || reply.status < 200 || reply.status >= 300) throw failure(0, reply);
  const parsed = keySalesSchema.safeParse(reply.body);
  if (!parsed.success) {
    logFailure(0, "resposta inesperada em notas/vendas");
    throw new QuoteError(502, SISTEMA_UNAVAILABLE);
  }
  return new Map(
    (parsed.data.vendas ?? []).map((item) => [
      item.chave.replace(/\D/g, ""),
      { sale: item.numero, shipment: item.remessa && /^[a-z0-9-]{1,60}$/.test(item.remessa) ? item.remessa : null },
    ]),
  );
}

/**
 * Block 161: a contract for one envio of a sale with two origins uses only what is that envio's. Read
 * again from the system (never trusted from the browser): its origin, and its own note on the label.
 * The note of the other envio, a declaration or no note at all is refused before anything is created.
 */
export async function checkShipmentContract(contract: ContractRequest): Promise<void> {
  if (!contract.shipment) return;
  if (!contract.saleNumber) throw new QuoteError(422, "O envio precisa da venda dele.");
  const sale = await fetchSale(contract.saleNumber, contract.shipment);
  const envio = currentShipment(sale);
  if (!envio || sale.shipment !== contract.shipment) throw new QuoteError(404, SHIPMENT_NOT_FOUND);
  if (envio.origin && envio.origin !== contract.quote.originId) {
    const name = getOrigin(envio.origin).name;
    throw new QuoteError(422, `O ${shipmentName(envio)} sai de ${name}: cote com a origem ${name}.`);
  }
  const key = contract.content.kind === "invoice" ? contract.content.key.replace(/\D/g, "") : "";
  if (!sale.invoiceKey) throw new QuoteError(409, `O ${shipmentName(envio)} ainda não tem NF-e autorizada. Emita a nota deste envio antes da etiqueta.`);
  if (!key) throw new QuoteError(422, `O ${shipmentName(envio)} vai com a nota dele: use a NF-e deste envio, não a declaração de conteúdo.`);
  const other = otherShipmentKey(sale, key);
  if (other) throw new QuoteError(409, other);
  if (key !== sale.invoiceKey) throw new QuoteError(409, `Esta chave não é da nota do ${shipmentName(envio)}. Use a nota deste envio.`);
}

/** Records (or updates) a label of the sale. Idempotent on the system side by the Melhor Envio id. */
export async function recordLabel(number: number, record: LabelRecord): Promise<void> {
  const config = requireConfig();
  const reply = await call(config, `/vendas/${number}/envio`, { method: "POST", body: record });
  if (!reply || reply.status < 200 || reply.status >= 300) throw failure(number, reply);
}
