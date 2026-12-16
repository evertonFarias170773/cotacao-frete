# Mudanças do app de etiquetas

## 16/12/2026 — etiqueta com a NF de simples remessa (bloco 114; D-302 e D-303 do site)

- Com `nota.tipo = "remessa"` na F1, a etiqueta usa a chave e o número da simples remessa e o recebedor (nome, CPF, telefone, endereço) como destinatário. Sem remessa, nada muda.
- O quadro "Venda do sistema" e a revisão antes de pagar mostram "NF de simples remessa nº X" ou "NF de venda nº Y" e o destinatário com o CPF/CNPJ.
- A minuta da Azul e da LATAM e o PDF da página de documentos já leem o envio do Melhor Envio: seguem a nota contratada.
- Venda fictícia 1005 no modo `mock`, para teste local.
