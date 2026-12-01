/** Fictitious Azul Cargo / LATAM Cargo orders in the shape of GET /me/orders/{id}. No real data. */
export const WAYBILL_ORDER_ID = "a2db3844-f23e-4367-b6cf-000000000021";

const box = { height: "20.00", width: "30.00", length: "40.00", diameter: "0.00", weight: "5.00", format: "box" };
export const threeDifferent = [box, { ...box, weight: "7.50" }, { ...box, height: "25.00" }];
export const threeAlike = [box, box, box];

export function waybillOrder(carrier: "azul" | "latam", volumes: object[] = [box]) {
  const azul = carrier === "azul";
  return {
    id: WAYBILL_ORDER_ID,
    service_id: azul ? 16 : 12,
    tracking: azul ? "AZL-XA00001234" : "LTM-95700001234",
    insurance_value: 1215,
    billed_weight: 5,
    collect: false,
    additional_info: azul ? [] : { from: { city: "Porto Alegre", airport: "POA" }, to: { city: "São Paulo", airport: "GRU" } },
    from: {
      name: "Loja Fictícia LTDA",
      phone: "5133330000",
      email: "loja@example.com",
      document: null,
      company_document: "00000000000191",
      state_register: null,
      postal_code: "90000000",
      address: "Rua do Teste",
      location_number: "100",
      complement: "Sala 1",
      district: "Centro",
      city: "Porto Alegre",
      state_abbr: "RS",
      note: null,
    },
    to: {
      name: "Cliente de Exemplo",
      phone: "11900000000",
      email: "cliente@example.com",
      document: "00000000191",
      company_document: null,
      state_register: null,
      postal_code: "01000000",
      address: "Avenida Inventada",
      location_number: "200",
      complement: null,
      district: "Bairro Exemplo",
      city: "São Paulo",
      state_abbr: "SP",
      note: "Mercadoria de exemplo",
    },
    service: {
      id: azul ? 16 : 12,
      name: azul ? "e-commerce" : "éFácil",
      company: { id: azul ? 9 : 6, name: azul ? "Azul Cargo Express" : "LATAM Cargo", picture: null },
    },
    invoice: { key: "43000000000000000000550000000000000000000000" },
    volumes,
  };
}
