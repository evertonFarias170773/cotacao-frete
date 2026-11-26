import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { authedRequest, useTestSession } from "@/test/session";
import raw from "@/lib/__fixtures__/sistema-venda.json";
import { GET } from "./route";

const KEY = "k".repeat(40);
const XML = readFileSync(new URL("../../../../../lib/__fixtures__/nfe-ficticia.xml", import.meta.url), "utf8");
const url = (numero: string) => `http://localhost/api/sistema/vendas/${numero}`;
const context = (numero: string) => ({ params: Promise.resolve({ numero }) });

function stubSistema(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  useTestSession();
  vi.stubEnv("SISTEMA_API_URL", "https://site.example.com/api/sistema/frete");
  vi.stubEnv("SISTEMA_FRETE_KEY", KEY);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/sistema/vendas/[numero]", () => {
  test("returns the reduced sale with its NF-e, without the key", async () => {
    stubSistema(200, { ...raw, nota: { ...raw.nota, xml: XML } });
    const response = await GET(await authedRequest(url("1001")), context("1001"));
    expect(response.status).toBe(200);
    const text = await response.text();
    const { sale } = JSON.parse(text) as { sale: { number: number; invoice: { nfe: { number: string } } } };
    expect(sale.number).toBe(1001);
    expect(sale.invoice.nfe.number).toBe("12345");
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("inscricaoEstadual");
  });

  test("needs a session", async () => {
    const fetchMock = stubSistema(200, raw);
    const response = await GET(new Request(url("1001")), context("1001"));
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(["abc", "0", "1234567890", "12;3"])("refuses %s as a sale number without calling the system", async (numero) => {
    const fetchMock = stubSistema(200, raw);
    const response = await GET(await authedRequest(url(numero)), context(numero));
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("the reason of a 409 reaches the screen", async () => {
    stubSistema(409, { erro: { codigo: "SEM_NOTA", mensagem: "x", campo: null } });
    const response = await GET(await authedRequest(url("1001")), context("1001"));
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toMatch(/NF-e/);
  });
});
