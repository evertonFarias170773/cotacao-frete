import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { config } from "@/proxy";
import { jsonResponse } from "@/test/meFetch";
import { waybillOrder } from "@/test/waybillOrder";
import { GET as getStatus } from "./etiqueta/route";
import { GET as getPdf } from "./etiqueta.pdf/route";

const KEY = "k".repeat(40);
const SITE = "https://site.example.com/api/sistema/frete";
const id = (n: number) => `a2db3844-f23e-4367-b6cf-00000000000${n}`;
const call = (route: typeof getPdf, numero: string, key: string | null = KEY) =>
  route(new Request(`http://localhost/api/vendas/${numero}/x`, { headers: key === null ? {} : { "x-api-key": key } }), {
    params: Promise.resolve({ numero }),
  });
const code = async (response: Response) => ((await response.json()) as { erro: { codigo: string } }).erro.codigo;

type Label = { melhorEnvioId: string; situacao: string };
const gerada = (n: number): Label => ({ melhorEnvioId: id(n), situacao: "gerada" });
const cancelada = (n: number): Label => ({ melhorEnvioId: id(n), situacao: "cancelada" });
const sale = (numero: number, envios: Label[]) => () =>
  jsonResponse(200, { ok: true, numero, destinatario: { nome: "Cliente de Exemplo" }, envios });
const problem = (status: number, codigo: string) => () => jsonResponse(status, { erro: { codigo, mensagem: "x", campo: null } });
const offline = (): Response => {
  throw new Error("network");
};

type Me = { order?: () => Response; print?: () => Response; file?: () => Response };

async function servers(site: () => Response, orders: Record<string, object> = {}, me: Me = {}) {
  const label = await PDFDocument.create();
  label.addPage([283, 425]);
  const bytes = new Uint8Array(await label.save());
  const seen: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      seen.push(`${init.method ?? "GET"} ${url}`);
      if (url.startsWith(SITE)) return site();
      if (url.includes("/me/orders/")) return me.order?.() ?? jsonResponse(200, orders[url.split("/").pop() ?? ""]);
      if (url.includes("/imprimir/pdf/")) return me.print?.() ?? jsonResponse(200, "https://s3.example.com/etiqueta.pdf");
      return me.file?.() ?? new Response(bytes, { headers: { "Content-Type": "application/pdf" } });
    }),
  );
  return seen;
}

const correios = (n: number, status = "generated") => ({ id: id(n), status, service: { name: "PAC", company: { id: 1, name: "Correios" } } });
const azul = (n: number, extra: object = {}) => ({ ...waybillOrder("azul"), id: id(n), status: "generated", ...extra });

beforeEach(() => {
  vi.stubEnv("MELHOR_ENVIO_TOKEN", "token");
  vi.stubEnv("MELHOR_ENVIO_ENV", "sandbox");
  vi.stubEnv("SISTEMA_API_URL", SITE);
  vi.stubEnv("SISTEMA_FRETE_KEY", KEY);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  ["etiqueta", getStatus],
  ["etiqueta.pdf", getPdf],
])("GET /api/vendas/[numero]/%s", (_, route) => {
  test.each([null, "", "errada", `${KEY}x`])("401 for key %s, before any lookup", async (key) => {
    const seen = await servers(sale(1, []));
    const response = await call(route, "1", key);
    expect(response.status).toBe(401);
    expect(await code(response)).toBe("CHAVE");
    expect(seen).toEqual([]);
  });

  test.each(["", "curta"])("401 to everything when the configured key is %j", async (configured) => {
    vi.stubEnv("SISTEMA_FRETE_KEY", configured);
    await servers(sale(1, []));
    expect((await call(route, "1", configured)).status).toBe(401);
  });

  test.each(["abc", "0", "1234567890"])("404 for the sale number %s", async (numero) => {
    const seen = await servers(sale(1, []));
    const response = await call(route, numero);
    expect(response.status).toBe(404);
    expect(await code(response)).toBe("VENDA_NAO_ENCONTRADA");
    expect(seen).toEqual([]);
  });

  test("404 for a sale that does not exist", async () => {
    await servers(problem(404, "NAO_ENCONTRADA"));
    const response = await call(route, "9001");
    expect(response.status).toBe(404);
    expect(await code(response)).toBe("VENDA_NAO_ENCONTRADA");
  });

  test("409 for FOB or pickup", async () => {
    await servers(problem(409, "FRETE_SEM_ETIQUETA"));
    const response = await call(route, "9002");
    expect(response.status).toBe(409);
    expect(await code(response)).toBe("FRETE_SEM_ETIQUETA");
  });

  test.each([
    ["500", () => jsonResponse(500, null)],
    ["429", problem(429, "LIMITE")],
    ["401", problem(401, "CHAVE")],
    ["a 404 that is not about the sale", () => jsonResponse(404, null)],
    ["another sale", sale(1, [])],
    ["nothing", offline],
  ])("503 when the system answers %s", async (_what, site) => {
    await servers(site);
    const response = await call(route, "9003");
    expect(response.status).toBe(503);
    expect(await code(response)).toBe("SISTEMA_INDISPONIVEL");
  });
});

describe("GET /api/vendas/[numero]/etiqueta", () => {
  test.each([
    [9101, [], false],
    [9102, [cancelada(1)], false],
    [9103, [cancelada(1), gerada(2)], true],
    [9104, [{ melhorEnvioId: id(1), situacao: "postada" }], true],
  ])("sale %i", async (numero, envios, pronta) => {
    const seen = await servers(sale(numero, envios));
    const response = await call(getStatus, String(numero));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ pronta });
    expect(seen).toEqual([`GET ${SITE}/vendas/${numero}`]);
  });

  test.each([
    ["SEM_NOTA", "9105"],
    ["NAO_APROVADA", "9106"],
  ])("%s means not ready yet", async (codigo, numero) => {
    await servers(problem(409, codigo));
    expect(await (await call(getStatus, numero)).json()).toEqual({ pronta: false });
  });

  test("asks the system at most once every 30 s, and never keeps a failure", async () => {
    vi.useFakeTimers();
    const seen = await servers(sale(9107, []));
    await call(getStatus, "9107");
    await call(getStatus, "9107");
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(30_001);
    await call(getStatus, "9107");
    expect(seen).toHaveLength(2);

    vi.advanceTimersByTime(30_001);
    await servers(() => jsonResponse(500, null));
    expect((await call(getStatus, "9107")).status).toBe(503);
    await servers(sale(9107, [gerada(1)]));
    expect(await (await call(getStatus, "9107")).json()).toEqual({ pronta: true });
  });
});

describe("GET /api/vendas/[numero]/etiqueta.pdf", () => {
  test("200 with every valid label and the waybill, read-only", async () => {
    const seen = await servers(sale(9201, [gerada(1), gerada(2), cancelada(3), gerada(4)]), {
      [id(1)]: correios(1),
      [id(2)]: azul(2),
      [id(4)]: correios(4, "canceled"), // cancelled on Melhor Envio, not yet in the system
    });
    const response = await call(getPdf, "9201");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-disposition")).toBe('inline; filename="etiqueta-venda-9201.pdf"');
    const pages = (await PDFDocument.load(await response.arrayBuffer())).getPageCount();
    expect(pages).toBe(4); // Correios label, Azul label and the two pages of its waybill
    expect(seen.every((entry) => entry.startsWith("GET "))).toBe(true);
    expect(seen.some((entry) => entry.includes(id(3)) || entry.includes(`pdf/${id(4)}`))).toBe(false);
  });

  test.each([
    ["no label", []],
    ["only cancelled ones", [cancelada(1)]],
  ])("404 SEM_ETIQUETA with %s, without Melhor Envio", async (_what, envios) => {
    const seen = await servers(sale(9202, envios));
    const response = await call(getPdf, "9202");
    expect(response.status).toBe(404);
    expect(await code(response)).toBe("SEM_ETIQUETA");
    expect(seen).toHaveLength(1);
  });

  test.each([
    ["all were cancelled on Melhor Envio", correios(1, "canceled"), {}],
    ["the label is paid but not generated", correios(1, "released"), { print: () => jsonResponse(422, { message: "x" }) }],
    ["the waybill has no code yet", azul(1, { tracking: null }), {}],
  ])("404 SEM_ETIQUETA when %s", async (_what, order, me: Me) => {
    await servers(sale(9203, [gerada(1)]), { [id(1)]: order }, me);
    const response = await call(getPdf, "9203");
    expect(response.status).toBe(404);
    expect(await code(response)).toBe("SEM_ETIQUETA");
  });

  test.each([
    ["is down", { order: () => jsonResponse(500, null) }],
    ["does not answer", { order: offline }],
    ["refuses a generated label", { print: () => jsonResponse(422, { message: "Cliente de Exemplo" }) }],
    ["hands out a broken file", { file: () => new Response("%lixo", { headers: { "Content-Type": "application/pdf" } }) }],
  ])("503 when Melhor Envio %s, and the log has no data", async (_what, me: Me) => {
    await servers(sale(9205, [gerada(1)]), { [id(1)]: correios(1) }, me);
    const response = await call(getPdf, "9205");
    expect(response.status).toBe(503);
    expect(await code(response)).toBe("MELHOR_ENVIO_INDISPONIVEL");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toMatch(/^\[\["\[api\/vendas\] venda 9205: \w+( \d+)?"\]\]$/);
  });

  test("503 when Melhor Envio never ends the download", async () => {
    vi.useFakeTimers();
    await servers(sale(9206, [gerada(1)]), { [id(1)]: correios(1) }, { file: () => new Promise(() => undefined) as unknown as Response });
    const pending = call(getPdf, "9206");
    await vi.advanceTimersByTimeAsync(45_001);
    expect((await pending).status).toBe(503);
  });
});

test("the session gate leaves these routes to their own key, and only these", () => {
  const matcher = new RegExp(`^${config.matcher[0]}$`);
  expect(matcher.test("/api/vendas/1/etiqueta.pdf")).toBe(false);
  expect(matcher.test("/api/vendas/1/etiqueta")).toBe(false);
  expect(matcher.test("/api/sistema/vendas/1")).toBe(true);
});
