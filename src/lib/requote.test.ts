import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fixture, fakeMelhorEnvio, jsonResponse } from "@/test/meFetch";
import { TEST_SENDERS_JSON } from "@/test/senders";
import { compareNfeWithQuote } from "./nfeChecks";
import type { NfeData } from "./nfeXml";
import { contractRequestSchema } from "./recipient";
import {
  REMESSA_NEEDED,
  cepMismatchAction,
  freightDifference,
  requoteFromTags,
  requoteRecord,
  requoteRequest,
  requoteTag,
  sameService,
  unavailableReason,
} from "./requote";
import type { QuoteRequest } from "./schemas";
import { APP_TAG, addToCart, saleLabelRecord } from "./shipments";
import { saleResponseSchema, toSistemaSale } from "./sistema";
import raw from "./__fixtures__/sistema-venda.json";
import type { QuoteOption, QuoteResult } from "./types";

/**
 * Block 125: the invoice's CEP differs from the quoted one, so the contract quotes again for it.
 * Fictitious CEPs and people only.
 */

const QUOTED_CEP = "13189106";
const INVOICE_CEP = "13184273";

const quote: QuoteRequest = {
  originId: "poa",
  destinationCep: QUOTED_CEP,
  volumes: [{ height: 22, width: 22, length: 32, weight: 9.45, insurance: 1215, quantity: 1 }],
  options: { receipt: false, own_hand: false },
};

const option = (id: number, company: string, service: string, price: number): QuoteOption => ({ id, company, service, price });
const PAC = option(1, "Correios", "PAC", 40);
const SEDEX = option(2, "Correios", "SEDEX", 70);
const JADLOG = option(3, "Jadlog", ".Package", 38);

describe("the invoice check", () => {
  const nfe = (postalCode: string) =>
    ({ recipient: { postalCode }, totalValue: 1215, warnings: [] }) as unknown as NfeData;

  test("same CEP: nothing blocks, as before", () => {
    expect(compareNfeWithQuote(nfe(QUOTED_CEP), { destinationCep: QUOTED_CEP, declaredValue: 1215 }).blocking).toBeNull();
  });

  test("another CEP still blocks: the label must go to the invoice's CEP", () => {
    expect(compareNfeWithQuote(nfe(INVOICE_CEP), { destinationCep: QUOTED_CEP, declaredValue: 1215 }).blocking).toContain("13184-273");
  });
});

describe("the new quote", () => {
  test("keeps origin, boxes and options; only the CEP changes", () => {
    expect(requoteRequest(quote, INVOICE_CEP)).toEqual({ ...quote, destinationCep: INVOICE_CEP });
  });

  test("the same service is found by its Melhor Envio id", () => {
    const result: QuoteResult = { available: [JADLOG, { ...PAC, price: 45 }, SEDEX], unavailable: [] };
    expect(sameService(result, PAC)).toMatchObject({ id: 1, price: 45 });
  });

  test("a carrier that does not serve the new CEP: no same service, its reason, the others offered", () => {
    const result: QuoteResult = {
      available: [JADLOG, SEDEX],
      unavailable: [{ name: "PAC", company: "Correios", reason: "Serviço indisponível para o trecho" }],
    };
    expect(sameService(result, PAC)).toBeNull();
    expect(unavailableReason(result, PAC)).toBe("Serviço indisponível para o trecho");
    expect(result.available).toHaveLength(2);
  });

  test.each([
    [40, 32.5, "menor", -7.5],
    [40, 40, "igual", 0],
    [40, 52.3, "maior", 12.3],
    [25.3, 25.31, "maior", 0.01],
  ])("charged %s, new %s: %s (%s)", (charged, contracted, kind, difference) => {
    expect(freightDifference(charged, contracted)).toEqual({ kind, difference });
  });
});

describe("the record of the requote", () => {
  const requote = { quotedCep: QUOTED_CEP, invoiceCep: INVOICE_CEP, charged: 25.3 };

  test("goes in a Melhor Envio tag and reads back", () => {
    const tag = requoteTag(requote);
    expect(tag).toBe("Recotado 13189-106 para 13184-273, cobrado 25.30");
    expect(requoteFromTags([APP_TAG, "Venda 8001", tag])).toEqual(requote);
    expect(requoteFromTags([APP_TAG, "Venda 8001"])).toBeNull();
  });

  test("for the system: both CEPs, charged, contracted and the difference in cents", () => {
    expect(requoteRecord(requote, 31.8)).toEqual({
      cepCotado: QUOTED_CEP,
      cepNota: INVOICE_CEP,
      freteCobradoCentavos: 2530,
      freteContratadoCentavos: 3180,
      diferencaCentavos: 650,
    });
    expect(requoteRecord(requote, null)).toMatchObject({ freteContratadoCentavos: null, diferencaCentavos: null });
  });
});

describe("contracting after a requote", () => {
  const recipient = {
    name: "Cliente Ficticio",
    document: "52998224725",
    phone: "19999990000",
    email: "",
    address: "Rua Ficticia",
    number: "10",
    complement: "",
    district: "Centro",
    city: "Campinas",
    stateAbbr: "SP",
  };
  const body = (requote?: unknown, destinationCep = INVOICE_CEP) => ({
    quote: { ...quote, destinationCep },
    serviceId: 1,
    recipient,
    content: { kind: "declaration", description: "Pulseira Tri Band" },
    saleNumber: 8001,
    requote,
  });

  beforeEach(() => {
    vi.stubEnv("MELHOR_ENVIO_TOKEN", "token");
    vi.stubEnv("MELHOR_ENVIO_ENV", "sandbox");
    vi.stubEnv("SENDERS_JSON", TEST_SENDERS_JSON);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("the requote must be of the CEP being contracted", () => {
    const requote = { quotedCep: QUOTED_CEP, invoiceCep: INVOICE_CEP, charged: 25.3 };
    expect(contractRequestSchema.safeParse(body(requote)).success).toBe(true);
    expect(contractRequestSchema.safeParse(body(requote, QUOTED_CEP)).success).toBe(false);
    expect(contractRequestSchema.safeParse(body(undefined, QUOTED_CEP)).success).toBe(true);
  });

  test("the order goes to the invoice's CEP with the requote tag", async () => {
    const { calls } = fakeMelhorEnvio([{ method: "POST", path: /\/cart$/, reply: () => jsonResponse(201, fixture("cart-pac")) }]);
    const parsed = contractRequestSchema.parse(body({ quotedCep: QUOTED_CEP, invoiceCep: INVOICE_CEP, charged: 25.3 }));
    await addToCart(parsed);
    const sent = calls[0].body as { to: { postal_code: string }; options: { tags: { tag: string }[] } };
    expect(sent.to.postal_code).toBe(INVOICE_CEP);
    expect(sent.options.tags.map((tag) => tag.tag)).toEqual([APP_TAG, "Venda 8001", "Recotado 13189-106 para 13184-273, cobrado 25.30"]);
  });

  test("without a requote the tags are as before", async () => {
    const { calls } = fakeMelhorEnvio([{ method: "POST", path: /\/cart$/, reply: () => jsonResponse(201, fixture("cart-pac")) }]);
    await addToCart(contractRequestSchema.parse(body(undefined, QUOTED_CEP)));
    expect((calls[0].body as { options: { tags: { tag: string }[] } }).options.tags.map((tag) => tag.tag)).toEqual([APP_TAG, "Venda 8001"]);
  });

  test("the label recorded in the sale carries the requote, with the order's own price", async () => {
    const ID = "a2db3844-f23e-4367-b6cf-02fb76413df5";
    fakeMelhorEnvio([
      {
        method: "GET",
        path: /\/orders\//,
        reply: () =>
          jsonResponse(200, {
            ...fixture<Record<string, unknown>>("order-generated"),
            id: ID,
            price: 31.8,
            status: "generated",
            tracking: "AB123456789BR",
            service: { name: "PAC", company: { name: "Correios" } },
            tags: [{ tag: APP_TAG }, { tag: "Venda 8001" }, { tag: "Recotado 13189-106 para 13184-273, cobrado 25.30" }],
          }),
      },
    ]);
    const { sale, record } = await saleLabelRecord(ID);
    expect(sale).toBe(8001);
    expect(record.recotacao).toEqual({
      cepCotado: QUOTED_CEP,
      cepNota: INVOICE_CEP,
      freteCobradoCentavos: 2530,
      freteContratadoCentavos: 3180,
      diferencaCentavos: 650,
    });
  });
});

describe("a sale with the delivery elsewhere (block 128)", () => {
  const VENDA_KEY = "43260946867029000176550010000123451123456780";
  const REMESSA_KEY = "43261246867029000176550010000007771000007774";
  const sale = (invoiceKind: "venda" | "remessa", invoiceKey: string) => ({ postalCode: QUOTED_CEP, invoiceKind, invoiceKey });

  test("without a sale (manual quote, Vibe) the CEP block offers the requote, as in block 125", () => {
    expect(cepMismatchAction({ postalCode: INVOICE_CEP, key: VENDA_KEY })).toBe("requote");
  });

  test("the sale's note of the registration address, delivery elsewhere, no remessa: ask for the remessa, never requote", () => {
    expect(cepMismatchAction({ postalCode: INVOICE_CEP, key: VENDA_KEY }, sale("venda", VENDA_KEY))).toBe("emitRemessa");
    expect(REMESSA_NEEDED).toBe(
      "A entrega é em outro endereço: emita a nota de simples remessa (precisa do nome e CPF de quem recebe).",
    );
  });

  test("the note is of the delivery address but the quote went elsewhere: requote for it", () => {
    expect(cepMismatchAction({ postalCode: QUOTED_CEP, key: VENDA_KEY }, { ...sale("venda", VENDA_KEY), postalCode: QUOTED_CEP })).toBe("requote");
  });

  test("the sale has a remessa and the sale's note was chosen: use the remessa, no requote", () => {
    expect(cepMismatchAction({ postalCode: INVOICE_CEP, key: VENDA_KEY }, sale("remessa", REMESSA_KEY))).toBe("useRemessa");
  });

  test("the remessa itself differs from the quote: the block alone, no requote", () => {
    expect(cepMismatchAction({ postalCode: INVOICE_CEP, key: REMESSA_KEY }, sale("remessa", REMESSA_KEY))).toBe("none");
  });

  test("the sale panel says the same: emit the remessa (venda) or check it (remessa)", () => {
    const body = (tipo?: string) => {
      const copy = structuredClone(raw) as typeof raw & { nota: Record<string, unknown> };
      copy.destinatario.enderecoEntrega.cep = QUOTED_CEP;
      (copy.nota as Record<string, unknown>).xml = readFileSync("src/lib/__fixtures__/nfe-ficticia.xml", "utf8");
      if (tipo) copy.nota.tipo = tipo;
      return toSistemaSale(saleResponseSchema.parse(copy)).warnings.join(" ");
    };
    expect(body()).toContain(REMESSA_NEEDED);
    expect(body("remessa")).toContain("Confira a NF de simples remessa no sistema.");
    expect(body("remessa")).not.toContain(REMESSA_NEEDED);
  });
});
