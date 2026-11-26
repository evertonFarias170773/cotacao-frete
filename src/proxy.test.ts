import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useTestSession } from "@/test/session";
import { proxy } from "./proxy";

const loginTarget = async (address: string) => {
  const response = await proxy(new NextRequest(address));
  const location = new URL(response.headers.get("location") ?? "");
  return { pathname: location.pathname, para: location.searchParams.get("para") };
};

beforeEach(() => useTestSession());
afterEach(() => vi.unstubAllEnvs());

describe("proxy", () => {
  test("the link of the management system comes back with its sale after logging in", async () => {
    expect(await loginTarget("http://localhost/?venda=1001")).toEqual({ pathname: "/entrar", para: "/?venda=1001" });
  });

  test("the bare home page needs no return address", async () => {
    expect(await loginTarget("http://localhost/")).toEqual({ pathname: "/entrar", para: null });
  });

  test("other pages keep their path", async () => {
    expect(await loginTarget("http://localhost/envios")).toEqual({ pathname: "/entrar", para: "/envios" });
  });
});
