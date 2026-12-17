# Mudanças do app de etiquetas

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
