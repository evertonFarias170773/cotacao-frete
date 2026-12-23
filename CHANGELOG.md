# Mudanças do app de etiquetas

## 23/12/2026 — etiqueta que a transportadora "recusou" mas saiu: a tela e a rotina se corrigem sozinhas (bloco 166)

- Na geração, uma resposta de recusa (ou sem o pedido) deixava a tela parada no erro: ela não conferia mais o Melhor Envio, não mostrava o botão de imprimir e não registrava na venda, mesmo quando a etiqueta saía. Agora a tela continua conferindo por 2 minutos ("Conferindo no Melhor Envio se a etiqueta saiu mesmo assim…"); se a etiqueta aparecer, mostra "Pronta", o botão de imprimir e registra na venda. Depois do tempo, há "Conferir de novo".
- Pedido pago com `generated_at` preenchido e status ainda "released", sem rastreio (como a Buslog pode ficar), conta como etiqueta gerada: entra no registro da tela, no botão "Atualizar" e na rotina de 2 h. Antes a tela dizia "Pronta" e não registrava nada.
- Registro que falha: o aviso diz em destaque "A etiqueta NÃO foi registrada na venda N do sistema", lembra que a etiqueta já está paga e oferece "Registrar na venda" e "Imprimir etiqueta", sem comprar outra.

## 23/12/2026 — venda com duas origens: uma etiqueta por envio (bloco 161; D-323 do site)

- Venda com dois envios (ingressos de Santa Cruz do Sul, pulseiras de Porto Alegre): o quadro "Venda do sistema" lista os dois, cada um com origem e CEP, itens, peso, volumes, serviço cotado, nota e situação da etiqueta. O usuário escolhe um por vez ("Fazer a etiqueta deste envio"); "Trocar de envio" volta à lista, lida de novo.
- O envio escolhido é lido com `?remessa=<id>` na F1: a cotação usa só a origem (travada), os volumes, o peso, o valor da nota, a chave e o frete daquele envio. Envio sem nota autorizada aparece com o aviso e o botão desligado.
- A nota de um envio nunca vai na etiqueta do outro: a etapa Documento bloqueia com "Esta nota é do Envio X: não pode ir na etiqueta do Envio Y". O servidor confere de novo com o sistema antes de montar o carrinho (nota do envio, origem certa, sem declaração de conteúdo).
- O pedido no Melhor Envio leva a etiqueta `Envio <id>` além de `Venda N`. Pagar, gerar, imprimir (com minuta), cancelar e recotar são por pedido, então cada envio segue separado; a pergunta "já tem etiqueta" olha só as do envio na tela.
- Registro (F2): a etiqueta vai com o campo `remessa` do envio. O botão "Atualizar" e a rotina de 2 h também: pela etiqueta do pedido ou, nos envios feitos fora do app, pelo `remessa` que a F3 devolve. A tela Envios mostra "venda N · envio porto alegre".
- PDF da página de documentos com `?remessa=<id>`: só a etiqueta e a minuta daquele envio; sem etiqueta nele, "aguardando". Numa venda de uma origem só, o PDF sai quando o único envio dela é o pedido; senão, "aguardando" (a página do Vibe pede só Porto Alegre e nunca recebe nada de Santa Cruz do Sul).
- Venda de uma origem: tudo como antes (sem lista, sem `remessa`). Simples remessa: cada envio usa a sua, com a regra dos blocos 114 e 128.
- Vendas fictícias 1007 (duas origens com nota) e 1008 (Santa Cruz do Sul ainda sem nota) no modo `mock`.

## 17/12/2026 — entrega em outro endereço pede simples remessa, não recotação (bloco 128, adendo ao 125)

- Venda com NF de simples remessa: a etiqueta usa a remessa, cujo CEP é o da entrega (bloco 114). O botão de recotar não aparece. Se outra nota for escolhida, a tela diz que a venda tem a remessa e oferece "Usar a NF de simples remessa nº X".
- Venda cuja nota de venda é de outro CEP que o da entrega, sem remessa emitida: no lugar do botão de recotar aparece "A entrega é em outro endereço: emita a nota de simples remessa (precisa do nome e CPF de quem recebe)." O quadro da venda diz o mesmo.
- A recotação do bloco 125 fica para a cotação sem venda (manual ou Vibe) e para a venda em que a nota é do endereço de entrega mas a cotação foi para outro CEP.

## 17/12/2026 — CEP da nota diferente do CEP cotado: recotar no próprio "Contratar envio" (bloco 125)

- A trava continua: a etiqueta sai para o CEP da nota. Abaixo do aviso, o botão "Recotar para o CEP da nota (CEP)" refaz a cotação com a mesma origem, os mesmos volumes e as mesmas opções, sem sair da janela.
- Lado a lado: frete cobrado do cliente (o da venda; sem venda, o da cotação original) × frete novo. A mesma transportadora e serviço vem marcada quando ainda atende; se não atende, a tela diz isso (com o motivo do Melhor Envio) e mostra as outras.
- Frete novo maior: aviso amarelo "Diferença de R$ X a cargo da Dseg", e o Continuar segue liberado. Menor ou igual: só informa.
- Registro: o pedido no Melhor Envio leva a etiqueta `Recotado <CEP cotado> para <CEP da nota>, cobrado <valor>`; o frete contratado é o preço do próprio pedido. Ao registrar a etiqueta na venda (F2), o app manda o campo novo `recotacao` (`cepCotado`, `cepNota`, `freteCobradoCentavos`, `freteContratadoCentavos`, `diferencaCentavos`). O site ainda ignora campos que não conhece: falta o lado dele para guardar e mostrar.
- Venda do sistema com o XML de outro CEP: antes ia só pela chave para o endereço de entrega da venda; agora abre no XML com a trava e o botão de recotar (a opção "Só a chave" continua disponível).
- Nota, cobrança e dados do cliente não mudam. O antigo "Refazer a cotação com a nota" (só do Vibe, que fechava a janela) saiu.
- Venda fictícia 1006 no modo `mock` (entrega 13189-106, nota 01018-020), para teste local.

## 16/12/2026 — etiqueta com a NF de simples remessa (bloco 114; D-302 e D-303 do site)

- Com `nota.tipo = "remessa"` na F1, a etiqueta usa a chave e o número da simples remessa e o recebedor (nome, CPF, telefone, endereço) como destinatário. Sem remessa, nada muda.
- O quadro "Venda do sistema" e a revisão antes de pagar mostram "NF de simples remessa nº X" ou "NF de venda nº Y" e o destinatário com o CPF/CNPJ.
- A minuta da Azul e da LATAM e o PDF da página de documentos já leem o envio do Melhor Envio: seguem a nota contratada.
- Venda fictícia 1005 no modo `mock`, para teste local.
