import { REMESSA_NEEDED, requoteRecord, type Requote, type RequoteRecord } from "./requote";
import { z } from "zod";
import { ORIGINS, ORIGIN_IDS, type OriginId } from "@/config/origins";
import { normalizeDocument } from "./documents";
import { QuoteError } from "./errors";
import { formatCep, onlyDigits } from "./format";
import { MAX_NFE_XML_BYTES, NfeXmlError, parseNfeXml } from "./nfeXml";
import type { QuoteOption } from "./types";
import { boxesFromWeight, type BoxPlan, type LoadedNfe } from "./vibe";
import type { RecipientInput } from "./recipient";

/**
 * Sales from the management system ("/sistema" of the site): the system gives the sale (recipient,
 * NF-e, boxes, chosen freight) and records the label the app made. Contract "Sistema ↔ Frete" in
 * docs/LOJA-CONTRATO.md of the site. Pure rules here; the HTTP side is in sistemaClient.ts.
 */

/** The quote form holds at most 20 volume lines of at most 50 identical boxes each. */
const MAX_LINES = 20;
const MAX_BOXES = MAX_LINES * 50;

export const SALE_TOO_MANY_BOXES = `A nota tem caixas demais para uma cotação (máximo de ${MAX_BOXES}).`;
export const SALE_NO_POSTAL_CODE = "A venda não tem um CEP de entrega válido.";
export const SALE_NOT_WEIGHED = "A nota não informa o peso dos volumes: preencha os volumes antes de cotar.";

/** Tag on the Melhor Envio order, so the Envios screen knows which sale it belongs to. */
export const saleTag = (number: number) => `Venda ${number}`;
const SALE_TAG = /^Venda (\d{1,9})$/;

export function saleNumberFromTags(tags: (string | null | undefined)[]): number | null {
  for (const tag of tags) {
    const match = SALE_TAG.exec(tag?.trim() ?? "");
    if (match) return Number(match[1]);
  }
  return null;
}

/** Id of an envio of the sale (D-323): "porto-alegre", "santa-cruz-do-sul". */
export const SHIPMENT_ID = /^[a-z0-9-]{1,60}$/;

/** Tag on the Melhor Envio order of one envio of a sale with two origins, so F2 records it on that envio. */
export const shipmentTag = (id: string) => `Envio ${id}`;
const SHIPMENT_TAG = /^Envio ([a-z0-9-]{1,60})$/;

export function shipmentFromTags(tags: (string | null | undefined)[]): string | null {
  for (const tag of tags) {
    const match = SHIPMENT_TAG.exec(tag?.trim() ?? "");
    if (match) return match[1];
  }
  return null;
}

/* ------------------------------------------------------------------ the answer of the system */

const text = z
  .string()
  .nullish()
  .transform((value) => value?.trim() ?? "");

const number = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((value) => {
    if (value === null || value === undefined || value === "") return null;
    const parsed = typeof value === "number" ? value : Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  });

const addressSchema = z.looseObject({
  cep: text,
  logradouro: text,
  numero: text,
  complemento: text,
  bairro: text,
  cidade: text,
  uf: text,
});

const labelSchema = z.looseObject({
  melhorEnvioId: z.union([z.string(), z.number()]).transform(String),
  transportadora: text,
  servico: text,
  valorPagoCentavos: number,
  rastreio: text,
  situacao: text,
});

/** The parts of GET {SISTEMA_API_URL}/vendas/{numero} the app reads. Everything else is ignored. */
export const saleResponseSchema = z.looseObject({
  numero: z.coerce.number().int().positive(),
  origemPadrao: text,
  destinatario: z.looseObject({
    nome: text,
    documento: text,
    telefone: text,
    email: text,
    enderecoEntrega: addressSchema.nullish(),
  }),
  nota: z
    .looseObject({
      /** D-302: "remessa" = simples remessa to the receiver (then destinatario is the receiver); else the sale's NF-e. */
      tipo: text,
      numero: z.union([z.number(), z.string()]).nullish(),
      serie: z.union([z.number(), z.string()]).nullish(),
      chave: text,
      valorTotalCentavos: number,
      xml: z.string().nullish(),
    })
    .nullish(),
  volumes: z
    .looseObject({
      quantidadeCaixas: number,
      pesoBrutoKg: number,
      pesoLiquidoKg: number,
      volumes: z.array(z.looseObject({ quantidade: number, pesoBrutoKg: number })).nullish(),
    })
    .nullish(),
  frete: z
    .array(
      z.looseObject({
        transportadora: text,
        servico: text,
        melhorEnvioServicoId: number,
        valorCentavos: number,
        prazoDiasUteis: number,
      }),
    )
    .nullish(),
  envios: z.array(labelSchema).nullish(),
  /** D-323: the envio asked with ?remessa= (its note, volumes, freight and labels), or null. */
  remessa: z.string().nullish(),
  /** D-323: the envios of the sale (one per origin); a sale of one origin has one. */
  remessas: z.array(z.unknown()).nullish(),
});

/** One envio of the sale (F1 `remessas[]`); a malformed one is left out rather than failing the sale. */
const shipmentSchema = z.looseObject({
  id: z.string().regex(SHIPMENT_ID),
  rotulo: text,
  indice: number,
  total: number,
  origem: text,
  cepOrigem: text,
  itens: z
    .array(z.looseObject({ nome: text, opcoes: text, quantidade: number, unidade: text }))
    .nullish()
    .transform((items) => items ?? []),
  pesoLiquidoKg: number,
  volumes: z.looseObject({ quantidadeCaixas: number, pesoBrutoKg: number, pesoLiquidoKg: number }).nullish(),
  servicoCotado: z
    .looseObject({ transportadora: text, servico: text, valorCentavos: number, prazoDiasUteis: number })
    .nullish(),
  nota: z
    .looseObject({ tipo: text, numero: z.union([z.number(), z.string()]).nullish(), chave: text })
    .nullish(),
  etiquetas: z
    .array(labelSchema)
    .nullish()
    .transform((labels) => labels ?? []),
  despacho: z.looseObject({ em: text, rastreio: text }).nullish(),
});

/** Only the labels of the same answer, when nothing else of the sale matters. */
export const saleLabelsSchema = saleResponseSchema.pick({ numero: true, envios: true });

export type SaleResponse = z.output<typeof saleResponseSchema>;

/* ------------------------------------------------------------------ the sale on screen */

/** The freight chosen when the sale was made. */
export type SaleFreight = {
  carrier: string;
  service: string;
  /** Melhor Envio service id, when the system knows it. */
  serviceId: number | null;
  /** In reais; null when the system has no price. */
  price: number | null;
  days: number | null;
};

export type InvoiceKind = "venda" | "remessa";

/** "NF de simples remessa nº 12" or "NF de venda nº 34": what the screens call the note of the label. */
export const invoiceName = (kind: InvoiceKind, number: string) =>
  `${kind === "remessa" ? "NF de simples remessa" : "NF de venda"}${number ? ` nº ${number}` : ""}`;

/** "CPF 123.456.789-09" / "CNPJ 12.345.678/0001-90", for checking the recipient before paying. */
export function documentName(document: string): string {
  const digits = document.toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (digits.length === 11) return `CPF ${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  if (digits.length === 14) {
    return `CNPJ ${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  return digits;
}

/** A label the system already has for this sale. */
export type SaleLabel = { id: string; carrier: string; service: string; price: number | null; tracking: string; status: string };

export type SistemaSale = {
  number: number;
  origin: OriginId;
  /** Delivery CEP, 8 digits: what the quote uses. */
  postalCode: string;
  recipient: RecipientInput;
  /** Empty when the note has no weight: the volumes are typed by hand. */
  boxes: BoxPlan[];
  totalWeight: number;
  /** The NF-e XML read as if imported; null when it is missing or unreadable. */
  invoice: LoadedNfe | null;
  /** Access key from the system, used when the XML cannot be. */
  invoiceKey: string;
  invoiceNumber: string;
  /** Which note goes on the label: the sale's NF-e, or the simples remessa to a receiver (person). */
  invoiceKind: InvoiceKind;
  chosen: SaleFreight | null;
  labels: SaleLabel[];
  warnings: string[];
  /** D-323: the envio this answer is about (its note, boxes, freight and labels), or null for the whole sale. */
  shipment: string | null;
  /** D-323: the envios of the sale; with more than one, the label is made one envio at a time. */
  shipments: SaleShipment[];
};

/** One envio of a sale (D-323): its origin, items, note and labels. */
export type SaleShipment = {
  id: string;
  /** "Pulseiras — Porto Alegre"; empty for a sale of one origin. */
  label: string;
  index: number;
  total: number;
  /** The app's origin for the envio's CEP; null when the app has no origin there. */
  origin: OriginId | null;
  originName: string;
  originCep: string;
  items: { name: string; options: string; quantity: number | null; unit: string }[];
  netWeight: number | null;
  boxes: number | null;
  grossWeight: number | null;
  quoted: SaleFreight | null;
  /** The note of the label (the remessa when there is one); null while the envio has no authorized note. */
  invoice: { kind: InvoiceKind; number: string; key: string } | null;
  labels: SaleLabel[];
  /** Tracking typed when the envio was marked dispatched in the system, or "" ; null when not dispatched. */
  dispatched: { tracking: string } | null;
};

/** The sale has two origins: each envio gets its own label. */
export const hasManyShipments = (sale: Pick<SistemaSale, "shipments">) => sale.shipments.length > 1;

/** The envio on screen, when the sale has several. */
export const currentShipment = (sale: Pick<SistemaSale, "shipment" | "shipments">) =>
  sale.shipments.length > 1 ? (sale.shipments.find((item) => item.id === sale.shipment) ?? null) : null;

/** "Envio 1 de 2 · Ingressos — Santa Cruz do Sul" */
export const shipmentName = (shipment: Pick<SaleShipment, "index" | "total" | "label" | "originName">) =>
  `Envio ${shipment.index} de ${shipment.total} · ${shipment.label || shipment.originName}`;

/**
 * Block 161 rule 3: the note of one envio never goes on the label of the other. The message when
 * `key` is the note of another envio of the sale on screen; null when it is not.
 */
export function otherShipmentKey(sale: Pick<SistemaSale, "shipment" | "shipments">, key: string): string | null {
  const current = currentShipment(sale);
  const digits = onlyDigits(key);
  if (!current || digits.length !== 44) return null;
  const other = sale.shipments.find((item) => item.id !== current.id && item.invoice?.key === digits);
  if (!other) return null;
  return `Esta nota é do ${shipmentName(other)}: não pode ir na etiqueta do ${shipmentName(current)}. Use a nota deste envio.`;
}

const round = (value: number, decimals: number) => Number(value.toFixed(decimals));
const toCents = (value: number) => Math.round(value * 100);

/** Each box's own gross weight when the note has it for every volume line, else nothing. */
function perBoxWeights(lines: { quantidade: number | null; pesoBrutoKg: number | null }[]): (number | null)[] {
  const weights: number[] = [];
  for (const line of lines) {
    const quantity = Math.trunc(line.quantidade ?? 0);
    if (quantity <= 0 || !(line.pesoBrutoKg && line.pesoBrutoKg > 0)) return [];
    for (let i = 0; i < quantity; i++) weights.push(round(line.pesoBrutoKg / quantity, 3));
  }
  return weights;
}

/**
 * Declares the value of the note, split by weight, so the insurance matches the invoice. The cents
 * left over by the split go to one box of their own (when the form has room for one more line).
 */
export function spreadInvoiceValue(boxes: BoxPlan[], valueCents: number): BoxPlan[] {
  const weight = boxes.reduce((sum, box) => sum + box.weight * box.quantity, 0);
  if (!(valueCents > 0) || !(weight > 0)) return boxes;
  const plan = boxes.map((box) => ({ ...box, insurance: Math.floor((valueCents * box.weight) / weight) / 100 }));
  const spread = plan.reduce((sum, box) => sum + toCents(box.insurance) * box.quantity, 0);
  const left = valueCents - spread;
  if (left === 0) return plan;
  const last = plan[plan.length - 1];
  if (last.quantity === 1) {
    last.insurance = (toCents(last.insurance) + left) / 100;
  } else if (plan.length < MAX_LINES) {
    last.quantity -= 1;
    plan.push({ ...last, quantity: 1, insurance: (toCents(last.insurance) + left) / 100 });
  }
  return plan;
}

function originFrom(value: string): OriginId {
  return (ORIGIN_IDS as readonly string[]).includes(value) ? (value as OriginId) : "poa";
}

function readInvoice(xml: string | null | undefined): { invoice: LoadedNfe | null; problem: string | null } {
  if (!xml?.trim()) return { invoice: null, problem: "O sistema não mandou o XML da nota: anexe o XML ou use a chave na contratação." };
  if (new TextEncoder().encode(xml).length > MAX_NFE_XML_BYTES) {
    return { invoice: null, problem: "O XML da nota é grande demais para uma NF-e." };
  }
  try {
    return { invoice: { nfe: parseNfeXml(xml), xml }, problem: null };
  } catch (error) {
    const reason = error instanceof NfeXmlError ? error.message : "Não foi possível ler o XML da nota.";
    return { invoice: null, problem: `XML da nota: ${reason}` };
  }
}

const toLabel = (label: z.output<typeof labelSchema>): SaleLabel => ({
  id: label.melhorEnvioId,
  carrier: label.transportadora,
  service: label.servico,
  price: label.valorPagoCentavos === null ? null : label.valorPagoCentavos / 100,
  tracking: label.rastreio,
  status: label.situacao,
});

/** The app's origin whose CEP is the envio's; null when none is. */
const originByCep = (cep: string): OriginId | null => ORIGINS.find((origin) => origin.cep === onlyDigits(cep))?.id ?? null;

function readShipments(raw: unknown[] | null | undefined): SaleShipment[] {
  const shipments: SaleShipment[] = [];
  for (const item of raw ?? []) {
    const parsed = shipmentSchema.safeParse(item);
    if (!parsed.success) continue;
    const value = parsed.data;
    const quoted = value.servicoCotado;
    const note = value.nota;
    const key = onlyDigits(note?.chave ?? "");
    shipments.push({
      id: value.id,
      label: value.rotulo,
      index: Math.trunc(value.indice ?? shipments.length + 1),
      total: Math.trunc(value.total ?? raw?.length ?? 1),
      origin: originByCep(value.cepOrigem),
      originName: value.origem,
      originCep: onlyDigits(value.cepOrigem),
      items: value.itens.map((line) => ({ name: line.nome, options: line.opcoes, quantity: line.quantidade, unit: line.unidade })),
      netWeight: value.pesoLiquidoKg,
      boxes: value.volumes?.quantidadeCaixas ?? null,
      grossWeight: value.volumes?.pesoBrutoKg ?? null,
      quoted: quoted
        ? {
            carrier: quoted.transportadora,
            service: quoted.servico,
            serviceId: null,
            price: quoted.valorCentavos === null ? null : quoted.valorCentavos / 100,
            days: quoted.prazoDiasUteis,
          }
        : null,
      invoice: note
        ? {
            kind: note.tipo === "remessa" ? "remessa" : "venda",
            number: note.numero === null || note.numero === undefined ? "" : String(note.numero),
            key,
          }
        : null,
      labels: value.etiquetas.map(toLabel),
      dispatched: value.despacho ? { tracking: value.despacho.rastreio } : null,
    });
  }
  return shipments;
}

/** The reduced view of a sale that goes to the browser. */
export function toSistemaSale(response: SaleResponse): SistemaSale {
  const volumes = response.volumes;
  if (Math.trunc(volumes?.quantidadeCaixas ?? 1) > MAX_BOXES) throw new QuoteError(422, SALE_TOO_MANY_BOXES);

  const warnings: string[] = [];
  const note = response.nota;
  const { invoice, problem } = readInvoice(note?.xml);
  if (problem) warnings.push(problem);

  const address = response.destinatario.enderecoEntrega;
  let postalCode = onlyDigits(address?.cep ?? "");
  const invoiceCep = invoice?.nfe.recipient.postalCode ?? "";
  if (postalCode.length !== 8) {
    if (!/^\d{8}$/.test(invoiceCep)) throw new QuoteError(422, SALE_NO_POSTAL_CODE);
    postalCode = invoiceCep;
  } else if (/^\d{8}$/.test(invoiceCep) && invoiceCep !== postalCode) {
    warnings.push(
      `O CEP da nota (${formatCep(invoiceCep)}) é diferente do CEP de entrega da venda (${formatCep(postalCode)}). ${note?.tipo === "remessa" ? "Confira a NF de simples remessa no sistema." : REMESSA_NEEDED}`,
    );
  }

  const invoiceKey = onlyDigits(note?.chave ?? "");
  if (invoice && invoiceKey && invoice.nfe.key !== invoiceKey) {
    warnings.push("A chave do XML é diferente da chave da nota registrada na venda. Confira se é a nota certa.");
  }

  const total = volumes?.pesoBrutoKg ?? volumes?.pesoLiquidoKg ?? null;
  const count = volumes?.quantidadeCaixas ?? invoice?.nfe.volumes?.count ?? null;
  let boxes = boxesFromWeight(total ?? invoice?.nfe.volumes?.grossWeight ?? null, count, perBoxWeights(volumes?.volumes ?? []));
  if (boxes.length === 0) warnings.push(SALE_NOT_WEIGHED);
  const valueCents = note?.valorTotalCentavos ?? (invoice ? toCents(invoice.nfe.totalValue) : 0);
  boxes = spreadInvoiceValue(boxes, valueCents);

  const freights = response.frete ?? [];
  const first = freights[0];
  const chosen: SaleFreight | null = first
    ? {
        carrier: first.transportadora,
        service: first.servico,
        serviceId: first.melhorEnvioServicoId,
        price: first.valorCentavos === null ? null : first.valorCentavos / 100,
        days: first.prazoDiasUteis,
      }
    : null;
  const shipments = readShipments(response.remessas);
  const shipment = response.remessa && shipments.some((item) => item.id === response.remessa) ? response.remessa : null;
  const envio = shipments.length > 1 ? (shipments.find((item) => item.id === shipment) ?? null) : null;
  // An envio leaves from its own origin; the sale's default origin is for the whole sale.
  const origin = envio?.origin ?? originFrom(response.origemPadrao);
  if (envio && !envio.origin) {
    warnings.push(`O app não tem a origem ${envio.originName || formatCep(envio.originCep)} deste envio: confira a origem antes de cotar.`);
  }
  if (freights.length > 1 && shipments.length <= 1) {
    warnings.push(`A venda tem ${freights.length} remessas com frete. Esta tela faz a etiqueta da nota inteira: confira a origem e os volumes.`);
  }

  const person = response.destinatario;
  const recipient: RecipientInput = {
    name: person.nome,
    document: normalizeDocument(person.documento),
    phone: onlyDigits(person.telefone),
    email: person.email,
    address: address?.logradouro ?? "",
    number: address?.numero ?? "",
    complement: address?.complemento ?? "",
    district: address?.bairro ?? "",
    city: address?.cidade ?? "",
    stateAbbr: (address?.uf ?? "").toUpperCase(),
  };

  return {
    number: response.numero,
    origin,
    postalCode,
    recipient,
    boxes,
    totalWeight: round(boxes.reduce((sum, box) => sum + box.weight * box.quantity, 0), 3),
    invoice,
    invoiceKey: invoice?.nfe.key ?? invoiceKey,
    invoiceNumber: invoice?.nfe.number ?? (note?.numero === null || note?.numero === undefined ? "" : String(note.numero)),
    invoiceKind: note?.tipo === "remessa" ? "remessa" : "venda",
    chosen,
    labels: (response.envios ?? []).map(toLabel),
    warnings,
    shipment,
    shipments,
  };
}

/** Labels of the sale that still count (a cancelled one does not stop a new label). */
export const activeLabels = (sale: SistemaSale) => sale.labels.filter((label) => label.status !== "cancelada");

/* ------------------------------------------------------------------ the chosen service in the quote */

/** Names compare without case, accents, spaces or punctuation (".Package" = "package"). */
const comparable = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** Is this quote option the freight chosen in the sale? By Melhor Envio id when known, else by name. */
export function isChosenOption(option: QuoteOption, chosen: SaleFreight): boolean {
  if (chosen.serviceId !== null) return option.id === chosen.serviceId;
  const service = comparable(chosen.service);
  if (!service || comparable(option.service) !== service) return false;
  const carrier = comparable(chosen.carrier);
  const company = comparable(option.company);
  return !carrier || !company || company.includes(carrier) || carrier.includes(company);
}

/** "Correios · PAC" */
export const freightName = (freight: { carrier: string; service: string }) =>
  [freight.carrier, freight.service].filter(Boolean).join(" · ") || "Frete da venda";

/** True when the sale has a price and the quote's differs from it. */
export function priceDiffers(chosen: SaleFreight, option: QuoteOption): boolean {
  return chosen.price !== null && toCents(chosen.price) !== toCents(option.price);
}

/* ------------------------------------------------------------------ the label sent back */

export const LABEL_SITUATIONS = ["gerada", "postada", "cancelada"] as const;
export type LabelSituation = (typeof LABEL_SITUATIONS)[number];

const POSTED = new Set(["posted", "received", "delivered", "undelivered"]);

/** Situation the system records for a Melhor Envio status; null while the label does not exist yet. */
export function situationFor(status: string, tracking: string | null = null, generated = false): LabelSituation | null {
  if (status === "canceled") return "cancelada";
  if (POSTED.has(status)) return "postada";
  if (status === "generated") return "gerada";
  // Paid and already with a tracking code (Azul Cargo gives it at payment): the label exists for the sale.
  if (status === "released" && (tracking?.trim() ?? "") !== "") return "gerada";
  // Paid with `generated_at` set: the label exists (and prints) even if the status has not moved yet.
  if (status === "released" && generated) return "gerada";
  return null;
}

/** Same situation and tracking as the system already has: nothing to send. */
export function sameRecord(record: Pick<LabelRecord, "situacao" | "rastreio">, label: Pick<SaleLabel, "status" | "tracking">): boolean {
  return label.status === record.situacao && (label.tracking ?? "").trim() === (record.rastreio ?? "");
}

/** The system accepts letters, digits, space, dot, hyphen and slash in a tracking code. */
const TRACKING = /^[\p{L}\p{N} ._/-]{1,60}$/u;

export type LabelRecord = {
  melhorEnvioId: string;
  transportadora: string | null;
  servico: string | null;
  valorPagoCentavos: number | null;
  rastreio: string | null;
  linkRastreio: string | null;
  situacao: LabelSituation;
  /** Only when the contract quoted again for the invoice's CEP (block 125). */
  recotacao?: RequoteRecord;
  /** D-323: the envio of the label in a sale with two origins (the id of F1 remessas[]). */
  remessa?: string;
};

/** Body of POST {SISTEMA_API_URL}/vendas/{numero}/envio. */
export function labelRecord(order: {
  id: string;
  carrier: string;
  service: string;
  price: number | null;
  tracking: string | null;
  situation: LabelSituation;
  requote?: Requote | null;
  /** The envio of a sale with two origins: from the order's tag, or from F3 for an order made outside the app. */
  shipment?: string | null;
}): LabelRecord {
  const tracking = order.tracking?.trim() ?? "";
  const valid = TRACKING.test(tracking);
  return {
    melhorEnvioId: order.id,
    transportadora: order.carrier.trim().slice(0, 80) || null,
    servico: order.service.trim().slice(0, 80) || null,
    valorPagoCentavos: order.price === null ? null : toCents(order.price),
    rastreio: valid ? tracking : null,
    linkRastreio: valid ? `https://melhorrastreio.com.br/rastreio/${encodeURIComponent(tracking)}` : null,
    situacao: order.situation,
    ...(order.requote ? { recotacao: requoteRecord(order.requote, order.price) } : {}),
    ...(order.shipment ? { remessa: order.shipment } : {}),
  };
}

/** What the app remembers about a record already accepted by the system (same = no need to send again). */
export const recordSignature = (record: Pick<LabelRecord, "situacao" | "rastreio">) =>
  `${record.situacao}|${record.rastreio ?? ""}`;

/** The signature the record of an order would have now; null while there is nothing to record. */
export function expectedSignature(status: string, tracking: string | null, generated = false): string | null {
  const situacao = situationFor(status, tracking, generated);
  if (!situacao) return null;
  const code = tracking?.trim() ?? "";
  return recordSignature({ situacao, rastreio: TRACKING.test(code) ? code : null });
}
