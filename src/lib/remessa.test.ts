import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fixture, fakeMelhorEnvio, jsonResponse } from "@/test/meFetch";
import { TEST_SENDERS_JSON } from "@/test/senders";
import { addToCart } from "./shipments";
import { documentName, invoiceName, saleResponseSchema, toSistemaSale } from "./sistema";
import { fetchSale } from "./sistemaClient";
import raw from "./__fixtures__/sistema-venda.json";

/**
 * D-302 of the site: a sale with a simples remessa to a receiver (person) gets the label with that
 * note and that person, never the sale's NF-e or the customer. Fictitious data only (mock sales).
 */

const REMESSA_KEY = "43261246867029000176550010000007771000007774";
const cartPac = fixture("cart-pac");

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

/** What the contract screen sends for a sale loaded by its key (the sale has no XML). */
async function contractOf(number: number) {
  const sale = await fetchSale(number);
  const { calls } = fakeMelhorEnvio([{ method: "POST", path: /\/cart$/, reply: () => jsonResponse(201, cartPac) }]);
  await addToCart({
    quote: {
      originId: "poa",
      destinationCep: sale.postalCode,
      volumes: [{ height: 22, width: 22, length: 32, weight: 9.45, insurance: 1215, quantity: 1 }],
      options: { receipt: false, own_hand: false },
    },
    serviceId: 1,
    recipient: sale.recipient,
    content: { kind: "invoice", key: sale.invoiceKey },
    saleNumber: sale.number,
  });
  type Sent = { to: { name: string; document?: string; company_document?: string; postal_code: string; city: string }; options: { invoice: { key: string } } };
  return { sale, sent: calls[0].body as Sent };
}

describe("label of a sale with a simples remessa", () => {
  test("goes to Melhor Envio with the remessa's key and the receiver (CPF), not the customer", async () => {
    const { sale, sent } = await contractOf(1005);
    expect(sale.invoiceKind).toBe("remessa");
    expect(invoiceName(sale.invoiceKind, sale.invoiceNumber)).toBe("NF de simples remessa nº 777");
    expect(sent.options.invoice.key).toBe(REMESSA_KEY);
    expect(sent.to).toMatchObject({ name: "Recebedor Ficticio da Silva", document: "52998224725", postal_code: "30130010", city: "Belo Horizonte" });
    expect(sent.to.company_document).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain("Cliente Ficticio Comercio");
  });

  test("a sale without remessa is as before: the sale's NF-e and the customer", async () => {
    const { sale, sent } = await contractOf(1001);
    expect(sale.invoiceKind).toBe("venda");
    expect(invoiceName(sale.invoiceKind, sale.invoiceNumber)).toBe("NF de venda nº 12345");
    expect(sent.options.invoice.key).toBe("43260946867029000176550010000123451123456780");
    expect(sent.to).toMatchObject({ name: "Cliente Ficticio Comercio LTDA", company_document: "11222333000181" });
  });

  test.each([
    [undefined, "venda"],
    ["venda", "venda"],
    ["remessa", "remessa"],
    ["outra", "venda"],
  ])("nota.tipo %s reads as %s", (tipo, kind) => {
    const body = structuredClone(raw) as typeof raw & { nota: Record<string, unknown> };
    if (tipo !== undefined) body.nota.tipo = tipo;
    expect(toSistemaSale(saleResponseSchema.parse(body)).invoiceKind).toBe(kind);
  });

  test("names of the note and of the document on screen", () => {
    expect(invoiceName("venda", "")).toBe("NF de venda");
    expect(documentName("52998224725")).toBe("CPF 529.982.247-25");
    expect(documentName("11.222.333/0001-81")).toBe("CNPJ 11.222.333/0001-81");
  });
});
