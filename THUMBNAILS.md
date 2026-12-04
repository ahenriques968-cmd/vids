# Thumbnails no Wasabi

No admin do Videos, cada vídeo tem **Gerar thumbnail** / **Regenerar thumbnail**. O botão **Gerar thumbnails em falta** processa os vídeos ativos que ainda não têm uma capa salva no Wasabi, um de cada vez. Mantenha a página aberta até concluir. Falhas são contabilizadas e os restantes vídeos continuam; pode tentar novamente os que falharam.

O navegador do administrador captura o frame aos **3 segundos**, recorta em 480 × 270 e envia um pequeno JPEG ao servidor autenticado. Em clipes com menos de três segundos, usa um frame próximo do final. O vídeo precisa ser reproduzível pelo navegador. Não é necessário instalar FFmpeg no Render.

Fontes do Wasabi usam `/api/admin/videos/:id/thumbnail-source`, uma rota protegida pela mesma sessão do admin. O servidor usa as suas próprias credenciais para ler somente o objeto cadastrado, transmite o vídeo em streaming com suporte a intervalos e encerra a leitura se o navegador cancelar. Assim, a captura não depende dos cabeçalhos CORS nem de uma URL assinada antiga no navegador. URLs cadastradas que apontam ao endpoint e bucket configurados também são reconhecidas. Uma consulta de metadados identifica arquivo ausente ou acesso recusado antes da captura; esses problemas não são tratados como se fossem apenas CORS.

Fontes públicas externas mantêm a leitura direta e precisam permitir CORS. O servidor não aceita URLs ou chaves arbitrárias fornecidas na requisição e não atua como proxy para servidores externos. Veja [CORS no navegador](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) e [leitura parcial no S3](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html).

A consulta inicial `/api/admin/me` responde com `user: null` quando não há cookie de sessão, para abrir o formulário de login sem um 401 esperado. Sessões inválidas ou expiradas continuam sem autorização para ler ou salvar vídeos. Se uma sessão expirar durante o lote, ele para e solicita novo login.

O servidor valida formato, dimensões e tamanho máximo de 512 KB, verifica se a fonte do vídeo continua a mesma e grava em `thumbnails/` no bucket já configurado. Os nomes contêm uma impressão da identidade/fonte do vídeo, instante solicitado, data de geração e hash do JPEG. Essa associação é reconhecida automaticamente no catálogo e no admin, inclusive depois de um restart ou novo deploy. Não depende de um arquivo local do Render nem de uma nova coluna no Supabase.

A chave Wasabi do servidor precisa de `s3:PutObject` e `s3:GetObject` nos objetos de `thumbnails/`, e `s3:ListBucket` para consultar esse prefixo. O índice é compartilhado e fica em cache por dois minutos; URLs de leitura são assinadas. Nenhuma ACL pública ou política do bucket é alterada.

Regenerações recebem uma URL nova. Trocar a fonte do vídeo invalida a associação anterior; renomear o título não invalida a imagem. As versões anteriores permanecem no bucket. As capas locais antigas continuam disponíveis como alternativa para vídeos sem capa no Wasabi.

Visitantes carregam a imagem pronta, com cache, sem gerar ou enviar frames ao Wasabi. A lista do admin também não baixa vídeos para preencher as capas ausentes. O upload invalida o cache do catálogo no servidor; clientes que já guardaram a resposta pública podem levar até 60 segundos para atualizar a capa.

```powershell
npm run test:thumbnails
npm run test:performance
```

`scripts/thumbnail-browser.mjs` verifica captura real aos 3 segundos com um vídeo sintético, fonte privada pela rota autenticada, compatibilidade com fonte pública, vínculo após restart, recarregamento só por imagem, falha parcial do lote e sessão expirada. `scripts/thumbnail-source.test.mjs` verifica autenticação, intervalos, cancelamento, timeout e mensagens sem expor URLs ou assinaturas. Os testes não acessam o Wasabi, o banco ou vídeos de clientes em produção.
