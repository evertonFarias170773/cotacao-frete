import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fixture, jsonResponse } from "@/test/meFetch";
import saleFixture from "./__fixtures__/sistema-venda.json";
import { syncSales } from "./sistemaSync";

const SISTEMA = "https://site.example.com/api/sistema/frete";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";

const sale = (numero: number, envios: unknown[]) => ({ ...saleFixture, numero, envios });

type Call = { url: string; method: string; body: unknown };

/** The account's shipments (one page) and the system, behind one fetch. */
function stub(
  orders: Record<string, unknown>[],
  sales: Record<number, unknown>,
  keySales: () => Response = () => jsonResponse(200, { ok: true, vendas: [] }),
  record: () => Response = () => jsonResponse(200, { ok: true }),
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (target: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      calls.push({ url: target, method, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
      if (target === `${SISTEMA}/notas/vendas`) return keySales();
      if (target.startsWith(SISTEMA)) {
        const number = Number(/vendas\/(\d+)/.exec(target)?.[1]);
        if (method === "POST") return record();
        return sales[number] ? jsonResponse(200, sales[number]) : jsonResponse(404, { erro: { codigo: "NAO_ENCONTRADA" } });
      }
      return jsonResponse(200, { current_page: 1, last_page: 1, total: orders.length, data: orders });
    }),
  );
  return calls;
}

const listed = fixture<{ data: Record<string, unknown>[] }>("orders-list").data[0];
const order = (id: string, status: string, tracking: string | null, tags: string[], key: string | null = null) => ({
  ...listed,
  id,
  status,
  tracking,
  price: 68.83,
  service: { name: "PAC", company: { name: "Correios" } },
  tags: tags.map((tag) => ({ tag, url: null })),
  invoice: key ? { key } : null,
});

const label = (id: string, situacao: string, rastreio: string) => ({
  melhorEnvioId: id,
  transportadora: "Correios",
  servico: "PAC",
  valorPagoCentavos: 6883,
  rastreio,
  linkRastreio: null,
  situacao,
});

beforeEach(() => {
  vi.stubEnv("MELHOR_ENVIO_TOKEN", "token");
  vi.stubEnv("MELHOR_ENVIO_ENV", "sandbox");
  vi.stubEnv("SISTEMA_API_URL", SISTEMA);
  vi.stubEnv("SISTEMA_FRETE_KEY", "k".repeat(40));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("syncSales", () => {
  test("sends only what changed, found by the sale tag of each order (never by the browser)", async () => {
    const calls = stub(
      [
        order(A, "posted", "AB123456789BR", ["cotador-fretes", "Venda 1001"]), // system has it as gerada: update
        order(B, "generated", "CD123456789BR", ["cotador-fretes", "Venda 1001"]), // same as the system: skip
        order(C, "released", "AZ0001", ["cotador-fretes", "Venda 1002"]), // paid with tracking (Azul): new
        order(D, "released", null, ["Venda 1002"]), // paid, no label yet: left out
        order("55555555-5555-4555-8555-555555555555", "generated", "EF1", []), // no sale: left out
      ],
      {
        1001: sale(1001, [label(A, "gerada", ""), label(B, "gerada", "CD123456789BR")]),
        1002: sale(1002, []),
      },
    );

    expect(await syncSales()).toEqual({ sales: 2, sent: 2, updated: [1001, 1002], unchanged: 1, failed: [], notice: null });
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => call.url)).toEqual([`${SISTEMA}/vendas/1001/envio`, `${SISTEMA}/vendas/1002/envio`]);
    expect(posts[0].body).toMatchObject({ melhorEnvioId: A, situacao: "postada", rastreio: "AB123456789BR" });
    expect(posts[1].body).toMatchObject({ melhorEnvioId: C, situacao: "gerada", rastreio: "AZ0001" });
    // Melhor Envio is only read.
    expect(calls.filter((call) => !call.url.startsWith(SISTEMA)).every((call) => call.method === "GET")).toBe(true);
  });

  test("a second run with nothing new sends nothing", async () => {
    const calls = stub([order(A, "posted", "AB123456789BR", ["Venda 1001"])], {
      1001: sale(1001, [label(A, "postada", "AB123456789BR")]),
    });
    expect(await syncSales()).toMatchObject({ sent: 0, unchanged: 1 });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("cancellations: sent when the system had the label, never for one it never had or already cancelled", async () => {
    const calls = stub(
      [order(A, "canceled", null, ["Venda 1001"]), order(B, "canceled", null, ["Venda 1001"]), order(C, "generated", "X1", ["Venda 1001"])],
      { 1001: sale(1001, [label(A, "gerada", ""), label(C, "cancelada", "")]) },
    );
    expect(await syncSales()).toMatchObject({ sent: 1 });
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({ melhorEnvioId: A, situacao: "cancelada" });
  });

  test("a sale the system does not give is reported by number and the others go on", async () => {
    const calls = stub([order(A, "generated", "X1", ["Venda 7777"]), order(B, "generated", "X2", ["Venda 1001"])], {
      1001: sale(1001, []),
    });
    expect(await syncSales()).toEqual({
      sales: 1,
      sent: 1,
      updated: [1001],
      unchanged: 0,
      failed: [{ sale: 7777, reason: "Venda não encontrada no sistema." }],
      notice: null,
    });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.url)).toEqual([`${SISTEMA}/vendas/1001/envio`]);
  });
});

describe("syncSales: orders made outside the app (no tag), by the NF-e key (F3)", () => {
  const K1 = "4326110000000000000055002000009917100009917".padEnd(44, "0");
  const K2 = "4326110000000000000055002000009918100009918".padEnd(44, "5");
  const K3 = "4326110000000000000055002000009919100009919".padEnd(44, "9");

  test("the key found by F3 gives the sale; a key not found is left out; the tag always wins", async () => {
    const calls = stub(
      [
        order(A, "released", "AZL-XA00000001", [], K1), // outside the app, F3 finds sale 8013
        order(B, "generated", "X2", [], K2), // outside the app, F3 does not know the key
        order(C, "generated", "X3", ["Venda 1001"], K3), // tagged: F3 is not asked about it
        order(D, "released", null, [], K1), // paid, no label yet: left out
      ],
      { 8013: sale(8013, []), 1001: sale(1001, [label(C, "gerada", "X3")]) },
      () => jsonResponse(200, { ok: true, vendas: [{ chave: K1, numero: 8013 }] }),
    );

    expect(await syncSales()).toEqual({ sales: 2, sent: 1, updated: [8013], unchanged: 1, failed: [], notice: null });
    const f3 = calls.filter((call) => call.url === `${SISTEMA}/notas/vendas`);
    expect(f3).toHaveLength(1);
    expect(f3[0]).toMatchObject({ method: "POST", body: { chaves: [K1, K2] } });
    const posts = calls.filter((call) => call.method === "POST" && call.url.endsWith("/envio"));
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      url: `${SISTEMA}/vendas/8013/envio`,
      body: { melhorEnvioId: A, situacao: "gerada", rastreio: "AZL-XA00000001" },
    });
  });

  test("F3 unavailable: the tagged orders still go, with a notice", async () => {
    const calls = stub(
      [order(A, "generated", "X1", [], K1), order(B, "generated", "X2", ["Venda 1001"])],
      { 1001: sale(1001, []) },
      () => jsonResponse(503, { erro: { codigo: "INDISPONIVEL" } }),
    );
    const result = await syncSales();
    expect(result).toMatchObject({ sent: 1, updated: [1001] });
    expect(result.notice).toMatch(/fora do app não conferidos/);
    expect(calls.filter((call) => call.url.endsWith("/envio")).map((call) => call.url)).toEqual([`${SISTEMA}/vendas/1001/envio`]);
  });

  test("429 from the system stops the run at once: nothing else is called", async () => {
    let reads = 0;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (target: string, init: RequestInit = {}) => {
        calls.push(`${init.method ?? "GET"} ${target}`);
        if (target === `${SISTEMA}/notas/vendas`) return jsonResponse(200, { ok: true, vendas: [] });
        if (target.startsWith(SISTEMA)) {
          reads++;
          return jsonResponse(429, { erro: { codigo: "LIMITE" } });
        }
        return jsonResponse(200, {
          current_page: 1,
          last_page: 1,
          data: [order(A, "generated", "X1", ["Venda 1001"]), order(B, "generated", "X2", ["Venda 1002"])],
        });
      }),
    );
    const result = await syncSales();
    expect(result).toMatchObject({ sent: 0, failed: [] });
    expect(result.notice).toMatch(/limite de consultas/);
    expect(reads).toBe(1);
    expect(calls.some((call) => call.startsWith("POST") && call.endsWith("/envio"))).toBe(false);
  });

  test("a 429 on F3 stops before reading any sale", async () => {
    const calls = stub([order(A, "generated", "X1", [], K1), order(B, "generated", "X2", ["Venda 1001"])], { 1001: sale(1001, []) }, () =>
      jsonResponse(429, { erro: { codigo: "LIMITE" } }),
    );
    expect((await syncSales()).notice).toMatch(/limite de consultas/);
    expect(calls.filter((call) => call.url.startsWith(`${SISTEMA}/vendas`))).toHaveLength(0);
  });
});

describe("syncSales: a sale with two origins (block 161)", () => {
  const K1 = "4326110000000000000055002000009917100009917".padEnd(44, "0");

  test("each label goes to its envio: from the order's tag, or from F3 for an order made outside the app", async () => {
    const calls = stub(
      [
        order(A, "generated", "AB123456789BR", ["Venda 8060", "Envio porto-alegre"]),
        order(B, "released", "JD0000000001", [], K1), // outside the app: F3 says the note is Santa Cruz do Sul's
      ],
      { 8060: sale(8060, []) },
      () => jsonResponse(200, { ok: true, vendas: [{ chave: K1, numero: 8060, remessa: "santa-cruz-do-sul" }] }),
    );
    expect(await syncSales()).toMatchObject({ sales: 1, sent: 2, updated: [8060], failed: [] });
    const posts = calls.filter((call) => call.method === "POST" && call.url.endsWith("/envio"));
    expect(posts.map((call) => [call.url, (call.body as { melhorEnvioId: string; remessa?: string }).remessa])).toEqual([
      [`${SISTEMA}/vendas/8060/envio`, "porto-alegre"],
      [`${SISTEMA}/vendas/8060/envio`, "santa-cruz-do-sul"],
    ]);
  });
});

describe("syncSales: a label that failed on screen fixes itself (block 166)", () => {
  // Fictitious Buslog order: paid, label generated (generated_at) but the status still says "released".
  const buslog = (id: string, tags: string[], generatedAt: string | null = "2026-12-23 12:44:40") => ({
    ...order(id, "released", null, tags),
    generated_at: generatedAt,
    price: 98.4,
    service: { name: "Rodoviário", company: { name: "Buslog" } },
  });
  const posts = (calls: Call[]) => calls.filter((call) => call.method === "POST" && call.url.endsWith("/envio"));

  test("a Buslog label already generated, still with no tracking, is recorded on its sale (one origin)", async () => {
    const calls = stub([buslog(A, ["cotador-fretes", "Venda 2001", "Envio porto-alegre"])], { 2001: sale(2001, []) });
    expect(await syncSales()).toMatchObject({ sales: 1, sent: 1, updated: [2001], failed: [] });
    expect(posts(calls)[0]).toMatchObject({
      url: `${SISTEMA}/vendas/2001/envio`,
      body: { melhorEnvioId: A, transportadora: "Buslog", servico: "Rodoviário", situacao: "gerada", rastreio: null, remessa: "porto-alegre" },
    });
  });

  test("a label still being generated waits for the next run, then goes", async () => {
    stub([buslog(A, ["Venda 2001"], null)], { 2001: sale(2001, []) });
    expect(await syncSales()).toMatchObject({ sales: 0, sent: 0 });
    vi.unstubAllGlobals();
    const calls = stub([buslog(A, ["Venda 2001"])], { 2001: sale(2001, []) });
    expect(await syncSales()).toMatchObject({ sales: 1, sent: 1, updated: [2001] });
    expect(posts(calls)).toHaveLength(1);
  });

  test("F2 refused now: the run reports it and the next run records it (nothing is bought again)", async () => {
    let calls = stub([buslog(A, ["Venda 2001"])], { 2001: sale(2001, []) }, undefined, () => jsonResponse(500, { erro: { codigo: "ERRO_INTERNO" } }));
    expect(await syncSales()).toMatchObject({ sent: 0, failed: [{ sale: 2001, reason: "Não foi possível falar com o sistema agora." }] });
    expect(calls.some((call) => !call.url.startsWith(SISTEMA) && call.method !== "GET")).toBe(false);
    vi.unstubAllGlobals();
    calls = stub([buslog(A, ["Venda 2001"])], { 2001: sale(2001, []) });
    expect(await syncSales()).toMatchObject({ sent: 1, updated: [2001], failed: [] });
    expect(calls.filter((call) => !call.url.startsWith(SISTEMA)).every((call) => call.method === "GET")).toBe(true);
  });

  test("two origins: the Buslog label of one envio goes to that envio only", async () => {
    const calls = stub(
      [
        buslog(A, ["Venda 2002", "Envio porto-alegre"]),
        order(B, "generated", "JD0000000002", ["Venda 2002", "Envio santa-cruz-do-sul"]),
      ],
      { 2002: sale(2002, []) },
    );
    expect(await syncSales()).toMatchObject({ sales: 1, sent: 2, updated: [2002] });
    expect(posts(calls).map((call) => (call.body as { remessa?: string }).remessa)).toEqual(["porto-alegre", "santa-cruz-do-sul"]);
  });
});
