import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { QuoteError } from "./errors";
import type { LabelRecord } from "./sistema";
import { DEFAULT_SISTEMA_API_URL, SISTEMA_UNAVAILABLE, fetchSale, recordLabel, salesByInvoiceKeys, sistemaConfigured } from "./sistemaClient";
import raw from "./__fixtures__/sistema-venda.json";

const KEY = "k".repeat(40);
const BASE = "https://site.example.com/api/sistema/frete";

function stubFetch(reply: () => Response | Promise<Response>) {
  const calls: { url: string; method: string; headers: Headers; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        headers: new Headers(init.headers),
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return reply();
    }),
  );
  return calls;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const problem = (status: number, codigo: string) => json(status, { erro: { codigo, mensagem: "texto do site", campo: null } });

async function failure(promise: Promise<unknown>): Promise<QuoteError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof QuoteError) return error;
    throw error;
  }
  throw new Error("expected a QuoteError");
}

const record: LabelRecord = {
  melhorEnvioId: "a2db3844-f23e-4367-b6cf-02fb76413df5",
  transportadora: "Correios",
  servico: "PAC",
  valorPagoCentavos: 6883,
  rastreio: "AB123456789BR",
  linkRastreio: "https://melhorrastreio.com.br/rastreio/AB123456789BR",
  situacao: "gerada",
};

beforeEach(() => {
  vi.stubEnv("SISTEMA_API_URL", `${BASE}/`);
  vi.stubEnv("SISTEMA_FRETE_KEY", KEY);
  vi.stubEnv("SISTEMA_API_KEY", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sistemaConfigured", () => {
  test("needs the key: SISTEMA_FRETE_KEY, or SISTEMA_API_KEY as an alternative", () => {
    expect(sistemaConfigured()).toBe(true);
    vi.stubEnv("SISTEMA_FRETE_KEY", " ");
    expect(sistemaConfigured()).toBe(false);
    vi.stubEnv("SISTEMA_API_KEY", KEY);
    expect(sistemaConfigured()).toBe(true);
  });

  test("SISTEMA_FRETE_KEY wins over SISTEMA_API_KEY", async () => {
    vi.stubEnv("SISTEMA_API_KEY", "outra-chave");
    const calls = stubFetch(() => json(200, raw));
    await fetchSale(1001);
    expect(calls[0].headers.get("x-api-key")).toBe(KEY);
  });

  test("without SISTEMA_API_URL, the site's address is used", async () => {
    vi.stubEnv("SISTEMA_API_URL", "");
    const calls = stubFetch(() => json(200, raw));
    expect(sistemaConfigured()).toBe(true);
    await fetchSale(1001);
    expect(calls[0].url).toBe(`${DEFAULT_SISTEMA_API_URL}/vendas/1001`);
    expect(DEFAULT_SISTEMA_API_URL).toBe("https://www.dsegbrasil.com.br/api/sistema/frete");
  });

  test("the fictitious system works locally and never in Vercel production", () => {
    vi.stubEnv("SISTEMA_API_URL", "mock");
    vi.stubEnv("SISTEMA_FRETE_KEY", "");
    expect(sistemaConfigured()).toBe(true);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(sistemaConfigured()).toBe(false);
  });
});

describe("fetchSale", () => {
  test("asks the system for the sale with the key header and returns the reduced sale", async () => {
    const calls = stubFetch(() => json(200, raw));
    const sale = await fetchSale(1001);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${BASE}/vendas/1001`, method: "GET" });
    expect(calls[0].headers.get("x-api-key")).toBe(KEY);
    expect(sale).toMatchObject({ number: 1001, postalCode: "01018020", chosen: { service: "PAC" } });
  });

  test.each([
    ["SEM_NOTA", /não tem NF-e autorizada/],
    ["NAO_APROVADA", /não está aprovada/],
    ["FRETE_SEM_ETIQUETA", /FOB ou retirada/],
  ])("409 %s explains why the sale gets no label", async (code, message) => {
    stubFetch(() => problem(409, code));
    const error = await failure(fetchSale(1001));
    expect(error.status).toBe(409);
    expect(error.message).toMatch(message);
  });

  test("404 is a sale not found", async () => {
    stubFetch(() => problem(404, "NAO_ENCONTRADA"));
    expect(await failure(fetchSale(9))).toMatchObject({ status: 404, message: "Venda não encontrada no sistema." });
  });

  test("a refused key says to check the configuration and never logs the key", async () => {
    stubFetch(() => problem(401, "CHAVE"));
    const error = await failure(fetchSale(1001));
    expect(error).toMatchObject({ status: 502 });
    expect(error.message).toMatch(/chave de acesso/);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(KEY);
  });

  test("no answer, an unknown error or an unexpected body is 'unavailable'", async () => {
    stubFetch(() => Promise.reject(new Error("network")));
    expect((await failure(fetchSale(1001))).message).toBe(SISTEMA_UNAVAILABLE);
    stubFetch(() => problem(503, "INDISPONIVEL"));
    expect((await failure(fetchSale(1001))).message).toBe(SISTEMA_UNAVAILABLE);
    stubFetch(() => json(200, { ok: true }));
    expect((await failure(fetchSale(1001))).message).toBe(SISTEMA_UNAVAILABLE);
  });

  test("without a key nothing is called", async () => {
    vi.stubEnv("SISTEMA_FRETE_KEY", "");
    const calls = stubFetch(() => json(200, raw));
    expect((await failure(fetchSale(1001))).status).toBe(503);
    expect(calls).toHaveLength(0);
  });
});

describe("recordLabel", () => {
  test("posts the label to the sale with the key", async () => {
    const calls = stubFetch(() => json(200, { ok: true, numero: 1001, criado: true }));
    await recordLabel(1001, record);
    expect(calls[0]).toMatchObject({ url: `${BASE}/vendas/1001/envio`, method: "POST", body: record });
    expect(calls[0].headers.get("x-api-key")).toBe(KEY);
    expect(calls[0].headers.get("content-type")).toBe("application/json");
  });

  test("a field the system refuses (400 CAMPO_INVALIDO) is named, not shown as 'unavailable'", async () => {
    stubFetch(() => json(400, { erro: { codigo: "CAMPO_INVALIDO", mensagem: "texto do site", campo: "rastreio" } }));
    const error = await failure(recordLabel(1001, record));
    expect(error.status).toBe(422);
    expect(error.message).toBe("O sistema recusou os dados do envio (campo rastreio). Avise o suporte do app.");
  });

  test("a label cancelled in the system cannot come back", async () => {
    stubFetch(() => problem(409, "ENVIO_CANCELADO"));
    expect(await failure(recordLabel(1001, record))).toMatchObject({ status: 409, message: "Essa etiqueta já está cancelada no sistema." });
  });
});

describe("the fictitious system (SISTEMA_API_URL=mock)", () => {
  beforeEach(() => {
    vi.stubEnv("SISTEMA_API_URL", "mock");
    vi.stubEnv("SISTEMA_FRETE_KEY", "");
  });

  test("sale 1001 comes with the fictitious NF-e, and a recorded label shows up in it", async () => {
    const calls = stubFetch(() => json(500, {}));
    const sale = await fetchSale(1001);
    expect(sale.invoice?.nfe.number).toBe("12345");
    expect(sale.warnings).toEqual([]);
    await recordLabel(1001, record);
    expect((await fetchSale(1001)).labels.map((label) => label.status)).toEqual(["gerada"]);
    expect(calls).toHaveLength(0);
  });

  test("1002 to 1004 are the refusals of the contract, anything else is not found", async () => {
    expect((await failure(fetchSale(1002))).message).toMatch(/NF-e/);
    expect((await failure(fetchSale(1003))).message).toMatch(/aprovada/);
    expect((await failure(fetchSale(1004))).message).toMatch(/FOB/);
    expect((await failure(fetchSale(5))).status).toBe(404);
  });

  test("F3 finds sale 1001 by its NF-e key and leaves other keys out", async () => {
    const found = await salesByInvoiceKeys(["43260946867029000176550010000123451123456780", "9".repeat(44)]);
    expect([...found]).toEqual([["43260946867029000176550010000123451123456780", 1001]]);
  });
});

describe("salesByInvoiceKeys (F3)", () => {
  beforeEach(() => {
    vi.stubEnv("SISTEMA_API_URL", BASE);
    vi.stubEnv("SISTEMA_FRETE_KEY", KEY);
  });

  test("posts up to 50 distinct keys with the key header and maps key → sale", async () => {
    const keys = Array.from({ length: 60 }, (_, i) => String(i).padStart(44, "4"));
    const calls = stubFetch(() => json(200, { ok: true, vendas: [{ chave: keys[1], numero: 8013 }] }));
    const found = await salesByInvoiceKeys([...keys, keys[0]]);
    expect(found.get(keys[1])).toBe(8013);
    expect(calls[0]).toMatchObject({ url: `${BASE}/notas/vendas`, method: "POST" });
    expect(calls[0].headers.get("x-api-key")).toBe(KEY);
    expect((calls[0].body as { chaves: string[] }).chaves).toHaveLength(50);
  });

  test("no keys, no call; a 429 is the wait-a-minute error", async () => {
    const calls = stubFetch(() => json(429, { erro: { codigo: "LIMITE" } }));
    expect((await salesByInvoiceKeys([])).size).toBe(0);
    expect(calls).toHaveLength(0);
    expect((await failure(salesByInvoiceKeys(["1".repeat(44)]))).status).toBe(429);
  });
});
