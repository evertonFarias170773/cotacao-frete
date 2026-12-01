import "server-only";
import bwipjs from "bwip-js/node";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { z } from "zod";
import { formatCep } from "./format";

/**
 * The waybill ("minuta") Azul Cargo and LATAM Cargo want with the label, drawn by the app because
 * the Melhor Envio API has no such file. Texts, order, numbering and formats follow Melhor Envio's
 * print page (checked Dec 2026); the data comes only from the order. What the order does not have
 * stays blank, never a placeholder.
 */

const AZUL = 9;

const text = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((value) => String(value ?? "").trim());

const partyFields = z.looseObject({
  name: text,
  phone: text,
  email: text,
  document: text,
  company_document: text,
  state_register: text,
  postal_code: text,
  address: text,
  location_number: text,
  complement: text,
  district: text,
  city: text,
  state_abbr: text,
  note: text,
});
const partySchema = z.preprocess((party) => party ?? {}, partyFields);

const hubSchema = z.looseObject({ city: text, airport: text }).nullish().catch(null);
/** Sizes come as "9.45"; kept as text because the LATAM waybill prints them untouched. */
const volumeSchema = z.looseObject({ height: text, width: text, length: text, weight: text });

export const waybillOrderSchema = z.looseObject({
  id: z.string(),
  tracking: text,
  insurance_value: text,
  billed_weight: text,
  collect: z.unknown(),
  from: partySchema,
  to: partySchema,
  // PHP sends an empty object as [], so an unexpected shape just means "nothing there".
  additional_info: z.looseObject({ from: hubSchema, to: hubSchema }).nullish().catch(null),
  service: z.looseObject({
    name: text,
    company: z.looseObject({ id: z.coerce.number(), picture: text }),
  }),
  invoice: z.looseObject({ key: text }).nullish().catch(null),
  dce: z.looseObject({ access_key: text }).nullish().catch(null),
  volumes: z.array(volumeSchema).min(1),
});
export type WaybillOrder = z.output<typeof waybillOrderSchema>;
type Party = WaybillOrder["from"];
type Volume = z.output<typeof volumeSchema>;

// ---- Texts Melhor Envio prints on every waybill ----

const PAYER = {
  document: "02.351.877/0013-96",
  name: "LWSA S/A",
  email: "LATAM@MELHORENVIO.COM.BR",
  phone: "(53) 4141-2888",
  ie: "ISENTO",
  address: "RUA ITAPAIÚNA, 2434",
  complement: "",
  cep: "05707-001",
  district: "JARDIM MORUMBI",
  city: "SÃO PAULO - SP",
};

const AZUL_COPY_NOTICE =
  "CÓPIA DO AWB AZUL CARGO - SOLICITAMOS QUE COLOQUE UMA CÓPIA DO LADO DE DENTRO DA EMBALAGEM.";

const AZUL_DECLARATION =
  "O(s) volume(s) foi (foram) submetido(s) a controles de segurança apropriados até o momento da entrega à Azul Linhas Brasileiras S.A, ficando protegidos contra violação durante sua preparação para embarque, armazenamento e transporte; Até o momento da entrega à Azul Linhas Brasileiras S.A, o(s) volume(s) foi (foram) manuseado(s) por pessoas devidamente autorizadas e treinadas para identificar artigos proibidos e/ou perigosos para o transporte aéreo e nenhum deles apresenta restrição junto às autoridades policiais/criminais; O(s) volume(s) foi (foram) devidamente conferido(s), inspecionado(s) e estão de acordo com a descrição contida no documento fiscal correspondente, cujas informações integrarão o Conhecimento de Transporte Eletrônico – CTE; O(s) volume(s) está(ão) acondicionado(s) em embalagem(ns) adequada(s) para garantir a sua preservação durante o transporte até sua entrega ao destinatário; Quaisquer irregularidades identificadas no(s) volume(s) serão imediatamente comunicadas à Azul Linhas Brasileiras S.A. Afirmo que o(s) volume(s) apresentado(s) NÃO CONTÉM nenhum dos itens a seguir, pois estou ciente de que são PROIBIDOS PARA TRANSPORTE PELA AZUL: Artigo Perigoso à segurança do transporte aéreo (conforme classificação da ONU); Documentos para quaisquer modalidades de licitações e objetos sujeitos ao monopólio da União sobre os serviços postais e de telegramas; Artigo não aceito pela Azul Linhas Brasileiras S.A; Carga valor (acima de R$ 5.000,00 por quilo) ou vulnerável, sem autorização prévia da Azul Linhas Brasileiras S.A";

/**
 * Melhor Envio prints the moment the page is opened here, not a date of the shipment, and the API
 * has no acceptance date: the app leaves it to be filled in by hand (Everton's decision).
 */
const LATAM_ACCEPTANCE =
  "Eu, em ____/____/________ ____:____:____ aceitei os termos de serviço definidos pela LATAM Cargo.";

// ---- Formats ----

const upper = (value: string) => value.toUpperCase();
const pad4 = (value: number) => String(value).padStart(4, "0");
const joined = (parts: string[], separator: string) => parts.filter(Boolean).join(separator);

function numberOf(value: string): number | null {
  const parsed = Number(value);
  return value === "" || !Number.isFinite(parsed) ? null : parsed;
}

const twoDecimals = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const decimal = (value: number | null, unit = "") => (value === null ? "" : twoDecimals.format(value) + unit);

function money(value: string): string {
  const amount = numberOf(value);
  return amount === null ? "" : `R$ ${decimal(amount)}`;
}

function formatDocument(value: string): string {
  const raw = value.replace(/[^0-9A-Za-z]/g, "");
  if (raw.length === 11) return raw.replace(/^(.{3})(.{3})(.{3})(.{2})$/, "$1.$2.$3-$4");
  if (raw.length === 14) return raw.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
  return value;
}

function formatPhone(value: string): string {
  const raw = value.replace(/\D/g, "");
  if (raw.length === 10) return raw.replace(/^(..)(....)(....)$/, "($1) $2-$3");
  if (raw.length === 11) return raw.replace(/^(..)(.....)(....)$/, "($1) $2-$3");
  return value;
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "01-dez-2026" in Brasília time, as printed on the Azul waybill. */
function azulDate(now: Date): string {
  const [year, month, day] = new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10).split("-");
  return `${day}-${MONTHS[Number(month) - 1]}-${year}`;
}

// ---- What is printed (no drawing), so it can be checked on its own ----

type Group = Volume & { times: number; cubic: number | null };

/** Volumes alike (size and weight) share one numbered copy, the way Melhor Envio counts them. */
export function groupVolumes(volumes: Volume[]): Group[] {
  const groups: Group[] = [];
  for (const volume of volumes) {
    const same = groups.find((group) =>
      (["height", "length", "weight", "width"] as const).every((field) => group[field] === volume[field]),
    );
    if (same) {
      same.times++;
      continue;
    }
    const [h, l, w] = [volume.height, volume.length, volume.width].map(numberOf);
    const cubic = h === null || l === null || w === null ? null : (h * l * w) / 6000;
    groups.push({ ...volume, times: 1, cubic });
  }
  return groups;
}

export type AzulCopy = {
  main: boolean;
  trk: string;
  barcode: string;
  pdf417: string;
  /** Right column of the copy: label and value. */
  facts: [string, string][];
};

/** Digits of the Azul tracking code ("AZL-XA00000000" → "00000000"). */
export const azulNumber = (tracking: string) => tracking.replace(/[^0-9.]+/g, "");

/** The master copy, then one sheet per physical volume (volumes alike repeat their group's copy). */
export function azulCopies(order: WaybillOrder, now: Date): AzulCopy[] {
  const number = azulNumber(order.tracking);
  const groups = groupVolumes(order.volumes);
  const head =
    `O:${order.from.state_abbr} ${order.from.city}\nD:${order.to.state_abbr} ${order.to.city}\n` +
    `T:${number}Q:${pad4(order.volumes.length)}\n`;
  const billed = decimal(numberOf(order.billed_weight), " KG");
  const hasInvoice = Boolean(order.invoice?.key);
  const date: [string, string] = ["Data", azulDate(now)];

  const master: AzulCopy = {
    main: true,
    trk: "MASTER",
    barcode: number,
    pdf417: `${head}M:1V:000000000000000\n`,
    facts: [
      date,
      ["Peso", billed],
      ["Total Volumes", pad4(groups.length)],
      ["Peso Taxado", billed],
      ["Nota Fiscal", hasInvoice ? "SIM" : "NÃO"],
      ["Quantidade de NF", hasInvoice ? "1" : "0"],
    ],
  };
  const copies = groups.flatMap((group, index): AzulCopy[] => {
    // Melhor Envio numbers the first volume 0002 (the master counts as 0001); kept on purpose.
    const suffix = pad4(index + 2);
    const sizes = [group.length, group.width, group.height].map((value) => decimal(numberOf(value)));
    const copy: AzulCopy = {
      main: false,
      trk: `${suffix}/${pad4(groups.length)}`,
      barcode: number + suffix,
      pdf417: `${head}M:0V:${number}${suffix}\n`,
      facts: [
        date,
        ["Peso Volume", decimal(numberOf(group.weight), " KG")],
        ["Peso Cubado", decimal(group.cubic, "KG")],
        ["Dimensão", sizes.every(Boolean) ? `DIMS ${sizes.join(" X ")} CM` : ""],
      ],
    };
    return Array.from({ length: group.times }, () => copy);
  });
  return [master, ...copies];
}

/** The LATAM barcode carries what comes after the dash of the tracking code. */
export function latamBarcode(tracking: string): string {
  const [first, second] = tracking.split("-");
  return second || first;
}

/** Document of the cargo printed on the LATAM waybill. */
export function latamDocument(order: WaybillOrder): { type: string; key: string } {
  const dce = order.dce?.access_key ?? "";
  return {
    type: order.invoice?.key ? "NF-e" : dce ? "DC-e" : "Declaração de Conteúdo",
    key: order.invoice?.key || dce.replaceAll(" ", "") || "N/D",
  };
}

/** Whether the order already has the code every barcode of its waybill is made of. */
export function hasWaybillCode(order: WaybillOrder): boolean {
  const code = order.service.company.id === AZUL ? azulNumber(order.tracking) : latamBarcode(order.tracking);
  return /^[\x21-\x7e]+$/.test(code);
}

// ---- Drawing. Units are CSS pixels, like the page it follows, with the origin at the top left. ----

const A4 = { width: 595.28, height: 841.89 };
const PT = 0.75;
const WIDTH = 760;
const MARGIN = 17;
const BLACK = rgb(0, 0, 0);

type Fonts = { regular: PDFFont; bold: PDFFont };
type TextStyle = { size?: number; bold?: boolean; align?: "left" | "center"; lineHeight?: number };
type Draw = (page: PDFPage, at: (x: number, y: number) => { x: number; y: number }, scale: number) => void;

/** Characters outside the standard PDF fonts (emoji, exotic letters) would make the whole file fail. */
function printable(font: PDFFont, value: string): string {
  const known = (char: string) => {
    try {
      font.encodeText(char);
      return true;
    } catch {
      return false;
    }
  };
  return Array.from(value.normalize("NFC").replace(/\s+/g, " "), (char) => {
    if (known(char)) return char;
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "");
    return known(plain) ? plain : "?";
  }).join("");
}

function wrap(font: PDFFont, value: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of printable(font, value).split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    // A single word wider than the cell (a long e-mail) is broken at the edge.
    for (const char of word) {
      if (line && font.widthOfTextAtSize(line + char, size) > width) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  return [...lines, line];
}

/** Collects one page's drawing and then fits it on A4. */
class Sheet {
  private draws: Draw[] = [];
  private bottom = 0;

  constructor(private readonly fonts: Fonts) {}

  lines(value: string, width: number, { size = 12, bold = false }: TextStyle = {}): string[] {
    return wrap(bold ? this.fonts.bold : this.fonts.regular, value, size, width);
  }

  /** Draws wrapped text and returns the y right below it. */
  text(value: string, x: number, y: number, width: number, style: TextStyle = {}): number {
    const { size = 12, bold = false, align = "left", lineHeight = size * 1.25 } = style;
    const font = bold ? this.fonts.bold : this.fonts.regular;
    const lines = this.lines(value, width, style);
    lines.forEach((line, index) => {
      if (!line) return;
      const left = align === "center" ? x + (width - font.widthOfTextAtSize(line, size)) / 2 : x;
      const baseline = y + index * lineHeight + lineHeight / 2 + size * 0.35;
      this.draws.push((page, at, scale) => {
        page.drawText(line, { ...at(left, baseline), size: size * scale, font, color: BLACK });
      });
    });
    const end = y + lines.length * lineHeight;
    this.bottom = Math.max(this.bottom, end);
    return end;
  }

  line(x1: number, y1: number, x2: number, y2: number, dashed = false) {
    this.draws.push((page, at, scale) => {
      const dash = dashed ? { dashArray: [4 * scale, 3 * scale] } : {};
      page.drawLine({ start: at(x1, y1), end: at(x2, y2), thickness: scale, color: BLACK, ...dash });
    });
    this.bottom = Math.max(this.bottom, y1, y2);
  }

  rect(x: number, y: number, width: number, height: number) {
    this.line(x, y, x + width, y);
    this.line(x, y + height, x + width, y + height);
    this.line(x, y, x, y + height);
    this.line(x + width, y, x + width, y + height);
  }

  image(image: PDFImage, x: number, y: number, width: number, height: number) {
    this.draws.push((page, at, scale) => {
      page.drawImage(image, { ...at(x, y + height), width: width * scale, height: height * scale });
    });
    this.bottom = Math.max(this.bottom, y + height);
  }

  /** The logo, or the name in its place, centred in the box. */
  brand(image: PDFImage | null, name: string, x: number, y: number, width: number, height: number, size = 22) {
    if (image) {
      const ratio = Math.min(width / image.width, height / image.height);
      const [w, h] = [image.width * ratio, image.height * ratio];
      this.image(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
      return;
    }
    const rows = this.lines(name, width, { size, bold: true }).length;
    this.text(name, x, y + (height - rows * size * 1.25) / 2, width, { size, bold: true, align: "center" });
  }

  drawOn(pdf: PDFDocument) {
    const page = pdf.addPage([A4.width, A4.height]);
    const scale = PT * Math.min(1, (A4.height / PT - 2 * MARGIN) / this.bottom);
    const left = (A4.width - WIDTH * scale) / 2;
    const top = A4.height - MARGIN * PT;
    for (const draw of this.draws) draw(page, (x, y) => ({ x: left + x * scale, y: top - y * scale }), scale);
  }
}

async function barcode(pdf: PDFDocument, options: { bcid: "pdf417" | "code128"; text: string; scale: number; height: number }) {
  return pdf.embedPng(await bwipjs.toBuffer({ ...options, includetext: false }));
}

/** Code 128 is rendered with 3 pixels per bar; this is its width with bars of 1.4 px, like the original. */
const barWidth = (image: PDFImage, max: number) => Math.min(max, (image.width / 3) * 1.4);

const partyLines = (party: Party) => [
  party.name,
  joined([party.address, party.location_number], ", "),
  party.complement,
  party.district,
  joined([party.city, party.state_abbr], " - "),
  party.postal_code.replace(/[^0-9A-Za-z]/g, ""),
];

async function azulSheet(pdf: PDFDocument, fonts: Fonts, order: WaybillOrder, logo: PDFImage | null, copy: AzulCopy) {
  const sheet = new Sheet(fonts);
  const half = WIDTH / 2;
  const title: TextStyle = { size: 16, bold: true };
  const address = (heading: string, party: Party, x: number, y: number) =>
    [heading, ...partyLines(party)].reduce(
      (next, row) => sheet.text(upper(row), x + 8, next, half - 16, { lineHeight: 16 }),
      y + 8,
    ) + 8;

  // Upper half: the copy that goes inside the package.
  let y = address("Remetente", order.from, 0, 0);
  sheet.brand(logo, "AZUL CARGO", half + 40, 12, half - 80, y - 24);
  sheet.line(half, 0, half, y);
  sheet.line(0, y, WIDTH, y);
  y = sheet.text("Após imprimir:", 8, y + 8, WIDTH - 16);
  y = sheet.text(AZUL_COPY_NOTICE, 8, y, WIDTH - 16) + 8;
  sheet.line(0, y, WIDTH, y);
  y = sheet.text("Declaro que:", 8, y + 8, WIDTH - 16);
  y = sheet.text(AZUL_DECLARATION, 8, y, WIDTH - 16) + 8;
  sheet.line(0, y, WIDTH, y);
  sheet.text("Expedidor", 8, y + 8, half - 16);
  sheet.text("Recebedor", half + 8, y + 8, half - 16);
  sheet.line(half, y, half, y + 79);
  y += 79;
  y = sheet.text("(Dobre aqui)", 0, y + 4, WIDTH, { size: 10, align: "center" });
  sheet.line(0, y + 2, WIDTH, y + 2, true);
  const top = sheet.text("(Dobre aqui)", 0, y + 4, WIDTH, { size: 10, align: "center" }) + 4;

  // Lower half, left: service, 2D barcode and billing.
  sheet.brand(null, upper(order.service.name), half / 2 - 120, top + 12, 240, 70, 26);
  const square = await barcode(pdf, { bcid: "pdf417", text: copy.pdf417, scale: 2, height: 200 });
  sheet.image(square, 12, top + 98, half - 24, 200);
  sheet.line(0, top + 310, half, top + 310);

  const column = half / 2 - 8;
  let left = top + 318;
  const row = (label: string, value: string, gap: number, style: TextStyle = {}) => {
    left += gap;
    const below = sheet.text(label, 8, left, column, style);
    left = Math.max(below, sheet.text(value, half / 2, left + (style.size ? 2.5 : 0), column));
  };
  row("REF", "00000 - GERAL", 0, title);
  row("DESC", order.to.note, 0, title);
  row("Tomador", "Outro Tomador", 16, title);
  left = sheet.text(`CNPJ/CPF: ${PAYER.document}`, 8, left, half - 16);
  left = sheet.text(PAYER.name, 8, left, half - 16);
  row("Forma de Pagamento", "C. COR.", 16, title);
  row("VALOR DA MERCADORIA", money(order.insurance_value), 8);
  row("SEGURO PRÓPRIO", "NÃO", 8);

  // Lower half, right: recipient and the facts of this copy.
  let right = address("Destinatário", order.to, half, top);
  sheet.line(half, right, WIDTH, right);
  right += 8;
  const [labels, values] = [half + 8, half + half / 2 + 4];
  const factWidth = half / 2 - 12;
  for (const [label, value] of copy.facts) {
    const below = sheet.text(label, labels, right, factWidth, title);
    right = Math.max(below, sheet.text(value, values, right, factWidth, title)) + 8;
  }
  if (copy.main) {
    const sign = sheet.text("CUSTOMER SIGN:", labels, right + 28, factWidth) + 16;
    const version = sheet.text("Versão do Doc: 01.00", labels, sign, factWidth, { size: 11.2 });
    sheet.line(values, right + 48, values + factWidth, right + 48);
    right = Math.max(version, sheet.text(upper(order.to.name), values, right + 53, factWidth, { align: "center" }));
  }
  y = Math.max(left, right) + 8;
  sheet.line(half, top, half, y);
  sheet.line(half, y, WIDTH, y);

  // Tracking strip.
  let below = sheet.text("TRK NUMBER #", 8, y + 10, column);
  below = sheet.text(copy.trk, 8, below, column, title);
  sheet.text("BR-BR", 8, below, column);
  sheet.text(azulNumber(order.tracking), half / 2, y + 8, column, title);
  sheet.brand(null, upper(order.service.name), half / 2, y + 30, column, 42, 14);
  const bars = await barcode(pdf, { bcid: "code128", text: copy.barcode, scale: 3, height: 12 });
  const width = barWidth(bars, half / 2 - 20);
  sheet.image(bars, 8, y + 80, width, 42);
  sheet.text(copy.barcode, 8, y + 123, width, { size: 8, align: "center" });
  const indent = half / 2 + (copy.main ? 0 : 24);
  below = sheet.text("ENTREGA DOMICILIO", indent, y + 88, half - indent);
  sheet.text("NOR-NORMAL", indent, below, half - indent);
  const end = y + 142;
  sheet.line(half, y, half, end);
  sheet.rect(0, 0, WIDTH, end);
  return sheet;
}

async function addAzul(pdf: PDFDocument, fonts: Fonts, order: WaybillOrder, logo: PDFImage | null, now: Date) {
  // Volumes alike share the same copy object, so it is laid out only once.
  const sheets = new Map<AzulCopy, Sheet>();
  for (const copy of azulCopies(order, now)) {
    const sheet = sheets.get(copy) ?? (await azulSheet(pdf, fonts, order, logo, copy));
    sheets.set(copy, sheet);
    sheet.drawOn(pdf);
  }
}

type Cell = { w: number; text: string; label?: string; extra?: number };

/** Bordered rows of cells; every cell is as tall as the tallest of its row. Returns the y below it. */
function drawGrid(sheet: Sheet, x: number, top: number, rows: Cell[][]): number {
  const heightOf = (cell: Cell) => {
    const inner = cell.w - 8;
    const content = cell.label
      ? 14.5 + sheet.lines(cell.text, inner, { size: 14 }).length * 17.5
      : sheet.lines(cell.text, inner).length * 15;
    return 8 + content + (cell.extra ?? 0);
  };
  let y = top;
  let right = x;
  rows.forEach((cells, index) => {
    const height = Math.max(...cells.map(heightOf));
    let left = x;
    cells.forEach((cell, position) => {
      if (position > 0) sheet.line(left, y, left, y + height);
      if (cell.label) {
        sheet.text(cell.label, left + 4, y + 4, cell.w - 8, { size: 10 });
        sheet.text(cell.text, left + 4, y + 18.5, cell.w - 8, { size: 14 });
      } else {
        sheet.text(cell.text, left + 4, y + 4, cell.w - 8);
      }
      left += cell.w;
    });
    right = left;
    y += height;
    if (index < rows.length - 1) sheet.line(x, y, right, y);
  });
  sheet.rect(x, top, right - x, y - top);
  return y;
}

const latamParty = (party: Party): typeof PAYER => ({
  name: upper(party.name),
  document: formatDocument(party.company_document || party.document) || "N/I",
  email: upper(party.email),
  phone: formatPhone(party.phone) || "N/I",
  ie: party.state_register || "ISENTO",
  address: upper(joined([party.address, party.location_number], ", ")),
  complement: upper(party.complement),
  cep: formatCep(party.postal_code),
  district: upper(party.district),
  city: joined([upper(party.city), party.state_abbr], " - "),
});

async function addLatam(pdf: PDFDocument, fonts: Fonts, order: WaybillOrder, logo: PDFImage | null) {
  const sheet = new Sheet(fonts);

  // Header.
  const logoWidth = 266;
  const rest = WIDTH - logoWidth;
  sheet.text("MINUTA DE DESPACHO", logoWidth, 4, rest, { size: 16, align: "center" });
  sheet.text(order.tracking, logoWidth, 25, rest, { size: 9, align: "center" });
  const bars = await barcode(pdf, { bcid: "code128", text: latamBarcode(order.tracking), scale: 3, height: 12 });
  const width = barWidth(bars, rest - 32);
  sheet.image(bars, logoWidth + (rest - width) / 2, 39, width, 30);
  sheet.rect(logoWidth, 0, rest, 74);
  let y = drawGrid(sheet, logoWidth, 74, [
    [
      { w: rest / 2, label: "Tipo de Emissão", text: "Normal" },
      { w: rest / 2, label: "Tipo de Serviço", text: upper(order.service.name) },
    ],
  ]);
  const collects = order.collect === true || order.collect === 1 || order.collect === "1";
  y = drawGrid(sheet, logoWidth, y, [
    [
      { w: rest / 3, label: "Coleta Domicílio", text: collects ? "[ ] NÃO [X] SIM" : "[X] NÃO [ ] SIM" },
      { w: rest / 3, label: "Entrega Domicílio", text: "[ ] NÃO [X] SIM" },
      { w: rest / 3, label: "Pagamento Destino", text: "[X] NÃO [ ] SIM" },
    ],
  ]);
  sheet.rect(0, 0, logoWidth, y);
  sheet.brand(logo, "LATAM CARGO", 24, 24, logoWidth - 48, y - 48);
  const hub = (place?: { city: string; airport: string } | null) => upper(joined([place?.airport ?? "", place?.city ?? ""], " - "));
  y = drawGrid(sheet, 0, y, [
    [
      { w: WIDTH / 2, label: "Origem", text: hub(order.additional_info?.from) },
      { w: WIDTH / 2, label: "Destino", text: hub(order.additional_info?.to) },
    ],
  ]);

  const section = (heading: string, rows: Cell[][]) => {
    y = drawGrid(sheet, 0, sheet.text(heading, 0, y + 16, WIDTH) + 4, rows);
  };
  // Columns of the people blocks: the first takes what the other three leave.
  const [a, b, c, d] = [WIDTH - 385, 130, 80, 175];
  const person = (heading: string, who: ReturnType<typeof latamParty>) =>
    section(heading, [
      [{ w: a + b, text: `Nome / Razão Social: ${who.name}` }, { w: c + d, text: `CNPJ/CPF: ${who.document}` }],
      [{ w: a, text: `E-mail: ${who.email}` }, { w: b + c, text: `Telefone: ${who.phone}` }, { w: d, text: `IE: ${who.ie}` }],
      [{ w: WIDTH, text: `Endereço: ${who.address}` }],
      [{ w: a + b, text: `Complemento: ${who.complement}` }, { w: c + d, text: `CEP: ${who.cep}` }],
      [{ w: a, text: `Bairro: ${who.district}` }, { w: b + c + d, text: `Cidade - UF: ${who.city}` }],
    ]);
  person("Remetente", latamParty(order.from));
  person("Destinatário", latamParty(order.to));
  person("Tomador", PAYER);

  const value = `Valor: ${money(order.insurance_value)}`;
  section("Informações da Carga", [
    [
      { w: WIDTH / 3, text: "Tipo de Carga: CARGA GERAL" },
      { w: WIDTH / 3, text: value },
      { w: WIDTH / 3, text: "Tipo de Seguro: Seguro TAM" },
    ],
    [{ w: WIDTH / 2, text: "Seguradora: LATAM" }, { w: WIDTH / 2, text: "Num.: " }],
  ]);
  const [v1, v2, v3, v4] = [3, 1, 1, 2].map((part) => (WIDTH * part) / 7);
  section("Volumes", [
    [
      { w: v1, text: "Tipo de Embalagem" },
      { w: v2, text: "Quantidade" },
      { w: v3, text: "Peso" },
      { w: v4, text: "Comp. x Larg. x Alt. (cm)" },
    ],
    ...groupVolumes(order.volumes).map((group) => [
      { w: v1, text: "Diversos" },
      { w: v2, text: String(group.times) },
      { w: v3, text: group.weight },
      { w: v4, text: `${group.length} x ${group.width} x ${group.height}` },
    ]),
  ]);
  const cargo = latamDocument(order);
  y = drawGrid(sheet, 0, y + 8, [
    [{ w: WIDTH, text: `Tipo de Documento: ${cargo.type}` }],
    [{ w: WIDTH / 2, text: `Chave: ${cargo.key}` }, { w: WIDTH / 2, text: value }],
  ]);
  y = drawGrid(sheet, 0, y + 8, [[{ w: WIDTH, text: "OBSERVAÇÃO", extra: 20 }]]);
  drawGrid(sheet, 0, y + 8, [[{ w: WIDTH, text: LATAM_ACCEPTANCE }]]);
  sheet.drawOn(pdf);
}

/** The label pages on A4, never enlarged; a bigger page is shrunk to fit. */
async function addLabel(pdf: PDFDocument, label: ArrayBuffer) {
  const source = await PDFDocument.load(label);
  for (const page of source.getPages()) {
    const box = page.getCropBox();
    const turn = ((page.getRotation().angle % 360) + 360) % 360;
    const [width, height] = turn % 180 === 90 ? [box.height, box.width] : [box.width, box.height];
    const scale = Math.min(1, A4.width / width, A4.height / height);
    const target = pdf.addPage([A4.width, A4.height]);
    // A page without content has nothing to embed.
    if (!page.node.Contents()) continue;
    const embedded = await pdf.embedPage(page, {
      left: box.x,
      bottom: box.y,
      right: box.x + box.width,
      top: box.y + box.height,
    });
    // /Rotate turns clockwise and does not come with the embedded content.
    const [dx, dy] = turn === 90 ? [0, height] : turn === 180 ? [width, height] : turn === 270 ? [width, 0] : [0, 0];
    target.drawPage(embedded, {
      x: (A4.width - width * scale) / 2 + dx * scale,
      y: A4.height - height * scale + dy * scale,
      xScale: scale,
      yScale: scale,
      rotate: degrees(-turn),
    });
  }
}

async function embedLogo(pdf: PDFDocument, logo: Uint8Array | null): Promise<PDFImage | null> {
  try {
    if (logo?.[0] === 0x89) return await pdf.embedPng(logo);
    if (logo?.[0] === 0xff) return await pdf.embedJpg(logo);
  } catch {
    // A broken image is not worth failing the waybill: the name is written instead.
  }
  return null;
}

export type WaybillInput = {
  order: WaybillOrder;
  /** The label PDF downloaded from Melhor Envio. */
  label: ArrayBuffer;
  /** Carrier logo the order points to (PNG or JPEG); without one its name is written. */
  logo?: Uint8Array | null;
  now?: Date;
};

/** One A4 PDF: the label first, then the waybill. */
export async function labelWithWaybill({ order, label, logo = null, now = new Date() }: WaybillInput): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Etiqueta + minuta");
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  await addLabel(pdf, label);
  const image = await embedLogo(pdf, logo);
  if (order.service.company.id === AZUL) await addAzul(pdf, fonts, order, image, now);
  else await addLatam(pdf, fonts, order, image);
  return new Uint8Array(await pdf.save());
}
