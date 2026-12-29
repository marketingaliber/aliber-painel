# Aliber Painel

Painel de vendas e faturamento da Aliber Informática / Sistemas para clientes do PDV+ ("Aliber Sistema").
Electron + Node puro (ESM); tela em `panel/` é HTML/CSS/JS sem build. O dono do projeto não programa:
explique em português simples, com passo a passo, e entregue sempre o resultado pronto.

## Regra do fornecedor do PDV+ (não negociável)
- NUNCA gravar no banco do PDV+ (navi_db.db, SQLite). `core/leitura.js` copia o .db + -wal para a pasta
  temporária e lê a CÓPIA com node:sqlite (Electron 39). O original nunca é aberto.

## Onde fica cada coisa
- `core/leitura.js` acha o banco (`caminhoBanco`, `procurarBancos` iguais ao Aliber Print), `marca` (tamanho+data
  do .db e do -wal), `lerDoBanco` (colunas por PRAGMA). Regras iguais ao Faturador/Financeiro: venda válida =
  finalizada, não cancelada, não apagada; sem itens = recebimento de crediário; troco sai do dinheiro;
  faturada = nota autorizada em produção (contingência/pendente conta, com aviso). Formas: 0 Dinheiro,
  1 Crédito, 2 Crediário, 3 Pix, 4 Débito, 5-7 sem nome no banco (nome em Configurações > `nomesFormas`).
- `core/servico.js` confere a `marca` a cada `intervaloS` (20 s) e só relê quando muda; `versao` sobe a cada leitura.
- `core/servidor.js` HTTP na porta 8790 (8787 = Aliber PDV, 9100-9199 = Aliber Print, 7070 = AnyDesk; se ocupada
  tenta até +9), em 0.0.0.0. 127.0.0.1 = tudo. Rede = só com `acessoRede` + senha (PBKDF2) → cookie de sessão
  90 dias (`sessoes.json`, só hash). Configurações/técnico NUNCA pela rede. POST exige cabeçalho `X-Aliber: 1`.
  `/api/dados?ini&fim` manda só as vendas do período; a tela faz as contas.
- `panel/painel.js` tela: pergunta `/api/estado` a cada 15 s e recarrega quando `versao` muda. Backup antigo
  (última venda > 2 dias) conta os períodos a partir da última venda.
- `app/main.js` bandeja, janela (fechar = esconder), abre com o Windows (`--escondido`), troca de versão.
- `core/tecnico.js` / `core/versoes.js` / `core/marca.json` iguais ao Aliber Etiquetas (mesma senha do técnico).
- Dados em %APPDATA%\Aliber Painel (config.json, sessoes.json). Nunca apagar.

## Testar (Linux)
`node testes/rodar.js` (banco falso em WAL, venda nova, rede com senha, tela no Playwright; fotos em /tmp/painel-*.png).

## Publicar versão
1. Aumentar `version` no package.json, criar `ferramentas/NOTAS-X.Y.Z.md`, commit e push na main.
2. Disparar o workflow (monta o instalador num Windows do GitHub e cria a release vX.Y.Z):
   `gh api -X POST repos/marketingaliber/aliber-painel/actions/workflows/publicar.yml/dispatches -f ref=main -f 'inputs[versao]=X.Y.Z'`
   ou o dono clica em Actions > Publicar versão > Run workflow.
   (No Linux da sessão o wine 9 quebra com "free(): invalid pointer" mesmo com TMPDIR: por isso o build é no GitHub.)

## Painel online (1.1.0) — Supabase `aliber-painel` (xxtixolgcabdrbkzrzqu, sa-east-1) + GitHub Pages (`docs/`)
- Esquema em `supabase/esquema.sql`: lojas (token_hash = sha256 do código ALB-... em maiúsculas), acessos (login x loja),
  admins (Aliber), vendas (1 linha por venda, `pags`/`prods` em jsonb). RLS: só SELECT (cliente = lojas dele; admin = tudo).
  Gravação só por funções: `receber_vendas(p_codigo, p)` (anon; o código é a credencial; janela = ano atual + anterior;
  removidas viram `apagada`), `criar_loja`, `novo_codigo_loja`, `editar_loja`, `resumo_lojas`, `tem_admin`.
  Ainda NÃO apaga do banco as vendas mais velhas que a janela (o SQL com delete pede confirmação do dono no MCP).
- Edge Function `contas` (`supabase/functions/contas/index.ts`, verify_jwt false, faz a própria checagem): primeiro_acesso
  (só sem admin + senha do técnico PBKDF2 igual ao marca.json), acessos, admins, trocar senha, excluir loja (cascade).
- `core/nuvem.js`: depois de cada leitura manda o que mudou (impressão digital por venda em nuvem-estado.json, lotes de 500,
  progresso salvo por lote), sinal de vida a cada 5 min, espera crescente sem internet (até 5 min). Chave pública
  (sb_publishable) no código: só serve para chamar receber_vendas e ler o que a RLS deixa.
- 1.2.0: card "Painel online" independente do Salvar geral (`POST /api/nuvem/ligar` grava só nuvemCodigo/nuvemAtiva e envia;
  antes um erro em outra parte das Configurações impedia ligar e a tela ficava "Desligado"). `receber_vendas` devolve
  `loja`/`nome` → `nuvem-estado.json` guarda `lojaId` → link do celular `PAINEL_ONLINE#loja=<id>` + QR (`panel/qrcode.js`,
  qrcode-generator MIT) + WhatsApp. Ícones: `POST /api/atalho` → gancho `criarAtalho` (main.js: .lnk do app com
  shell.writeShortcutLink; .url do painel online com o ícone do exe). Online tem manifest (Adicionar à tela inicial).
- Ícone (1.2.1): `ferramentas/gerar-icone.py` (A vermelho #e02426 da logo sobre 4 quadrados pretos, fundo #4c4e5c) gera build/icon.ico, build/icon.png, app/assets/icon.png, panel/icone.png, online/icone-192/512.png.
- Tela online = `panel/painel.js` + `online/online.js` (define `window.FONTE` e as telas de login/lojas/acessos).
  `node ferramentas/montar-online.mjs` gera `docs/` (rodar e commitar a cada mudança da tela). supabase-js empacotado.
- Testes: `node testes/nuvem.js` (envio com Supabase falso), `node testes/online.js` (tela online com Supabase simulado no
  Playwright). A sessão não alcança *.supabase.co nem CDNs: para testar o servidor de verdade usar o pg_net pelo MCP
  (`net.http_post` e ler `net._http_response`).
