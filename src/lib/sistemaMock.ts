import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * A fictitious /sistema for local tests (SISTEMA_API_URL=mock), until the site publishes its side.
 * Never active in Vercel production (sistemaClient checks it). Answers like the real contract:
 *
 * - 1001: approved sale with the fictitious NF-e (src/lib/__fixtures__/nfe-ficticia.xml), Correios PAC;
 *   F3 (/notas/vendas) finds 1001 by that NF-e key and nothing else;
 * - 1005: like 1001, but with a fictitious simples remessa to a receiver (person, CPF): nota.tipo
 *   "remessa" and destinatario = the receiver (D-302 of the site); only by key, no XML;
 * - 1006: like 1001, but the delivery address of the sale (the quoted CEP, 13189-106) is not the
 *   NF-e's (01018-020), no remessa: the contract asks for a simples remessa (blocks 125 and 128);
 * - 1002: 409 SEM_NOTA · 1003: 409 NAO_APROVADA · 1004: 409 FRETE_SEM_ETIQUETA · anything else: 404.
 *
 * Labels recorded with POST stay in memory until the server restarts.
 */

const labels = new Map<string, Record<string, unknown>>();

const fail = (status: number, codigo: string, mensagem: string) => ({ status, body: { erro: { codigo, mensagem, campo: null } } });

async function fictitiousXml(): Promise<string | null> {
  try {
    return await readFile(path.join(process.cwd(), "src/lib/__fixtures__/nfe-ficticia.xml"), "utf8");
  } catch {
    return null;
  }
}

async function sale1001() {
  return {
    ok: true,
    numero: 1001,
    origemPadrao: "poa",
    destinatario: {
      nome: "Cliente Ficticio Comercio LTDA",
      documento: "11222333000181",
      inscricaoEstadual: null,
      telefone: "1133334444",
      email: "compras@example.com",
      enderecoEntrega: {
        cep: "01018020",
        logradouro: "Rua Anita Garibaldi",
        numero: "25",
        complemento: null,
        bairro: "Se",
        cidade: "Sao Paulo",
        uf: "SP",
        codigoIbge: "3550308",
      },
    },
    nota: {
      numero: 12345,
      serie: 1,
      chave: "43260946867029000176550010000123451123456780",
      valorTotalCentavos: 121500,
      autorizadaEm: "2026-09-28T13:00:00.000Z",
      xml: await fictitiousXml(),
    },
    volumes: {
      quantidadeCaixas: 1,
      pesoBrutoKg: 9.45,
      pesoLiquidoKg: 9,
      volumes: [{ quantidade: 1, especie: "Caixa", pesoBrutoKg: 9.45, pesoLiquidoKg: 9 }],
    },
    frete: [
      {
        remessa: "porto-alegre",
        tipo: "envio",
        origem: "Porto Alegre/RS",
        transportadora: "Correios",
        servico: "PAC",
        melhorEnvioServicoId: null,
        valorCentavos: 6883,
        prazoDiasUteis: 6,
      },
    ],
    freteCentavos: 6883,
    envios: [...labels.values()],
  };
}

/** F3: only the fictitious NF-e of sale 1001 belongs to a sale. */
function keySales(body: unknown) {
  const chaves = (body as { chaves?: unknown } | null)?.chaves;
  if (!Array.isArray(chaves) || chaves.length < 1 || chaves.length > 50 || chaves.some((key) => !/^\d{44}$/.test(String(key)))) {
    return { status: 400, body: { erro: { codigo: "CAMPO_INVALIDO", mensagem: "Chaves inválidas.", campo: "chaves" } } };
  }
  const vendas = [...new Set(chaves.map(String))]
    .filter((chave) => chave === "43260946867029000176550010000123451123456780")
    .map((chave) => ({ chave, numero: 1001 }));
  return { status: 200, body: { ok: true, vendas } };
}

/** Sale 1005: the label goes with the simples remessa and to the receiver, never to the customer (D-302). */
async function sale1005() {
  const sale = await sale1001();
  return {
    ...sale,
    numero: 1005,
    destinatario: {
      nome: "Recebedor Ficticio da Silva",
      documento: "52998224725",
      inscricaoEstadual: null,
      telefone: "31999990000",
      email: null,
      enderecoEntrega: { ...sale.destinatario.enderecoEntrega, cep: "30130010", logradouro: "Rua Ficticia", numero: "50", bairro: "Centro", cidade: "Belo Horizonte", uf: "MG", codigoIbge: "3106200" },
    },
    nota: {
      tipo: "remessa",
      numero: 777,
      serie: 1,
      chave: "43261246867029000176550010000007771000007774",
      valorTotalCentavos: 121500,
      autorizadaEm: "2026-12-16T13:00:00.000Z",
      xml: null,
    },
  };
}

/** Sale 1006: delivery elsewhere without a simples remessa (blocks 125 and 128). */
async function sale1006() {
  const sale = await sale1001();
  return {
    ...sale,
    numero: 1006,
    destinatario: {
      ...sale.destinatario,
      enderecoEntrega: { ...sale.destinatario.enderecoEntrega, cep: "13189106", logradouro: "Rua Ficticia", numero: "7", bairro: "Centro", cidade: "Hortolandia", uf: "SP", codigoIbge: "3519071" },
    },
  };
}

export async function mockSistemaFetch(method: "GET" | "POST", url: string, body: unknown) {
  if (url === "/notas/vendas") return method === "POST" ? keySales(body) : fail(405, "METODO", "Método não aceito.");
  const match = /^\/vendas\/(\d{1,9})(\/envio)?$/.exec(url);
  const number = match ? Number(match[1]) : 0;
  if (number === 1002) return fail(409, "SEM_NOTA", "A venda não tem NF-e de produção autorizada.");
  if (number === 1003) return fail(409, "NAO_APROVADA", "A venda não está aprovada.");
  if (number === 1004) return fail(409, "FRETE_SEM_ETIQUETA", "O frete desta venda é FOB ou retirada.");
  if (number === 1005 && method === "GET" && !match?.[2]) return { status: 200, body: await sale1005() };
  if (number === 1006 && method === "GET" && !match?.[2]) return { status: 200, body: await sale1006() };
  if (number !== 1001 && number !== 1005 && number !== 1006) return fail(404, "NAO_ENCONTRADA", "Venda não encontrada.");

  if (method === "GET" && !match?.[2]) return { status: 200, body: await sale1001() };
  // POST /envio of 1005 and 1006 records like 1001 (in memory).
  if (method === "POST" && match?.[2]) {
    const record = body as Record<string, unknown>;
    const id = String(record.melhorEnvioId);
    const before = labels.get(id);
    if (before?.situacao === "cancelada" && record.situacao !== "cancelada") {
      return fail(409, "ENVIO_CANCELADO", "Esta etiqueta já foi cancelada: gere outra.");
    }
    labels.set(id, { ...before, ...record });
    return { status: 200, body: { ok: true, numero: number, criado: !before, envio: labels.get(id) } };
  }
  return fail(405, "METODO", "Método não aceito.");
}
