import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { QuoteError } from "./errors";
import {
  SALE_NOT_WEIGHED,
  SALE_NO_POSTAL_CODE,
  SALE_TOO_MANY_BOXES,
  activeLabels,
  expectedSignature,
  isChosenOption,
  labelRecord,
  priceDiffers,
  saleNumberFromTags,
  saleResponseSchema,
  saleTag,
  situationFor,
  spreadInvoiceValue,
  toSistemaSale,
  type SaleFreight,
} from "./sistema";
import type { QuoteOption } from "./types";
import raw from "./__fixtures__/sistema-venda.json";

const XML = readFileSync(new URL("./__fixtures__/nfe-ficticia.xml", import.meta.url), "utf8");

type Body = Omit<typeof raw, "nota"> & { nota: Omit<(typeof raw)["nota"], "xml"> & { xml: string | null } } & Record<string, unknown>;

/** The fictitious sale, with the fictitious NF-e XML and any change on top. */
function sale(change: (body: Body) => void = () => {}) {
  const body: Body = structuredClone({ ...raw, nota: { ...raw.nota, xml: XML as string | null } });
  change(body);
  return toSistemaSale(saleResponseSchema.parse(body));
}

function failure(run: () => unknown): QuoteError {
  try {
    run();
  } catch (error) {
    if (error instanceof QuoteError) return error;
    throw error;
  }
  throw new Error("expected a QuoteError");
}

const option = (extra: Partial<QuoteOption>): QuoteOption => ({ id: 1, service: "PAC", company: "Correios", price: 68.83, ...extra });

describe("toSistemaSale", () => {
  test("reduces the sale to recipient, delivery CEP, boxes, invoice and chosen freight", () => {
    const result = sale();
    expect(result).toMatchObject({
      number: 1001,
      origin: "poa",
      postalCode: "01018020",
      totalWeight: 9.45,
      invoiceKey: "43260946867029000176550010000123451123456780",
      invoiceNumber: "12345",
      chosen: { carrier: "Correios", service: "PAC", serviceId: null, price: 68.83, days: 6 },
      labels: [],
      warnings: [],
    });
    expect(result.recipient).toEqual({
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
    });
    // The XML read as if imported, kept with its text (Azul Cargo needs it).
    expect(result.invoice?.nfe.key).toBe(result.invoiceKey);
    expect(result.invoice?.xml).toBe(XML);
  });

  test("the box takes the Triband base, its height from the weight and the note's value as insurance", () => {
    expect(sale().boxes).toEqual([{ quantity: 1, width: 22, length: 32, weight: 9.45, height: 22.68, insurance: 1215 }]);
  });

  test("boxes of different weights come from the note's volume lines", () => {
    const boxes = sale((body) => {
      body.volumes = {
        quantidadeCaixas: 3,
        pesoBrutoKg: 20,
        pesoLiquidoKg: 19,
        volumes: [
          { quantidade: 2, especie: "CAIXA", pesoBrutoKg: 16, pesoLiquidoKg: 15 },
          { quantidade: 1, especie: "CAIXA", pesoBrutoKg: 4, pesoLiquidoKg: 4 },
        ],
      };
    }).boxes;
    expect(boxes.map((box) => [box.quantity, box.weight])).toEqual([
      [2, 8],
      [1, 4],
    ]);
    expect(boxes.reduce((sum, box) => sum + box.insurance * box.quantity, 0)).toBeCloseTo(1215, 2);
  });

  test("without per-line weights, the gross total is split equally", () => {
    const boxes = sale((body) => {
      body.volumes = { quantidadeCaixas: 2, pesoBrutoKg: 10, pesoLiquidoKg: null, volumes: [] } as never;
    }).boxes;
    expect(boxes.map((box) => [box.quantity, box.weight])).toEqual([[2, 5]]);
  });

  test("a note without weight loads the sale with no boxes and says so", () => {
    const result = sale((body) => {
      body.volumes = { quantidadeCaixas: 1, pesoBrutoKg: null, pesoLiquidoKg: null, volumes: [] } as never;
      body.nota = { ...body.nota, xml: null };
    });
    expect(result.boxes).toEqual([]);
    expect(result.warnings).toContain(SALE_NOT_WEIGHED);
  });

  test("a missing XML keeps the key for the label and asks for the XML", () => {
    const result = sale((body) => {
      body.nota = { ...body.nota, xml: null };
    });
    expect(result.invoice).toBeNull();
    expect(result.invoiceKey).toBe("43260946867029000176550010000123451123456780");
    expect(result.warnings[0]).toMatch(/não mandou o XML/);
  });

  test("an XML that is not an authorized NF-e is not attached, with the reason", () => {
    const result = sale((body) => {
      body.nota = { ...body.nota, xml: XML.replace("<cStat>100</cStat>", "<cStat>110</cStat>") };
    });
    expect(result.invoice).toBeNull();
    expect(result.warnings[0]).toMatch(/^XML da nota: A nota não está autorizada/);
  });

  test("a note whose CEP differs from the delivery CEP warns; the quote uses the delivery CEP", () => {
    const result = sale((body) => {
      body.destinatario.enderecoEntrega = { ...body.destinatario.enderecoEntrega, cep: "90010000" };
    });
    expect(result.postalCode).toBe("90010000");
    expect(result.warnings[0]).toMatch(/CEP da nota \(01018-020\) é diferente do CEP de entrega da venda \(90010-000\)/);
  });

  test("without a delivery CEP, the note's CEP is used; without both, the sale is refused", () => {
    expect(
      sale((body) => {
        body.destinatario.enderecoEntrega = null as never;
      }).postalCode,
    ).toBe("01018020");
    const error = failure(() =>
      sale((body) => {
        body.destinatario.enderecoEntrega = null as never;
        body.nota = { ...body.nota, xml: null };
      }),
    );
    expect(error).toMatchObject({ status: 422, message: SALE_NO_POSTAL_CODE });
  });

  test("an XML with another key than the sale's note warns", () => {
    const result = sale((body) => {
      body.nota = { ...body.nota, chave: "43260946867029000176550010000999991123456789" };
    });
    expect(result.warnings).toContain("A chave do XML é diferente da chave da nota registrada na venda. Confira se é a nota certa.");
  });

  test("more than one shipment with freight warns that the label covers the whole note", () => {
    const result = sale((body) => {
      body.frete = [...body.frete, { ...body.frete[0], remessa: "santa-cruz" }];
    });
    expect(result.warnings.some((warning) => warning.startsWith("A venda tem 2 remessas"))).toBe(true);
  });

  test("an unknown origin falls back to Porto Alegre; Santa Cruz is kept", () => {
    expect(sale((body) => void (body.origemPadrao = "xyz")).origin).toBe("poa");
    expect(sale((body) => void (body.origemPadrao = "scs")).origin).toBe("scs");
  });

  test("a typo in the box count is refused before building anything", () => {
    const error = failure(() =>
      sale((body) => {
        body.volumes = { ...body.volumes, quantidadeCaixas: 5000 };
      }),
    );
    expect(error).toMatchObject({ status: 422, message: SALE_TOO_MANY_BOXES });
  });

  test("labels already recorded come along; cancelled ones do not count as active", () => {
    const result = sale((body) => {
      body.envios = [
        { melhorEnvioId: "a", transportadora: "Correios", servico: "PAC", valorPagoCentavos: 6883, rastreio: "AB1", situacao: "gerada" },
        { melhorEnvioId: "b", transportadora: "Jadlog", servico: ".Package", valorPagoCentavos: null, rastreio: null, situacao: "cancelada" },
      ] as never;
    });
    expect(result.labels).toHaveLength(2);
    expect(activeLabels(result).map((label) => label.id)).toEqual(["a"]);
    expect(result.labels[0]).toEqual({ id: "a", carrier: "Correios", service: "PAC", price: 68.83, tracking: "AB1", status: "gerada" });
  });
});

describe("spreadInvoiceValue", () => {
  const box = (quantity: number, weight: number) => ({ quantity, weight, width: 22, length: 32, height: 1, insurance: 0 });
  const total = (boxes: { quantity: number; insurance: number }[]) =>
    boxes.reduce((sum, item) => sum + Math.round(item.insurance * 100) * item.quantity, 0);

  test("the declared total is exactly the note's value, even when it does not split evenly", () => {
    const plan = spreadInvoiceValue([box(3, 5)], 10000);
    expect(total(plan)).toBe(10000);
    expect(plan.map((item) => [item.quantity, item.insurance])).toEqual([
      [2, 33.33],
      [1, 33.34],
    ]);
  });

  test("weights set the share of each box", () => {
    const plan = spreadInvoiceValue([box(1, 3), box(1, 1)], 40000);
    expect(plan.map((item) => item.insurance)).toEqual([300, 100]);
  });

  test("without a value or a weight nothing changes", () => {
    const plan = [box(1, 2)];
    expect(spreadInvoiceValue(plan, 0)).toBe(plan);
  });
});

describe("the chosen freight in the quote", () => {
  const chosen: SaleFreight = { carrier: "Correios", service: "PAC", serviceId: null, price: 68.83, days: 6 };

  test("matches by name, ignoring case, accents and punctuation", () => {
    expect(isChosenOption(option({}), chosen)).toBe(true);
    expect(isChosenOption(option({ service: "SEDEX" }), chosen)).toBe(false);
    expect(isChosenOption(option({ company: "Jadlog", service: "PAC" }), chosen)).toBe(false);
    expect(isChosenOption(option({ company: "Jadlog", service: ".Package" }), { ...chosen, carrier: "JADLOG", service: "package" })).toBe(true);
  });

  test("the Melhor Envio id wins when the system has it", () => {
    expect(isChosenOption(option({ id: 2, service: "SEDEX" }), { ...chosen, serviceId: 2 })).toBe(true);
    expect(isChosenOption(option({ id: 1 }), { ...chosen, serviceId: 2 })).toBe(false);
  });

  test("a different price is noticed to the cent", () => {
    expect(priceDiffers(chosen, option({ price: 68.83 }))).toBe(false);
    expect(priceDiffers(chosen, option({ price: 71.2 }))).toBe(true);
    expect(priceDiffers({ ...chosen, price: null }, option({ price: 71.2 }))).toBe(false);
  });
});

describe("the label sent back to the system", () => {
  test("Melhor Envio statuses become generated, posted or cancelled; before that there is nothing to send", () => {
    expect(situationFor("generated")).toBe("gerada");
    expect(situationFor("posted")).toBe("postada");
    expect(situationFor("delivered")).toBe("postada");
    expect(situationFor("canceled")).toBe("cancelada");
    expect(situationFor("released")).toBeNull();
    // Paid with a tracking code already (Azul Cargo): the label exists.
    expect(situationFor("released", "AZ0001")).toBe("gerada");
    expect(situationFor("released", " ")).toBeNull();
    expect(situationFor("pending")).toBeNull();
    // Block 166: generated_at set while the status still says "released" (Buslog): the label exists.
    expect(situationFor("released", null, true)).toBe("gerada");
    expect(situationFor("pending", null, true)).toBeNull();
    expect(situationFor("canceled", null, true)).toBe("cancelada");
  });

  test("a tracking code the system would refuse goes without it, never with a broken link", () => {
    const record = labelRecord({ id: "x", carrier: "Correios", service: "PAC", price: 10, tracking: "<script>", situation: "gerada" });
    expect(record).toMatchObject({ rastreio: null, linkRastreio: null, valorPagoCentavos: 1000 });
  });

  test("the signature changes when the tracking appears or the situation changes", () => {
    expect(expectedSignature("released", null)).toBeNull();
    expect(expectedSignature("released", "AZ0001")).toBe("gerada|AZ0001");
    expect(expectedSignature("generated", null)).toBe("gerada|");
    expect(expectedSignature("generated", "AB123BR")).toBe("gerada|AB123BR");
    expect(expectedSignature("posted", "AB123BR")).toBe("postada|AB123BR");
    expect(expectedSignature("released", null, true)).toBe("gerada|");
  });

  test("the sale tag goes and comes back", () => {
    expect(saleTag(1001)).toBe("Venda 1001");
    expect(saleNumberFromTags(["cotador-fretes", "Venda 1001"])).toBe(1001);
    expect(saleNumberFromTags(["cotador-fretes", "Vibe 22773", null])).toBeNull();
  });
});
