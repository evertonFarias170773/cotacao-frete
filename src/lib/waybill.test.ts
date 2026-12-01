import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, test } from "vitest";
import { threeAlike, threeDifferent, waybillOrder } from "@/test/waybillOrder";
import { azulCopies, groupVolumes, hasWaybillCode, labelWithWaybill, latamBarcode, latamDocument, waybillOrderSchema } from "./waybill";

// 01h30 UTC is still the previous day in Brasília.
const NOW = new Date("2026-12-02T01:30:00Z");
const parse = (order: object) => waybillOrderSchema.parse(order);

async function labelPdf(width: number, height: number, rotation = 0): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([width, height]);
  page.drawText("ETIQUETA", { x: 20, y: 20, font: await pdf.embedFont(StandardFonts.Helvetica) });
  page.setRotation(degrees(rotation));
  return new Uint8Array(await pdf.save()).buffer;
}

async function pages(order: object, label: ArrayBuffer) {
  const bytes = await labelWithWaybill({ order: parse(order), label, now: NOW });
  return (await PDFDocument.load(bytes)).getPages().map((page) => `${Math.round(page.getWidth())}x${Math.round(page.getHeight())}`);
}

describe("azulCopies", () => {
  test("one volume: the master and copy 0002/0001, as Melhor Envio numbers them", () => {
    const [master, volume, ...rest] = azulCopies(parse(waybillOrder("azul")), NOW);
    expect(rest).toEqual([]);
    expect(master).toEqual({
      main: true,
      trk: "MASTER",
      barcode: "00001234",
      pdf417: "O:RS Porto Alegre\nD:SP São Paulo\nT:00001234Q:0001\nM:1V:000000000000000\n",
      facts: [
        ["Data", "01-dez-2026"],
        ["Peso", "5,00 KG"],
        ["Total Volumes", "0001"],
        ["Peso Taxado", "5,00 KG"],
        ["Nota Fiscal", "SIM"],
        ["Quantidade de NF", "1"],
      ],
    });
    expect(volume).toEqual({
      main: false,
      trk: "0002/0001",
      barcode: "000012340002",
      pdf417: "O:RS Porto Alegre\nD:SP São Paulo\nT:00001234Q:0001\nM:0V:000012340002\n",
      facts: [
        ["Data", "01-dez-2026"],
        ["Peso Volume", "5,00 KG"],
        ["Peso Cubado", "4,00KG"],
        ["Dimensão", "DIMS 40,00 X 30,00 X 20,00 CM"],
      ],
    });
  });

  test("three different volumes: the master and one numbered copy each", () => {
    const copies = azulCopies(parse(waybillOrder("azul", threeDifferent)), NOW);
    expect(copies.map((copy) => copy.trk)).toEqual(["MASTER", "0002/0003", "0003/0003", "0004/0003"]);
    expect(copies.map((copy) => copy.barcode)).toEqual(["00001234", "000012340002", "000012340003", "000012340004"]);
    expect(copies.every((copy) => copy.pdf417.includes("Q:0003"))).toBe(true);
  });

  test("three volumes alike: Melhor Envio's numbering, one sheet for each volume", () => {
    const copies = azulCopies(parse(waybillOrder("azul", threeAlike)), NOW);
    expect(copies.map((copy) => copy.trk)).toEqual(["MASTER", "0002/0001", "0002/0001", "0002/0001"]);
    expect(copies[0].facts).toContainEqual(["Total Volumes", "0001"]);
  });

  test("what the order does not have stays blank", () => {
    const volumes = [{ height: null, width: "30", length: "40", weight: null }];
    const [master, volume] = azulCopies(parse({ ...waybillOrder("azul", volumes), billed_weight: null, invoice: null }), NOW);
    expect(Object.fromEntries(master.facts)).toMatchObject({ Peso: "", "Peso Taxado": "", "Nota Fiscal": "NÃO", "Quantidade de NF": "0" });
    expect(Object.fromEntries(volume.facts)).toMatchObject({ "Peso Volume": "", "Peso Cubado": "", Dimensão: "" });
  });
});

describe("LATAM", () => {
  test("the barcode carries what comes after the dash", () => {
    expect(latamBarcode("LTM-95700001234")).toBe("95700001234");
    expect(latamBarcode("95700001234")).toBe("95700001234");
  });

  test("names the document of the cargo", () => {
    const order = parse(waybillOrder("latam"));
    expect(latamDocument(order)).toEqual({ type: "NF-e", key: "43000000000000000000550000000000000000000000" });
    expect(latamDocument({ ...order, invoice: null, dce: { access_key: "1234 5678" } })).toEqual({ type: "DC-e", key: "12345678" });
    expect(latamDocument({ ...order, invoice: null })).toEqual({ type: "Declaração de Conteúdo", key: "N/D" });
  });

  test("equal volumes share a row with their quantity", () => {
    expect(groupVolumes(parse(waybillOrder("latam", threeAlike)).volumes).map((group) => group.times)).toEqual([3]);
  });
});

test("an order without the carrier's code has no waybill yet", () => {
  expect(hasWaybillCode(parse(waybillOrder("azul")))).toBe(true);
  expect(hasWaybillCode(parse({ ...waybillOrder("azul"), tracking: null }))).toBe(false);
  expect(hasWaybillCode(parse({ ...waybillOrder("latam"), tracking: "" }))).toBe(false);
});

describe("labelWithWaybill", () => {
  const A4 = "595x842";

  test.each([
    ["azul", undefined, 3],
    ["azul", threeDifferent, 5],
    ["azul", threeAlike, 5],
    ["latam", undefined, 2],
    ["latam", threeDifferent, 2],
    ["latam", threeAlike, 2],
  ] as const)("%s: label and waybill in one A4 PDF (%#)", async (carrier, volumes, count) => {
    const order = waybillOrder(carrier, volumes && [...volumes]);
    expect(await pages(order, await labelPdf(283, 425))).toEqual(Array(count).fill(A4));
  });

  test.each([
    [595.28, 841.89, 0],
    [425, 283, 90],
    [1000, 1400, 0],
  ])("a label page of %d x %d turned %d also becomes A4", async (width, height, turn) => {
    expect(await pages(waybillOrder("latam"), await labelPdf(width, height, turn))).toEqual([A4, A4]);
  });

  test("characters outside the PDF fonts and missing parts do not break it", async () => {
    const base = waybillOrder("latam");
    const to = { ...base.to, name: "Zoë Łukasz \u{1F600}", email: "e".repeat(120) };
    expect(await pages({ ...base, to, from: null, additional_info: [] }, await labelPdf(283, 425))).toEqual([A4, A4]);
  });

  test("a broken logo falls back to the name", async () => {
    const logo = new Uint8Array([0x89, 1, 2, 3]);
    const bytes = await labelWithWaybill({ order: parse(waybillOrder("azul")), label: await labelPdf(283, 425), logo, now: NOW });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
  });
});
