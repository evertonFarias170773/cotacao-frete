import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fixture, jsonResponse } from "@/test/meFetch";
import { authedRequest, jsonBody, useTestSession } from "@/test/session";
import { POST } from "./route";

const KEY = "k".repeat(40);
const ID = "a2db3844-f23e-4367-b6cf-02fb76413df5";
const SISTEMA = "https://site.example.com/api/sistema/frete";
const url = "http://localhost/api/sistema/envios";

/** Melhor Envio and the system behind one fetch: each call is recorded with where it went. */
function stubBoth(order: Record<string, unknown>, sistema: () => Response) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (target: string, init: RequestInit = {}) => {
      calls.push({ url: target, method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
      if (target.startsWith(SISTEMA)) return sistema();
      return jsonResponse(200, {
        ...fixture<Record<string, unknown>>("order-generated"),
        id: ID,
        price: 68.83,
        service: { name: "PAC", company: { name: "Correios" } },
        tags: [{ tag: "cotador-fretes" }, { tag: "Venda 1001" }],
        ...order,
      });
    }),
  );
  return calls;
}

beforeEach(() => {
  useTestSession();
  vi.stubEnv("MELHOR_ENVIO_TOKEN", "token");
  vi.stubEnv("MELHOR_ENVIO_ENV", "sandbox");
  vi.stubEnv("SISTEMA_API_URL", SISTEMA);
  vi.stubEnv("SISTEMA_FRETE_KEY", KEY);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/sistema/envios", () => {
  test("reads the order at Melhor Envio and records it in the sale of its tag", async () => {
    const calls = stubBoth({ status: "generated", tracking: "AB123456789BR" }, () => jsonResponse(200, { ok: true }));
    const response = await POST(await authedRequest(url, jsonBody({ order: ID })));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sale: 1001, situation: "gerada", tracking: "AB123456789BR", signature: "gerada|AB123456789BR" });
    const sent = calls.find((call) => call.url.startsWith(SISTEMA));
    expect(sent).toMatchObject({
      url: `${SISTEMA}/vendas/1001/envio`,
      method: "POST",
      body: { melhorEnvioId: ID, transportadora: "Correios", servico: "PAC", valorPagoCentavos: 6883, situacao: "gerada" },
    });
  });

  test("after a cancellation it records 'cancelada' even if Melhor Envio still shows the label", async () => {
    const calls = stubBoth({ status: "generated" }, () => jsonResponse(200, { ok: true }));
    const response = await POST(await authedRequest(url, jsonBody({ order: ID, canceled: true })));
    expect(response.status).toBe(200);
    expect(calls.find((call) => call.url.startsWith(SISTEMA))?.body).toMatchObject({ situacao: "cancelada" });
  });

  test("a system that fails is an error for the screen to offer a retry; the label is untouched", async () => {
    const calls = stubBoth({ status: "generated" }, () => jsonResponse(503, { erro: { codigo: "INDISPONIVEL" } }));
    const response = await POST(await authedRequest(url, jsonBody({ order: ID })));
    expect(response.status).toBe(502);
    // Only reads at Melhor Envio: nothing there is changed or cancelled.
    expect(calls.filter((call) => !call.url.startsWith(SISTEMA)).every((call) => call.method === "GET")).toBe(true);
  });

  test("a Buslog label generated but still 'released', with no tracking, is recorded (block 166)", async () => {
    const calls = stubBoth(
      { status: "released", tracking: null, generated_at: "2026-12-23 12:44:40", service: { name: "Rodoviário", company: { name: "Buslog" } } },
      () => jsonResponse(200, { ok: true }),
    );
    const response = await POST(await authedRequest(url, jsonBody({ order: ID })));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sale: 1001, situation: "gerada", tracking: null, signature: "gerada|" });
    expect(calls.find((call) => call.url.startsWith(SISTEMA))?.body).toMatchObject({ transportadora: "Buslog", situacao: "gerada" });
  });

  test("a label not generated yet is not sent to the system", async () => {
    const calls = stubBoth({ status: "released", generated_at: null }, () => jsonResponse(200, { ok: true }));
    const response = await POST(await authedRequest(url, jsonBody({ order: ID })));
    expect(response.status).toBe(409);
    expect(calls.some((call) => call.url.startsWith(SISTEMA))).toBe(false);
  });

  test("an order made outside the integration is recorded in the sale given, after checking its NF-e", async () => {
    const KEY = "43260946867029000176550010000123451123456780";
    const sale = { ...(await import("@/lib/__fixtures__/sistema-venda.json")).default, numero: 8013 };
    const calls = stubBoth({ status: "generated", tags: [{ tag: "cotador-fretes" }], invoice: { key: KEY } }, () => jsonResponse(200, sale));
    const response = await POST(await authedRequest(url, jsonBody({ order: ID, sale: 8013 })));
    expect(response.status).toBe(200);
    const sistema = calls.filter((call) => call.url.startsWith(SISTEMA));
    expect(sistema.map((call) => `${call.method} ${call.url.slice(SISTEMA.length)}`)).toEqual(["GET /vendas/8013", "POST /vendas/8013/envio"]);
  });

  test("an order of another NF-e is not recorded in the sale given", async () => {
    const sale = { ...(await import("@/lib/__fixtures__/sistema-venda.json")).default, numero: 8013 };
    const calls = stubBoth(
      { status: "generated", tags: [], invoice: { key: "43260900000000000000550010000000011000000011" } },
      () => jsonResponse(200, sale),
    );
    const response = await POST(await authedRequest(url, jsonBody({ order: ID, sale: 8013 })));
    expect(response.status).toBe(409);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("needs a session and a Melhor Envio order id", async () => {
    stubBoth({}, () => jsonResponse(200, { ok: true }));
    expect((await POST(new Request(url, jsonBody({ order: ID })))).status).toBe(401);
    expect((await POST(await authedRequest(url, jsonBody({ order: "../vendas/1" })))).status).toBe(400);
  });
});
