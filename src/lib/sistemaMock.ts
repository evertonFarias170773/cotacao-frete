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
 * - 1007: two origins (D-323): ingressos from Santa Cruz do Sul (Jadlog, note by key only) and
 *   pulseiras from Porto Alegre (Correios PAC, the fictitious XML); ?remessa= picks the envio, F3 finds
 *   the Santa Cruz do Sul note with its envio · 1008: the same, without the Santa Cruz do Sul note yet;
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
    .filter((chave) => chave === "43260946867029000176550010000123451123456780" || chave === MOCK_SCS_KEY)
    .map((chave) => (chave === MOCK_SCS_KEY ? { chave, numero: 1007, remessa: "santa-cruz-do-sul" } : { chave, numero: 1001 }));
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

/* ------------------------------------------------------------------ two origins (D-323, block 161) */

/** Fictitious key of the Santa Cruz do Sul note of sale 1007 (valid check digit, no XML). */
export const MOCK_SCS_KEY = "43261246867029000176550010000123461123456784";
const MOCK_POA_KEY = "43260946867029000176550010000123451123456780";

/** Labels of the sales with two origins, by sale, each with its envio (`remessa`). */
const shipmentLabels = new Map<number, Map<string, Record<string, unknown>>>();
const labelsOf = (sale: number) => shipmentLabels.get(sale) ?? new Map<string, Record<string, unknown>>();

type MockEnvio = {
  id: string;
  rotulo: string;
  indice: number;
  origem: string;
  cepOrigem: string;
  item: { produto: string; nome: string; opcoes: string; quantidade: number; unidade: string };
  pesoLiquidoKg: number;
  volumes: { quantidadeCaixas: number; pesoBrutoKg: number; pesoLiquidoKg: number };
  frete: { transportadora: string; servico: string; valorCentavos: number; prazoDiasUteis: number };
  nota: { numero: number; chave: string; valorTotalCentavos: number; xml: boolean } | null;
};

function envios(sale: number): MockEnvio[] {
  return [
    {
      id: "santa-cruz-do-sul",
      rotulo: "Ingressos — Santa Cruz do Sul",
      indice: 1,
      origem: "Santa Cruz do Sul/RS",
      cepOrigem: "96810400",
      item: { produto: "ingresso-ficticio", nome: "Ingresso ficticio", opcoes: "Branco", quantidade: 2000, unidade: "un" },
      pesoLiquidoKg: 3.6,
      volumes: { quantidadeCaixas: 2, pesoBrutoKg: 4, pesoLiquidoKg: 3.6 },
      frete: { transportadora: "Jadlog", servico: ".Package", valorCentavos: 3290, prazoDiasUteis: 5 },
      // Sale 1008: the Santa Cruz do Sul note was not issued yet.
      nota: sale === 1008 ? null : { numero: 12346, chave: MOCK_SCS_KEY, valorTotalCentavos: 35000, xml: false },
    },
    {
      id: "porto-alegre",
      rotulo: "Pulseiras — Porto Alegre",
      indice: 2,
      origem: "Porto Alegre/RS",
      cepOrigem: "90660130",
      item: { produto: "pulseira-ficticia", nome: "Pulseira ficticia", opcoes: "Azul", quantidade: 1, unidade: "rolo" },
      pesoLiquidoKg: 9,
      volumes: { quantidadeCaixas: 1, pesoBrutoKg: 9.45, pesoLiquidoKg: 9 },
      frete: { transportadora: "Correios", servico: "PAC", valorCentavos: 6883, prazoDiasUteis: 6 },
      nota: { numero: 12345, chave: MOCK_POA_KEY, valorTotalCentavos: 121500, xml: true },
    },
  ];
}

const labelsOfEnvio = (sale: number, id: string) => [...labelsOf(sale).values()].filter((label) => label.remessa === id);

function remessasOut(sale: number) {
  return envios(sale).map((envio) => ({
    id: envio.id,
    rotulo: envio.rotulo,
    indice: envio.indice,
    total: 2,
    origem: envio.origem,
    cepOrigem: envio.cepOrigem,
    itens: [envio.item],
    pesoLiquidoKg: envio.pesoLiquidoKg,
    volumes: envio.nota ? { ...envio.volumes, volumes: [{ quantidade: envio.volumes.quantidadeCaixas, especie: "CAIXA", pesoBrutoKg: envio.volumes.pesoBrutoKg, pesoLiquidoKg: envio.volumes.pesoLiquidoKg }] } : null,
    servicoCotado: { tipo: "envio", ...envio.frete },
    valorDoEnvioCentavos: envio.nota?.valorTotalCentavos ?? null,
    nota: envio.nota ? { tipo: "venda", numero: envio.nota.numero, serie: 1, chave: envio.nota.chave, valorTotalCentavos: envio.nota.valorTotalCentavos, autorizadaEm: "2026-12-23T13:00:00.000Z" } : null,
    etiquetas: labelsOfEnvio(sale, envio.id),
    despacho: null,
  }));
}

/**
 * Sales 1007 and 1008: ingressos from Santa Cruz do Sul and pulseiras from Porto Alegre, one note per
 * envio. Without ?remessa= the answer is the Porto Alegre note's (like the site, any note of the sale).
 */
async function twoOrigins(sale: number, shipment: string | null) {
  const envio = envios(sale).find((item) => item.id === (shipment ?? "porto-alegre"));
  if (!envio) return fail(404, "REMESSA_NAO_ENCONTRADA", "Esta venda não tem este envio.");
  if (!envio.nota) return fail(409, "SEM_NOTA", "A venda não tem NF-e de produção autorizada.");
  const base = await sale1001();
  return {
    status: 200,
    body: {
      ...base,
      numero: sale,
      nota: { tipo: "venda", numero: envio.nota.numero, serie: 1, chave: envio.nota.chave, valorTotalCentavos: envio.nota.valorTotalCentavos, autorizadaEm: "2026-12-23T13:00:00.000Z", xml: envio.nota.xml ? base.nota.xml : null },
      volumes: { ...envio.volumes, volumes: [{ quantidade: envio.volumes.quantidadeCaixas, especie: "CAIXA", pesoBrutoKg: envio.volumes.pesoBrutoKg, pesoLiquidoKg: envio.volumes.pesoLiquidoKg }] },
      frete: [{ remessa: envio.id, tipo: "envio", origem: envio.origem, melhorEnvioServicoId: null, ...envio.frete }],
      freteCentavos: envio.frete.valorCentavos,
      envios: shipment ? labelsOfEnvio(sale, envio.id) : [...labelsOf(sale).values()],
      remessa: shipment,
      remessas: remessasOut(sale),
    },
  };
}

/** POST /envio of 1007 and 1008: `remessa` must be one of the sale's envios. */
function recordTwoOrigins(sale: number, record: Record<string, unknown>) {
  if (record.remessa !== undefined && !envios(sale).some((envio) => envio.id === record.remessa)) {
    return { status: 400, body: { erro: { codigo: "CAMPO_INVALIDO", mensagem: "Esta venda não tem este envio.", campo: "remessa" } } };
  }
  const own = labelsOf(sale);
  shipmentLabels.set(sale, own);
  const id = String(record.melhorEnvioId);
  const before = own.get(id);
  if (before?.situacao === "cancelada" && record.situacao !== "cancelada") {
    return fail(409, "ENVIO_CANCELADO", "Esta etiqueta já foi cancelada: gere outra.");
  }
  own.set(id, { ...before, ...record });
  return { status: 200, body: { ok: true, numero: sale, criado: !before, envio: own.get(id) } };
}

export async function mockSistemaFetch(method: "GET" | "POST", url: string, body: unknown) {
  if (url === "/notas/vendas") return method === "POST" ? keySales(body) : fail(405, "METODO", "Método não aceito.");
  const match = /^\/vendas\/(\d{1,9})(\/envio)?(?:\?remessa=([a-z0-9-]{1,60}))?$/.exec(url);
  const number = match ? Number(match[1]) : 0;
  if (number === 1007 || number === 1008) {
    if (method === "GET" && !match?.[2]) return twoOrigins(number, match?.[3] ?? null);
    if (method === "POST" && match?.[2]) return recordTwoOrigins(number, body as Record<string, unknown>);
    return fail(405, "METODO", "Método não aceito.");
  }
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
