import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fixture, fakeMelhorEnvio, jsonResponse } from "@/test/meFetch";
import { TEST_SENDERS_JSON } from "@/test/senders";
import { contractRequestSchema, type ContractRequest } from "./recipient";
import { documentGate } from "./saleDocuments";
import { APP_TAG, addToCart, saleLabelRecord } from "./shipments";
import {
  activeLabels,
  currentShipment,
  hasManyShipments,
  labelRecord,
  otherShipmentKey,
  shipmentFromTags,
  shipmentName,
  shipmentTag,
} from "./sistema";
import { SHIPMENT_NOT_FOUND, checkShipmentContract, fetchSale, invoiceKeySales, recordLabel, saleLabelIds } from "./sistemaClient";
import { MOCK_SCS_KEY } from "./sistemaMock";

/**
 * Block 161 (D-323 of the site): a sale with two origins has one envio per origin, each with its note,
 * label and tracking. Fictitious sales of the mock only (1007 and 1008).
 */

const POA_KEY = "43260946867029000176550010000123451123456780";
const SCS = "santa-cruz-do-sul";
const POA = "porto-alegre";

beforeEach(() => {
  vi.stubEnv("SISTEMA_API_URL", "mock");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("MELHOR_ENVIO_TOKEN", "token");
  vi.stubEnv("MELHOR_ENVIO_ENV", "sandbox");
  vi.stubEnv("SENDERS_JSON", TEST_SENDERS_JSON);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** What the contract screen sends for one envio (origin and key of that envio by default). */
function contract(overrides: Partial<ContractRequest> & { key?: string } = {}): ContractRequest {
  const { key = MOCK_SCS_KEY, ...rest } = overrides;
  return contractRequestSchema.parse({
    quote: {
      originId: "scs",
      destinationCep: "01018020",
      volumes: [{ height: 22, width: 22, length: 32, weight: 2, insurance: 175, quantity: 2 }],
      options: { receipt: false, own_hand: false },
    },
    serviceId: 3,
    recipient: {
      name: "Cliente Ficticio Comercio LTDA",
      document: "11222333000181",
      phone: "1133334444",
      email: "compras@example.com",
      address: "Rua Anita Garibaldi",
      number: "25",
      complement: "",
      district: "Se",
      city: "Sao Paulo",
      stateAbbr: "SP",
    },
    content: { kind: "invoice", key },
    saleNumber: 1007,
    shipment: SCS,
    ...rest,
  });
}

describe("the envios of a sale with two origins", () => {
  test("the sale lists both envios with origin, items, weight, quoted service, note and labels", async () => {
    const sale = await fetchSale(1007);
    expect(hasManyShipments(sale)).toBe(true);
    expect(sale.shipment).toBeNull();
    expect(sale.shipments.map((item) => [shipmentName(item), item.origin, item.originCep])).toEqual([
      ["Envio 1 de 2 · Ingressos — Santa Cruz do Sul", "scs", "96810400"],
      ["Envio 2 de 2 · Pulseiras — Porto Alegre", "poa", "90660130"],
    ]);
    const [scs] = sale.shipments;
    expect(scs).toMatchObject({
      items: [{ name: "Ingresso ficticio", options: "Branco", quantity: 2000, unit: "un" }],
      netWeight: 3.6,
      boxes: 2,
      grossWeight: 4,
      quoted: { carrier: "Jadlog", service: ".Package", price: 32.9, days: 5 },
      invoice: { kind: "venda", number: "12346", key: MOCK_SCS_KEY },
      labels: [],
    });
    // The list replaces the old "N remessas" warning.
    expect(sale.warnings.join(" ")).not.toMatch(/remessas com frete/);
  });

  test("one envio: its own origin, note, boxes and freight", async () => {
    const sale = await fetchSale(1007, SCS);
    expect(sale.shipment).toBe(SCS);
    expect(currentShipment(sale)?.id).toBe(SCS);
    expect(sale.origin).toBe("scs");
    expect(sale.invoiceKey).toBe(MOCK_SCS_KEY);
    expect(sale.invoiceNumber).toBe("12346");
    expect(sale.boxes.reduce((total, box) => total + box.quantity, 0)).toBe(2);
    expect(sale.chosen).toMatchObject({ carrier: "Jadlog", service: ".Package", price: 32.9 });

    const poa = await fetchSale(1007, POA);
    expect(poa.origin).toBe("poa");
    expect(poa.invoiceKey).toBe(POA_KEY);
    expect(poa.chosen).toMatchObject({ carrier: "Correios", service: "PAC" });
  });

  test("an envio without its authorized note is shown as such and cannot be loaded", async () => {
    const sale = await fetchSale(1008);
    expect(sale.shipments.find((item) => item.id === SCS)?.invoice).toBeNull();
    await expect(fetchSale(1008, SCS)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/NF-e autorizada/) });
    await expect(fetchSale(1007, "rio-grande")).rejects.toMatchObject({ status: 404, message: SHIPMENT_NOT_FOUND });
  });

  test("a sale of one origin is as before", async () => {
    const sale = await fetchSale(1001);
    expect(hasManyShipments(sale)).toBe(false);
    expect(currentShipment(sale)).toBeNull();
    expect(otherShipmentKey(sale, POA_KEY)).toBeNull();
  });
});

describe("the note of one envio never goes on the label of the other", () => {
  test("the screen names both envios", async () => {
    const sale = await fetchSale(1007, SCS);
    expect(otherShipmentKey(sale, POA_KEY)).toBe(
      "Esta nota é do Envio 2 de 2 · Pulseiras — Porto Alegre: não pode ir na etiqueta do Envio 1 de 2 · Ingressos — Santa Cruz do Sul. Use a nota deste envio.",
    );
    expect(otherShipmentKey(sale, MOCK_SCS_KEY)).toBeNull();
  });

  test("the server checks again with the system before anything is created", async () => {
    await expect(checkShipmentContract(contract())).resolves.toBeUndefined();
    await expect(checkShipmentContract(contract({ key: POA_KEY }))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não pode ir na etiqueta/) });
    await expect(checkShipmentContract(contract({ quote: { ...contract().quote, originId: "poa" } }))).rejects.toMatchObject({
      status: 422,
      message: "O Envio 1 de 2 · Ingressos — Santa Cruz do Sul sai de Santa Cruz do Sul: cote com a origem Santa Cruz do Sul.",
    });
    await expect(checkShipmentContract(contract({ content: { kind: "declaration", description: "Ingressos" } }))).rejects.toMatchObject({
      status: 422,
      message: expect.stringMatching(/não a declaração/),
    });
    await expect(checkShipmentContract(contract({ key: "43261246867029000176550010000007771000007774" }))).rejects.toMatchObject({
      status: 409,
      message: "Esta chave não é da nota do Envio 1 de 2 · Ingressos — Santa Cruz do Sul. Use a nota deste envio.",
    });
  });

  test("an envio without its note is refused; a contract without an envio is not checked", async () => {
    await expect(checkShipmentContract(contract({ saleNumber: 1008 }))).rejects.toMatchObject({ status: 409 });
    vi.stubEnv("SISTEMA_API_URL", "https://site.example.com/api/sistema/frete");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await checkShipmentContract({ ...contract(), shipment: undefined });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("the envio id is validated", () => {
    expect(contractRequestSchema.safeParse({ ...contract(), shipment: "Porto Alegre" }).success).toBe(false);
  });
});

describe("the label is recorded on its envio (F2)", () => {
  test("the order is tagged with the sale and the envio", async () => {
    const { calls } = fakeMelhorEnvio([{ method: "POST", path: /\/cart$/, reply: () => jsonResponse(201, fixture("cart-pac")) }]);
    await addToCart(contract());
    const tags = (calls[0].body as { options: { tags: { tag: string }[] } }).options.tags.map((tag) => tag.tag);
    expect(tags).toEqual([APP_TAG, "Venda 1007", "Envio santa-cruz-do-sul"]);
    expect(shipmentFromTags(tags)).toBe(SCS);
    expect(shipmentTag(POA)).toBe("Envio porto-alegre");
  });

  test("the record of a tagged order says its envio; a sale of one origin sends none", async () => {
    const ID = "a2db3844-f23e-4367-b6cf-02fb76413df5";
    const order = (tags: string[]) =>
      fakeMelhorEnvio([
        {
          method: "GET",
          path: /\/orders\//,
          reply: () =>
            jsonResponse(200, {
              ...fixture<Record<string, unknown>>("order-generated"),
              id: ID,
              status: "generated",
              tracking: "AZL-XA00000001",
              tags: tags.map((tag) => ({ tag })),
            }),
        },
      ]);
    order([APP_TAG, "Venda 1007", "Envio porto-alegre"]);
    expect((await saleLabelRecord(ID)).record.remessa).toBe(POA);
    order([APP_TAG, "Venda 1001"]);
    expect((await saleLabelRecord(ID)).record).not.toHaveProperty("remessa");
  });

  test("an order made outside the app gets the envio of its note", async () => {
    const ID = "a2db3844-f23e-4367-b6cf-02fb76413df5";
    fakeMelhorEnvio([
      {
        method: "GET",
        path: /\/orders\//,
        reply: () => jsonResponse(200, { ...fixture<Record<string, unknown>>("order-generated"), id: ID, status: "generated", tags: [], invoice: { key: MOCK_SCS_KEY } }),
      },
    ]);
    const linked = { sale: 1007, invoices: [{ key: POA_KEY, shipment: POA }, { key: MOCK_SCS_KEY, shipment: SCS }] };
    expect((await saleLabelRecord(ID, false, linked)).record.remessa).toBe(SCS);
  });

  test("F3 says the envio of a note; each envio shows only its own labels", async () => {
    expect((await invoiceKeySales([MOCK_SCS_KEY, POA_KEY])).get(MOCK_SCS_KEY)).toEqual({ sale: 1007, shipment: SCS });
    await recordLabel(
      1007,
      labelRecord({ id: "envio-poa-1", carrier: "Correios", service: "PAC", price: 68.83, tracking: "AB123456789BR", situation: "gerada", shipment: POA }),
    );
    expect(activeLabels(await fetchSale(1007, POA)).map((label) => label.id)).toEqual(["envio-poa-1"]);
    expect(activeLabels(await fetchSale(1007, SCS))).toEqual([]);
    const all = await fetchSale(1007);
    expect(all.shipments.map((item) => item.labels.length)).toEqual([0, 1]);
    await expect(
      recordLabel(1007, { ...labelRecord({ id: "x", carrier: "", service: "", price: null, tracking: null, situation: "gerada" }), remessa: "rio-grande" }),
    ).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/campo remessa/) });
  });
});

describe("documents page (D-256) by envio", () => {
  const KEY = "k".repeat(40);
  const request = (query = "") => new Request(`https://app.example.com/api/vendas/1007/etiqueta.pdf${query}`, { headers: { "x-api-key": KEY } });

  test("?remessa= picks the envio; an invalid id is refused", () => {
    vi.stubEnv("SISTEMA_FRETE_KEY", KEY);
    expect(documentGate(request("?remessa=porto-alegre"), "1007")).toEqual({ sale: 1007, shipment: POA });
    expect(documentGate(request(), "1007")).toEqual({ sale: 1007, shipment: null });
    const refused = documentGate(request("?remessa=Porto%20Alegre"), "1007");
    expect("response" in refused && refused.response.status).toBe(400);
  });
});

describe("label PDF by envio (site block 163: the Vibe page asks only Porto Alegre)", () => {
  test("a sale with two origins: only the labels of the envio asked; none yet = waiting", async () => {
    await recordLabel(1007, labelRecord({ id: "pdf-poa-1", carrier: "Correios", service: "PAC", price: 68.83, tracking: null, situation: "gerada", shipment: POA }));
    expect((await saleLabelIds(1007, POA)).kind).toBe("labels");
    const poa = await saleLabelIds(1007, POA);
    expect(poa.kind === "labels" && poa.ids).toContain("pdf-poa-1");
    expect(await saleLabelIds(1007, SCS)).toEqual({ kind: "labels", ids: [] });
  });

  test("a sale of one origin: its labels only when its single envio is the one asked", async () => {
    vi.stubEnv("SISTEMA_API_URL", "https://site.example.com/api/sistema/frete");
    vi.stubEnv("SISTEMA_FRETE_KEY", "k".repeat(40));
    const answer = (id: string) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) =>
          url.includes("?remessa=")
            ? jsonResponse(404, { erro: { codigo: "REMESSA_NAO_ENCONTRADA", campo: "remessa" } })
            : jsonResponse(200, { numero: 8050, envios: [{ melhorEnvioId: "uma-origem", situacao: "gerada" }], remessas: [{ id }] }),
        ),
      );
    answer(POA);
    expect(await saleLabelIds(8050, POA)).toEqual({ kind: "labels", ids: ["uma-origem"] });
    answer(SCS);
    expect(await saleLabelIds(8050, POA)).toEqual({ kind: "labels", ids: [] });
  });
});
