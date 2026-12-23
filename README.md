# Cotador de Fretes (PWA)

Cotação rápida de fretes pela API do Melhor Envio. Funciona no navegador do PC e no celular
(instalável na tela inicial). Sem banco de dados: a última origem e as últimas 10 cotações
ficam no `localStorage` do próprio aparelho.

## Rodando

```bash
npm install
cp .env.example .env.local   # e preencha o token
npm run dev                  # http://localhost:3000
```

Variáveis de ambiente (lidas **só no servidor**, nunca chegam ao navegador):

| Variável | Uso |
|---|---|
| `MELHOR_ENVIO_TOKEN` | Token gerado no painel do Melhor Envio. Sandbox e produção usam tokens diferentes. |
| `MELHOR_ENVIO_ENV` | `production` (padrão) ou `sandbox`. |
| `MELHOR_ENVIO_USER_AGENT` | Exigido pela API: nome da aplicação + e-mail de contato técnico. |
| `MELHOR_ENVIO_SANDBOX_TOKEN` | Token do sandbox, usado quando `MELHOR_ENVIO_ENV=sandbox`. |
| `APP_PASSWORD` | Senha única da equipe, pedida na tela `/entrar`. |
| `SESSION_SECRET` | Segredo que assina o cookie de sessão, com 32 caracteres ou mais. Sem ele o app nega todo acesso. |
| `SENDERS_JSON` | Dados completos do remetente de cada origem, em JSON de uma linha. Fica fora do código porque o repositório é público. Formato em `.env.example`. |
| `VIBE_API_URL` | Endereço completo da API de pedidos do Vibe, até `/pedidos`, sem barra no fim. Opcional. |
| `VIBE_API_KEY` | Chave de acesso à API do Vibe. Sem ela e sem a URL, o quadro "Pedido do Vibe" não aparece. |
| `SISTEMA_FRETE_KEY` | Chave da porta de frete do sistema da loja: o mesmo nome e o mesmo valor que estão no site. Sem ela, o quadro "Venda do sistema" não aparece. `SISTEMA_API_KEY` também é aceita no lugar dela. |
| `CRON_SECRET` | Segredo do cron que manda o rastreio ao sistema a cada 2 horas (a Vercel o envia sozinha no cabeçalho). Sem ele, o cron responde 401 e nada é enviado; o botão "Atualizar" continua funcionando. |
| `SISTEMA_API_URL` | Opcional. Endereço da porta de frete, até `/frete`, sem barra no fim; sem ela, vale `https://www.dsegbrasil.com.br/api/sistema/frete`. `mock` usa vendas fictícias (só fora da produção da Vercel). |

O token precisa dos escopos de carrinho, compra, geração, impressão, cancelamento, saldo e envios, e não só `shipping-calculate`. A lista está no plano em `docs/superpowers/plans/`.

O app inteiro exige login com a senha da equipe. A sessão dura 12 horas e o botão Sair encerra antes.

Origens fixas ficam em [src/config/origins.ts](src/config/origins.ts).

## Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento (sem service worker). |
| `npm run build && npm start` | Build de produção; é aqui que o PWA e o service worker entram em ação. |
| `npm test` | Testes unitários (Vitest) da lógica pura: schemas, payload, normalização, erros, storage, atalhos de produto e cliente da API. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run lint` | ESLint. |
| `node scripts/icons.mjs` | Regenera os ícones PNG do PWA a partir do SVG embutido. |

## Atalho por produto (Triband)

Dentro de "Volumes" existe o atalho **Cotar Triband**: o usuário informa só a quantidade de
unidades e o app monta os volumes. Os números do produto ficam em
[src/config/products.ts](src/config/products.ts) e a divisão em
[src/lib/presets.ts](src/lib/presets.ts).

Cada unidade empilha na altura sobre uma base fixa de 22 × 32 cm:

| Unidades | Volumes | Pacote (L × C × A) | Peso | Valor declarado |
|---|---|---|---|---|
| 1 | 1 | 22 × 32 × 2,4 cm | 1,05 kg | R$ 135,00 |
| 15 | 1 | 22 × 32 × 36 cm | 15,75 kg | R$ 2.025,00 |
| 18 | 2 | 22 × 32 × 21,6 cm cada | 9,45 kg cada | R$ 1.215,00 cada |

Acima de 15 unidades por volume, o app usa o menor número de volumes possível e divide as unidades
o mais igualmente que der (18 vira 9 + 9; 17 vira 9 + 8). Volumes idênticos são agrupados em um só
cartão usando o campo Quantidade, que o backend expande de novo no payload. O teto é de 300 unidades
por cotação, o que mantém os volumes dentro dos limites do formulário.

Para cadastrar outro produto, acrescente uma entrada em `PRODUCT_PRESETS` com largura, comprimento,
altura/peso/preço unitários e o máximo por volume. A interface cria o atalho sozinha.

## Resultado sempre coerente com o formulário

Cada cotação guarda a "impressão digital" dos dados que a geraram
([src/lib/signature.ts](src/lib/signature.ts)): origem, CEP de destino, todos os campos de cada
volume e as opções adicionais. A lista só aparece na tela enquanto essa impressão digital bate com
o formulário atual.

Na prática, mudou qualquer coisa que altera o preço, a lista some na hora. Se o formulário estiver
válido e houver internet, o app refaz a cotação sozinho 600 ms depois da última edição, o que evita
uma chamada por tecla digitada. Se ficar incompleto, a lista some e nenhuma chamada é feita até
voltar a ser válido.

A impressão digital normaliza a forma de digitar, então `01018-020` e `01018020`, ou `9,45` e
`9.45`, não disparam recálculo. Desfazer uma edição e voltar exatamente aos valores anteriores
também não refaz a chamada: a lista que já estava em memória volta a ser válida. Ela também serve
de identificador no histórico, para uma cotação repetida subir de posição em vez de duplicar.

## Contratação, pagamento e etiqueta

Em cada resultado da cotação, **Contratar este frete** abre uma tela em etapas:

1. **Documento.** Três opções:
   - **Nota fiscal (XML):** o arquivo é lido no próprio aparelho, sem ir a nenhum servidor, e preenche o destinatário e a chave. Se o CEP da nota for diferente do cotado, a tela bloqueia e pede nova cotação. Se o valor da nota for diferente do declarado, ou se faltar o protocolo da SEFAZ, a tela avisa.
   - **Só a chave da NF-e:** chave modelo 55, com o destinatário digitado.
   - **Declaração de conteúdo:** sem nota fiscal.
2. **Destinatário.** Nome, CPF ou CNPJ (inclusive o CNPJ alfanumérico), telefone e endereço, já preenchidos quando veio o XML. O endereço que faltar vem do CEP cotado pelo ViaCEP, e o CEP não muda sem nova cotação. Transportadoras que deixam o pacote numa agência (Jadlog, LATAM, Azul, Buslog, Total Express) mostram a agência padrão de cada origem, definida em `src/config/agencies.ts`, com opção de trocar.
3. **Revisão.** O envio entra no carrinho do Melhor Envio e a tela mostra o preço confirmado por ele, com aviso se mudou em relação à cotação. Com NF-e, o servidor também avisa quando a nota foi emitida por um CNPJ diferente do remetente. Voltar ou fechar remove o item do carrinho.
4. **Pagamento.** Com saldo suficiente na carteira, o pagamento é imediato. Sem saldo, o app gera um PIX só da diferença, espera a confirmação e conclui a compra sozinho. O valor do PIX é sempre calculado no servidor.
5. **Etiqueta.** O app pede a geração, acompanha até ficar pronta e oferece **Imprimir etiqueta**. O PDF é baixado pelo servidor e entregue só a quem está logado, sem link público. Correios, Loggi e J&T geram uma etiqueta por volume. Azul Cargo e LATAM Cargo exigem também a minuta: a API do Melhor Envio não tem esse arquivo, então o botão **Imprimir etiqueta + minuta** monta no servidor um PDF A4 único com a etiqueta e a minuta, com os mesmos textos e a mesma numeração da página de impressão do Melhor Envio e só com dados do próprio envio (o que faltar fica em branco; a data do aceite da LATAM é preenchida à mão). O link **Abrir no Melhor Envio** (pede o login da conta) fica como plano B.

A tela **Envios** (`/envios`) lista os envios da conta, com filtro por status, e os itens do carrinho aguardando pagamento. Por ela também se retoma um PIX gerado antes de fechar a aba, se gera ou imprime etiqueta e se cancela uma etiqueta paga ainda não postada. O estorno do cancelamento volta para a carteira em até 12 horas.

Pagar duas vezes os mesmos envios, por clique duplo ou nova tentativa, não cobra de novo.

### Testando sem gastar

Suba o servidor com o sandbox do Melhor Envio. Ele tem R$ 10.000,00 de saldo fictício, mas só simula Correios e Jadlog e não tem PIX:

```bash
MELHOR_ENVIO_ENV=sandbox npm run dev
```

No sandbox, a geração de etiqueta aceita o pedido ("Envio encaminhado para geração"), mas nunca conclui. Em 28/09/2026, nenhum pedido do sandbox foi gerado em mais de 3 horas, com remetente CNPJ ou CPF. O app mostra uma faixa roxa de "Ambiente de testes" enquanto roda no sandbox. Imprimir etiqueta só é possível em produção.

O script `node scripts/spike-sandbox.mjs` percorre o fluxo inteiro da API no sandbox e regrava as respostas usadas como fixtures nos testes.

## Venda do sistema

O botão "Gerar etiqueta" de uma venda no `/sistema` do site abre o app em `/?venda=<número>`, com a venda já carregada (se for preciso entrar com a senha, o número volta depois do login). O número também pode ser digitado no quadro "Venda do sistema".

- **O que vem da venda:** destinatário e endereço de entrega, a NF-e (número, chave, valor e XML), as caixas e o frete escolhido na venda. Contrato em `docs/LOJA-CONTRATO.md` do site, seção "Sistema ↔ Frete" (D-217, publicada no commit 8fb8cf0).
- **Origem:** Porto Alegre por padrão, e pode ser trocada na tela. O CEP de destino é o da entrega e fica travado.
- **Caixas:** montadas pelo peso bruto da nota, como no Vibe (base do Triband, altura pelo peso). O valor declarado é o valor da nota, dividido pelo peso das caixas.
- **Nota:** o XML entra como se tivesse sido importado, com as mesmas checagens (CEP, valor, protocolo de autorização e CNPJ do emitente). Sem XML, ou com CEP diferente do da entrega, a nota vai só pela chave.
- **Cotação:** sai sozinha. O frete escolhido na venda aparece marcado; se o preço mudou, a tela mostra os dois valores.
- **Etiqueta já registrada:** o quadro avisa, e contratar outra pede confirmação.
- **Simples remessa ao recebedor (D-302 do site):** quando a venda tem NF de simples remessa autorizada, o sistema manda `nota.tipo = "remessa"` e o recebedor (pessoa física) como destinatário. A etiqueta vai com a chave dessa nota e com o nome, o CPF e o endereço do recebedor, nunca com a nota de venda nem com o cliente. O quadro da venda e a revisão antes de pagar dizem qual nota vai ("NF de simples remessa nº X" ou "NF de venda nº Y") e mostram o destinatário com o CPF/CNPJ. Sem remessa, tudo como antes. A minuta e o PDF da página de documentos leem o próprio envio no Melhor Envio, então seguem a nota e o destinatário contratados. Teste local: `SISTEMA_API_URL=mock`, venda 1005.
- **CEP da nota diferente do cotado (bloco 125):** na etapa Documento, o botão "Recotar para o CEP da nota" cota de novo ali mesmo, mostra o frete cobrado do cliente ao lado do novo (mesmo serviço já marcado) e avisa "Diferença de R$ X a cargo da Dseg" quando o novo é maior. O pedido no Melhor Envio leva a etiqueta `Recotado … para …, cobrado …`, e o registro da venda (F2) leva o campo `recotacao`. Numa venda, a entrega em outro endereço não recota (bloco 128): com NF de simples remessa a etiqueta vai com ela; sem remessa, a tela pede para emitir a simples remessa (nome e CPF de quem recebe). Teste local: `SISTEMA_API_URL=mock`, venda 1006.
- **Venda com duas origens (bloco 161, D-323 do site):** a venda com dois envios mostra os dois (origem, itens, peso, serviço cotado, nota e etiqueta) e faz a etiqueta de um por vez, lendo só aquele envio (F1 com `?remessa=`). A nota de um envio nunca vai na etiqueta do outro (a tela e o servidor bloqueiam), a origem fica travada na do envio, o pedido leva a etiqueta `Envio <id>` e o registro (F2, "Atualizar" e rotina) leva `remessa`. O PDF da página de documentos aceita `?remessa=<id>` e devolve só aquele envio. Teste local: `SISTEMA_API_URL=mock`, vendas 1007 e 1008.
- **Volta para o sistema:** com a etiqueta gerada, o app registra na venda o id do envio, a transportadora, o serviço, o valor pago, o rastreio (com link) e a situação (gerada, postada ou cancelada). A tela Envios repete o registro quando o rastreio aparece, quando o envio é postado e quando a etiqueta é cancelada. Os dados saem do próprio Melhor Envio, pela marcação `Venda <número>` do envio. Se o sistema não responder, a etiqueta continua valendo e a tela mostra "Não registrado no sistema", com "Tentar de novo". Envio pago que já tem rastreio (a Azul Cargo dá o código no pagamento) conta como etiqueta gerada.
- **Etiqueta que falha na hora (bloco 166):** se a geração responde com erro, a tela continua conferindo o Melhor Envio e, se a etiqueta sair, imprime e registra na venda. Pedido pago com `generated_at` e sem rastreio conta como etiqueta gerada (tela, "Atualizar" e rotina). Registro que falha mostra "Registrar na venda" e "Imprimir etiqueta".
- **Sincronização no servidor:** o botão "Atualizar" da tela Envios e um cron da Vercel a cada 2 horas (`vercel.json`, rota `/api/cron/sistema`, protegida por `CRON_SECRET`) leem os 50 envios mais recentes da conta, acham a venda pela marcação `Venda <número>` (gravada em `options.tags` ao contratar) e mandam ao sistema só o que mudou (situação ou rastreio), comparando com as etiquetas que a venda já tem. Envio feito fora do app (sem a marcação; o Melhor Envio não deixa mudar as marcações de um envio já pago) tem a venda achada pela chave da NF-e, na rota F3 do sistema (`POST /notas/vendas`, até 50 chaves por vez); a marcação sempre tem prioridade. Não depende do aparelho. Cada rodada faz no máximo 50 chamadas ao sistema (limite dele: 60 por minuto) e para na hora se ele responder 429; o resto vai na próxima.
- **Etiqueta para a página de documentos do site:** `GET /api/vendas/{numero}/etiqueta.pdf` devolve, num PDF só, todas as etiquetas não canceladas da venda (com a minuta, na Azul e na LATAM); `GET /api/vendas/{numero}/etiqueta` devolve `{"pronta":true|false}` sem chamar o Melhor Envio (lê os registros da venda pela F1, com memória de 30 s). Servidor a servidor, com `x-api-key` = `SISTEMA_FRETE_KEY` (a mesma da F1, 32 caracteres ou mais). Erros `{"erro":{"codigo"}}`: 401 `CHAVE`, 404 `SEM_ETIQUETA` ou `VENDA_NAO_ENCONTRADA`, 409 `FRETE_SEM_ETIQUETA`, 503 `MELHOR_ENVIO_INDISPONIVEL` ou `SISTEMA_INDISPONIVEL`. O PDF é só leitura no Melhor Envio.
- **Testes locais sem o site:** `SISTEMA_API_URL=mock` responde a venda 1001 (com a NF-e fictícia de `src/lib/__fixtures__`) e as recusas do contrato nas vendas 1002 (sem nota), 1003 (não aprovada) e 1004 (FOB ou retirada).

## Como funciona

```
navegador  ──POST /api/quote──▶  route.ts  ──▶  lib/melhorEnvio.ts  ──▶  Melhor Envio
   ▲                                │                (server-only, token do .env)
   └── QuoteResult (ordenado) ◀─────┘  lib/normalize.ts
```

- O front envia `{ originId, destinationCep, volumes[], options }`; o CEP de origem é resolvido no servidor.
- `quantity` > 1 vira volumes repetidos no payload (`lib/payload.ts`).
- A API é chamada no modo `volumes`; se ela responder 422 pedindo `products`, o cliente refaz a chamada
  uma vez no modo `products` (plano B isolado em `buildProductsPayload`).
- A resposta é validada com Zod de forma tolerante (campos extras passam) e normalizada: usa
  `custom_price` / `custom_delivery_range`, ordena por preço e depois por prazo, e separa os serviços com `error`
  em "Indisponíveis".
- Timeout de 15 s na chamada externa; erros viram mensagens amigáveis e nunca expõem token ou headers.

## PWA

- Manifesto gerado por [src/app/manifest.ts](src/app/manifest.ts) (`/manifest.webmanifest`), ícones em `public/icons`.
- Service worker em [public/sw.js](public/sw.js): cache do app shell e dos assets estáticos, **nunca** de `/api/*`.
  Só é registrado em build de produção.
- Para testar instalação e offline: `npm run build && npm start` e use o Lighthouse ou o DevTools > Application.
