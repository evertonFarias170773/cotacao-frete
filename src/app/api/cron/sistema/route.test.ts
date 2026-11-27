import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { jsonResponse } from "@/test/meFetch";
import { GET } from "./route";

const url = "http://localhost/api/cron/sistema";
const request = (authorization?: string) => new Request(url, authorization ? { headers: { authorization } } : {});

beforeEach(() => {
  vi.stubEnv("MELHOR_ENVIO_TOKEN", "token");
  vi.stubEnv("MELHOR_ENVIO_ENV", "sandbox");
  vi.stubEnv("SISTEMA_API_URL", "https://site.example.com/api/sistema/frete");
  vi.stubEnv("SISTEMA_FRETE_KEY", "k".repeat(40));
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/cron/sistema", () => {
  test("only with CRON_SECRET, sent by Vercel as a Bearer", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse(200, { current_page: 1, last_page: 1, data: [] }));
    vi.stubGlobal("fetch", fetchSpy);
    expect((await GET(request("Bearer qualquer"))).status).toBe(401); // no CRON_SECRET at all
    vi.stubEnv("CRON_SECRET", "segredo-de-teste");
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request("Bearer errado"))).status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();

    const response = await GET(request("Bearer segredo-de-teste"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sales: 0, sent: 0, updated: [], unchanged: 0, failed: [], notice: null });
  });
});
