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
function stub(orders: Record<string, unknown>[], sales: Record<number, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (target: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      calls.push({ url: target, method, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
      if (target.startsWith(SISTEMA)) {
        const number = Number(/vendas\/(\d+)/.exec(target)?.[1]);
        if (method === "POST") return jsonResponse(200, { ok: true });
        return sales[number] ? jsonResponse(200, sales[number]) : jsonResponse(404, { erro: { codigo: "NAO_ENCONTRADA" } });
      }
      return jsonResponse(200, { current_page: 1, last_page: 1, total: orders.length, data: orders });
    }),
  );
  return calls;
}

const listed = fixture<{ data: Record<string, unknown>[] }>("orders-list").data[0];
const order = (id: string, status: string, tracking: string | null, tags: string[]) => ({
  ...listed,
  id,
  status,
  tracking,
  price: 68.83,
  service: { name: "PAC", company: { name: "Correios" } },
  tags: tags.map((tag) => ({ tag, url: null })),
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

    expect(await syncSales()).toEqual({ sales: 2, sent: 2, unchanged: 1, failed: [] });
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
      unchanged: 0,
      failed: [{ sale: 7777, reason: "Venda não encontrada no sistema." }],
    });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.url)).toEqual([`${SISTEMA}/vendas/1001/envio`]);
  });
});
