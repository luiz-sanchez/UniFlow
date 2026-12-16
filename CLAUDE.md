# UniFlow — memória do projeto (para o Claude Code)

Este arquivo é lido automaticamente a cada sessão. Ele guarda o que **não dá pra
descobrir lendo o código**: como trabalhar com o usuário, armadilhas já
resolvidas, decisões tomadas e o estado do projeto. Atualize-o quando algo
importante mudar. Documentação técnica longa: `docs/` (comece por
`docs/ARQUITETURA.md`) e `README.md`.

## Quem e como trabalhar
- Dono: **Luiz Sanchez** (`luiz.sanchez@colegioser.com`), Super Admin, equipe de TI do
  Colégio SER / UniFECAF. Fala **português do Brasil** — responda sempre em português.
- Prefere resultado rápido e verificado. Já reclamou de demora e de ter que testar tudo
  à mão: **teste você mesmo** (testes locais abaixo) antes de pedir pra ele conferir, e
  diga sempre "feche e reabra a aba" depois de um deploy (PWA/service worker guarda a versão antiga).
- Peça confirmação antes de ações que escrevem em sistemas externos de produção (GLPI,
  e-mail em massa) — ele já autorizou algumas explicitamente (solucionar duplicatas).
- Nunca extraia credenciais de sites de terceiros. Não consigo logar no app (login Google):
  testo com tokens JWT assinados localmente contra o Worker local.

## Produção
- App: https://uniflow.serfecaf.workers.dev (Cloudflare Workers + D1 + assets do Vite). Repo: `luiz-sanchez/UniFlow` (antes `lhdesigner22/UniFlow`), branch `main`.
- **Plano Workers FREE**: 50 subrequests por execução (cada consulta ao D1 conta!), ~10 ms de CPU,
  5 crons por conta (todos usados), Browser Rendering 10 min/dia. Isso moldou o código (lotes, `db.batch`, filas por cron).
- **Limite de 100 mil chamadas/dia estourou** em 1–3/nov/2026 (app fora do ar até 21h de Brasília). Suspeita: laço de reconexão do
  tempo real (`services/live.js`, já travado: espera só zera após 1 min conectado, mínimo 5 s, recarga geral no máx. a cada 5 min).
  Também em out/2026: sininho só reage a boards/approvals/purchase-requests; logs (observability) em 20%. Medir: `wrangler tail --format json`.
  **Estourou de novo em 04/11/2026 (conta nova)** — causa CONFIRMADA: laço de "sair". Token inválido (JWT_SECRET trocado na migração) → 401 →
  app faz logout → `POST /api/audit/logout` → 401 → logout de novo (~3/s por aba). Corrigido no servidor (`worker.js`: "sair" sem sessão
  válida responde 200, sem auditoria) e no app (`authStore.logout`/`api.js`). Regra: **nenhuma rota chamada pelo próprio logout/401 pode
  responder 401**; e trocar JWT_SECRET derruba todo mundo de uma vez — publique a correção ANTES de uma troca dessas.
  **Disjuntor** (`client/src/services/circuitBreaker.js`): a aba para de chamar a API com >200 chamadas ou >20 falhas por minuto.
  Estudo de uso/limites: skill **`/saude-cloudflare`** (scripts de resumo do tráfego e do D1 em `.claude/skills/saude-cloudflare/scripts`).
- Banco D1 chama `uniflow` (id `b87e55dd…`). Conta Cloudflare correta: **helpdesk.ti@fecaf.com.br** (account `fc23b9ee…`), desde 04/11/2026.
  **Migração de conta (nov/2026)**: saiu da luiz.sanchez (account `8c6d…`, hoje `serfecaf-antigo.workers.dev`, sem crons — apagar o Worker e o D1
  antigos depois de uns dias). O subdomínio `serfecaf` passou para a conta nova, então o endereço continua o mesmo. Google (login OAuth `…4ur5v531…`,
  Gmail `…nj8kr804…`, conta de serviço) no projeto 320230369357 da helpdesk.ti; página `/privacidade` exigida pelo Google. **Chave do Cofre nova**
  (a antiga nunca foi guardada fora do Worker) — cópia em `Documentos\UniFlow-backups\VAULT_ENCRYPTION_KEY-nova.txt`; GUARDAR num cofre.
  **E-mail parado 04–18/11/2026**: o token OAuth do Gmail (GMAIL_REFRESH_TOKEN) parou de valer na migração e o `flushOutbox`
  desistia SEM marcar erro → ~230 e-mails "Na fila" por 2 semanas sem ninguém ver (0073 os expirou, decisão do Luiz). Agora o envio usa a
  **conta de serviço com `gmail.send`** (delegação no Google Admin, mesmo Client ID do Chat/Drive) e o OAuth é plano B; falha fica no
  `error` da fila, em `app_settings.email_send_status` e vira aviso no sininho dos Super Admins (1/dia). Teste: `email-send-e2e.mjs`.
  Importar backup no D1: linhas > ~100 KB dão SQLITE_TOOBIG → dividir em INSERT com '' + `UPDATE col = col || 'pedaço'`.
  `wrangler login` com o navegador na conta errada: autorizar em ~2 min (senão expira) ou usar janela anônima.
  Em 19/11/2026 trocou sozinho para **orcamento.carreiras@fecaf.com.br** (o navegador do PC está logado nela e autoriza na hora):
  `npx wrangler logout` + `npx wrangler login --browser=false` e o Luiz cola o link numa janela anônima.

### Deploy (sempre nesta ordem)
**`npm run release`** faz tudo abaixo com checagens (conta, git limpo, backup + migração, build, deploy, confere produção).
**`npm run backup`**: export do D1 para `Documentos\UniFlow-backups` (fora do repo, 12 mais novos). Passo a passo manual:
```bash
npx wrangler whoami                         # CONFERIR a conta (já trocou sozinha pra outras contas 2x!)
npx wrangler d1 migrations apply uniflow --remote   # migração ANTES do deploy
npm run build                               # na raiz: gera client/dist
npx wrangler deploy
```
- Erro **7403** ("conta não autorizada") = wrangler logado na conta errada → `npx wrangler logout`, fechar a sessão
  do Cloudflare no navegador (ou aba anônima) e `npx wrangler login` com a conta certa. Às vezes é passageiro: tentar de novo.
- Migrações em `migrations/NNNN_*.sql` (hoje até 0087). Seeds com **dados sensíveis NÃO entram no repo** (ex: senhas de Wi-Fi das VLANs).
- Secrets (nunca no código): `JWT_SECRET`, `GLPI_APP_TOKEN`, `GLPI_USER_TOKEN`, `GOOGLE_SA_*`, `VAULT_ENCRYPTION_KEY`, Gmail/Resend etc. Variáveis públicas em `wrangler.jsonc`.

## Teste local (sem login Google)
`server/test-e2e/` tem os testes de ponta a ponta + GLPI de mentira. Veja `server/test-e2e/README.md`.
Resumo: `wrangler dev -c server/test-e2e/wrangler.test.jsonc --local --persist-to <dir> --var JWT_SECRET:testsecret`,
tokens JWT assinados com `testsecret` (payload `{id,name,email,tv:0}`), usuários inseridos direto no D1 local.
No navegador do app: `localStorage.setItem('token', ...)` em `127.0.0.1`. **Reinicie o `wrangler dev` depois de mudar código** (nem sempre recarrega).
- **Se o `wrangler dev`/`d1 --local` quebrar** com "access violation" (aconteceu em out/2026 no Windows 11 Insider 26300, qualquer
  versão do wrangler): `cd server && node test-e2e/node-server.mjs` roda o mesmo worker.js no Node com D1 em SQLite (memória,
  migrações + seeds) na porta 8799 — as suítes rodam igual. Sem tempo real nem arquivos estáticos.
- **`cd server && npm test`** (`test-e2e/run-all.mjs`) sobe o node-server e roda tudo abaixo na ordem certa — é o que o **GitHub Actions**
  roda a cada push (`.github/workflows/e2e.yml`, sem secrets, sem produção). Suíte nova = incluir em `GROUPS` do `run-all.mjs`.
  `secrets` precisa de `RATE_LIMIT=1` (limitador de mentira); `POST /__mock/sql` no node-server prepara/confere o banco.
- Suítes: `roles`, `dept`, `developments`, `lab-incidents`, `printer-supplies`, `success-cases`, `dept-modules`, `labels`, `machine-standards`, `kudos`, `audit`, `security`, `download-ticket` (nesta ordem: o `security` força novo login do analista e
  invalida o token tv:0 dele; o `download-ticket` faz o mesmo com o colaborador). `xlsx` conta linhas — rode em banco limpo (servidor recém-subido); passe uma pasta como argumento pra
  salvar os .xlsx e abrir no Excel. `entity` precisa do `mock-glpi.mjs`; `loan-replies` precisa de `MOCK_GMAIL=1`.
- **Exportações são XLSX montado no navegador** (`client/src/utils/xlsxExport.js` + `exports.js`, ExcelJS por import dinâmico, fora do
  pré-cache do PWA); o servidor só devolve `/export?format=json` (gerar no Worker estouraria os 10 ms de CPU). O CSV antigo ainda responde.

## Armadilhas do ambiente (Windows)
- Shell Bash do Claude: **evite `node -e`/heredocs com crases e `${}`** e `sed` com texto complexo — grave scripts Node em arquivo e rode,
  ou use a ferramenta de edição. Barras invertidas (`\d`, `\-`) se perdem em heredoc→JS: regex só pela ferramenta de edição.
  Python 3.15 em `/c/Python315/python` (o `python3` do PATH é um stub da Store); python-pptx instalado. Sem LibreOffice: renderizar .pptx pelo PowerPoint via COM (PowerShell).
- `npm audit fix` no `server/` sobe o wrangler — não use; atualize só o pacote necessário (ex: `npm install hono@x`).
- `cd` no Bash persiste entre comandos e muda o diretório de trabalho — use caminhos absolutos ou `cd` explícito.
- `wrangler d1 execute --command` com várias linhas falha em silêncio → use `--file`.
- `wrangler tail --format json` (o `pretty` esconde `console.log`).
- Esbuild: `keep_names:false` em `wrangler.jsonc` (senão `page.evaluate` do Browser Rendering quebra com `__name`).

## Arquitetura em 1 minuto
- `server/src/worker.js`: monta tudo. Middlewares em ordem: db → **portão de acesso por cargo** (carrega `c.get('access')`, bloqueia
  módulo sem permissão/só-leitura, trava do Auditor) → **broadcast em tempo real** → rotas `/api/*`. `scheduled()` roda os crons.
- Crons (`wrangler.jsonc`): `* * * * *` Backlog + filas GLPI (`processGlpiQueues`); `*/15` SLA, resumos, sync de Eventos, e-mails;
  `5,20,35,50` cache de técnicos; `10,25,40,55` Total de Chamados; `0 12 * * SUN` grade de salas (Browser Rendering).
- Frontend `client/src`: React+Vite, estilos em CSS Modules, estado com zustand (`store/`), `services/api.js` (axios; manda
  `X-Client-Id` e `X-Department-View`), `hooks/useLiveRefresh.js`.

## Segurança (revisão de out/2026) — decisões do Luiz
- **Login só pelo Google**, domínios fixos no código: `colegioser.com`, `fecaf.com.br`, `pro.fecaf.com.br` (`ALLOWED_LOGIN_DOMAINS`
  em `routes/auth.js`; o secret `ALLOWED_DOMAIN` não é mais lido) + `email_verified`. `/login` e `/register` respondem 410.
- Sessão revogável: o portão do worker.js (e o `auth` nos recursos que ele pula) compara `tv` do token com `users.token_version`
  e barra usuário excluído — "Forçar novo login" corta na hora.
- **CSP sem script inline**: `client/public/_headers` (estáticos) + middleware no worker.js (API). Script novo no `index.html` vai
  em arquivo de `public/`. Domínio externo novo (fetch, iframe, fonte) precisa entrar na CSP do `_headers`.
- Links digitados viram `<a href>`: validar no servidor (`lib/safeUrl.js`: `normalizeLink`, ou `isScriptLink` no Cofre) e no front
  (`utils/safeHref.js`). CSV exportado usa `lib/csv.js` (neutraliza fórmula). Portão do KB: com id na rota vale a categoria do artigo.
- Downloads de anexo: **ticket de 60s** em `?ticket=` (`lib/requestToken.js`, `POST /api/auth/download-ticket`, preso ao caminho, só GET);
  `?token=` com o token de login NÃO é mais aceito (out/2026).
- **Limite de tentativas** (`lib/rateLimit.js`, `ratelimits` no wrangler.jsonc): login 60/min por IP (a escola sai por um IP só),
  ver/copiar senha (Cofre/VLANs) e ticket de download 30/min por pessoa → 429. Não é na API toda (o tempo real faz muita leitura).
  O workers.dev não tem zona, então as regras de rate limit do painel (WAF) não servem — por isso é no código.
- **O que foi aprovado não muda** (04/12/2026, achado da revisão de segurança geral): depois da 1ª decisão de aprovador, Compras
  trava item/descrição/quantidade/valor/link (409; chamado, local, observação, mês seguem editáveis; vale até pro Super Admin) e
  Aprovações não trocam/removem o anexo. Teste: `approval-lock-e2e.mjs`.
- Pendente (não feito): `react-router` 7 (corrige o redirecionamento aberto do audit) / `vite` 8. Avisos "altos" do `npm audit` no servidor vêm do `@cloudflare/puppeteer` (pacotes Node que não rodam no Worker).

## Permissões (cargos × departamentos) — decisões do Luiz
- **Cargos configuráveis** (tabela `roles`, Admin → aba Cargos): por módulo `none|view|edit` + escopo `all|department`.
  Módulos em `server/src/lib/permissions.js` (`MODULES`): boards, agenda, metrics, team, tickets, kb, gestao, approvals,
  purchases, printers, **supplies**, loans, companies, incidents, teacher, inventory, **vault, vlans, security**. **Estoque de insumos = módulo `supplies`** (02/12/2026, migração 0077, pedido do Luiz: o responsável administra, colaboradores e analistas só trocam): portão na rota `printerSupplies.js` (fora do `RESOURCE_MODULE`); ver = consultar + registrar TROCA, editar = entrada/ajuste/transferência/cadastro/ordem; cargo novo **Responsável de Impressoras** (`role-impressoras` = Analista + printers/supplies edit); Super Admin e Gestor editam, Professor none, resto view; depto com printers none ganhou supplies none; `GET /printer-supplies/printers` lista as impressoras pra troca (quem não vê Impressoras). **Cofre e VLANs pelo cargo** (18/11/2026, pedido do Luiz: "configurar os cargos a enxergar todas as telas"): portão na própria rota (`secretGate` em `routes/vault.js`, fora do `RESOURCE_MODULE`); ver = consultar/copiar senha, editar = cadastrar; a lista pessoal `vault_access` continua e dá "editar" nos dois (vence o teto do departamento, `EXISTS` no `loadAccess`); Auditor = none (só pela lista); Admin continua só Super Admin. Teste: `secret-roles-e2e.mjs`. **Módulo novo = migração que dá o nível dele aos cargos existentes**
  (`json_set` em `roles.permissions`, ver 0054) — sem isso ninguém além do Super Admin enxerga. Cargos iniciais: Super Admin, Gestor, Analista, Colaborador, Auditor.
  Quem já existia virou Analista (mesmo acesso de antes); **quem entra novo recebe o cargo padrão** (Admin → Cargos → 🚪
  "Tornar este o cargo padrão"; `app_settings.default_role_id`, nunca Super Admin/Auditor; gravado em `users.role_id` no 1º login
  em `auth.js` — mudar o padrão não mexe em quem já existe). Sem departamento = só vê o "Geral".
- **O que cada departamento enxerga** (Admin → Departamentos → "👁 O que aparece", `departments.module_limits`): TETO por módulo
  (`none`/`view`; ausente = conforme o cargo) aplicado em `loadAccess` — vale o menor entre cargo e departamento, nunca amplia.
  Super Admin/Auditor não são afetados. Teste: `dept-modules-e2e.mjs` (o node-server tem login Google de mentira: `/__mock/google-token`).
- `users.system_role` (`super_admin|auditor|user`) continua mandando no código antigo (51 checagens); o cargo define o system_role. Super Admin/Auditor
  sempre valem mais que a tabela (ninguém se tranca fora). Nunca deixar o sistema sem Super Admin.
- **Departamentos separam o conteúdo** (`department_id` nas tabelas; NULL = "Geral", todos veem). Uma pessoa = um departamento, independentes.
  Helpers em `permissions.js`: `accessOf`, `departmentFilter`, `departmentForCreate/Update`, `canSeeDepartment`, `canModifyDepartment`.
  Fora da separação (de propósito): quadros/cartões (dono+membros), aprovações (participantes), Cofre/VLANs (cargo ou lista própria `vault_access`).
  Compras: participante (quem pediu/aprovador) sempre enxerga. Time (Desempenho/Jornada): departamento vem da pessoa.
- Quem tem escopo `all` usa **"Ver como departamento"** (Topbar → header `X-Department-View`): só estreita listas, nunca amplia acesso.
- **Busca por entidade** (09/11/2026): Backlog e Total baixam só as entidades configuradas nos departamentos (`changeActiveEntities`
  recursivo, uma sessão por busca); se falhar, voltam à busca completa (log "[glpi] busca por entidade falhou"). Teto: search 40 págs,
  Ticket_User 30 págs, aviso no log acima de 80%.
- **Chamados por entidade do GLPI**: `departments.glpi_entity_name` (TI = "SERVICE DESK"); resumos por entidade em `glpi_backlog_snapshot`/
  `glpi_total_*` com id `entity:<nome>`; `lib/glpiEntities.js`. Departamento sem entidade não vê chamados.
  Dashboard do Backlog por entidade: os status 10/13–17 (Compras, Manutenção, RH, Desligamento, Inventário, Eventos) são **filas do TI** —
  os cartões delas só aparecem no SERVICE DESK (ou se a fila tiver chamado). Todo departamento tem "Alta prioridade", "Parados há +30
  dias" e o gráfico **por categoria** (campo 7 do GLPI, só na busca do Backlog — o Total não traz categoria pra não estourar 2 MB).
  **Técnicos ocultos** nos gráficos "por técnico" (Total e Backlog): botão "👁 Técnicos" (só Super Admin), por entidade, em
  `app_settings.glpi_hidden_techs`; some do gráfico e do filtro, mas os chamados continuam nos totais e na tabela.

## GLPI
- Eventos (status 17 "Eventos") → Agenda (`lib/glpiSync.js`, parsers em `glpiParser.js`). Importa em **lotes** (≤30 por rodada; flag
  `glpi_import_pending` faz o cron de 1 min continuar). Departamento dos eventos importados: `app_settings.glpi_department_id`.
- **Duplicatas** (`glpiDuplicates.js`, `glpiDuplicateSolver.js`): mesmo título normalizado ("Nova Reserva -", "(…)", "- Feriado" ignorados) +
  mesma data + **horários que se sobrepõem**; **a sala NÃO conta** (feriado chega com 1 chamado por sala). Fica o menor número; os outros são
  solucionados no GLPI ("Chamado duplicado. Tratado no chamado #X") e saem da Agenda; salas somadas na descrição do que fica.
  Novos repetidos nem viram evento (`glpi_duplicate_tickets`). Botões em Admin → GLPI; opção permanente `glpi_dup_auto`
  (desligada por padrão). "Solucionar retroativos": eventos que já passaram.
  **16/12/2026**: "Re:/RES:/ENC:/Fwd:/TR:" no começo do título também são ignorados (resposta de e-mail virava chamado novo e escapava —
  #20150 × #20757 jaleco). Aviso "Uma reserva foi alterada" traz o valor ANTIGO entre parênteses no fim da linha: o parser tira da sala e o
  `glpiSync` usa o assunto do chamado quando o título é "<assunto> (…)". Reservas DIFERENTES no sistema (outro `view_entry.php?id=`) que foram
  criadas iguais e depois mudadas de data (#21192/#21251, #21322/#21328) NÃO são duplicata — decisão do solicitante. Teste: `test-dups3.mjs`.
- Chamados de feriado em massa (centenas, 2 levas de horário) são criados por algum sistema de reservas — origem ainda não investigada.

## Outras funcionalidades que existem (para não reinventar)
- **Tempo real**: Durable Object `LiveHub` (`lib/liveHub.js`) + WebSocket; middleware faz broadcast `{r: recurso}` após qualquer escrita;
  telas usam `useLiveRefresh(['recurso'], recargaSilenciosa)`. Ticket de 60 s assinado com chave separada (`JWT_SECRET:live`).
- **Empréstimo de Equipamentos** (SEDE/CENTRO/G5): inventário com patrimônio, vários itens por reserva, grade de salas (copiada do site de
  horários por Browser Rendering; botão/cron de domingo), e-mail do solicitante só `@fecaf.com.br`, `@pro.fecaf.com.br`, `@colegioser.com`
  — **digitado à mão** (08/12/2026, pedido do Luiz: não preencher sozinho; a busca no diretório saiu e os campos têm `autoComplete="off"`; a rota `/directory/lookup` ficou sem uso). **Grade de salas** (`lib/roomScheduleSync.js`): o site abre no semestre MAIS NOVO da lista
  (em nov/2026, 2027.2 vazio → grade toda "Disponível", sem professor); o sync escolhe o semestre de hoje (jan–jun .1, jul–dez .2) e
  recusa leitura com < 20 aulas com professor. Aviso de prazo (manhã até 10h/noite até 22h), mensagem rápida por e-mail, coluna "Registrado por".
  **Respostas por e-mail entram no chat** (`lib/gmailInbox.js`, ver docs/INTEGRACOES.md): lê a caixa do Gmail nos minutos x3/x8 do
  cron de 1 min (ANTES do Backlog — depois dele a leitura falhava na maioria das rodadas) + recuperação: se a última leitura tem
  +7 min, o minuto seguinte relê; e ao abrir o chat. Status em `app_settings.gmail_inbox_status`. Bolinha vermelha no ✉️ = resposta nova. Teste: `MOCK_GMAIL=1 node test-e2e/node-server.mjs` +
  `loan-replies-e2e.mjs`.
  **Avisos pelo Google Chat** (16/11/2026, migrações 0070/0071; `lib/googleChat.js`, `routes/googleChat.js`): aviso do empréstimo e mensagem
  rápida vão TAMBÉM pro Chat (o e-mail continua), como **conversa normal da conta helpdesk.ti** (pedido do Luiz: sem app pra instalar).
  Conta de serviço com delegação (sub = `GOOGLE_IMPERSONATE_EMAIL`), escopos `chat.spaces.create` + `chat.messages.create` autorizados no
  Google Admin (mesmo Client ID do Drive); conversa 1:1 via `spaces:setup` (aceita e-mail), guardada em `google_chat_dms` (desconhecido = 6 h).
  O app "UniFlow" do console (projeto 320230369357) precisa existir pra usar a API; `/api/google-chat/events` só responde quem falar com ele
  (montado ANTES do `timeEntries`, que põe auth em `/api/*`). Tentativa anterior com app (chat.bot) exigia instalar pra cada um — abandonada.
  Ligar: Admin → Notificações (`gchat_loans_enabled`) + "Enviar teste para mim". Formatação `**negrito**` (user auth segue o Markdown do app; `*x*` sai itálico; e-mail entre crases senão vira menção). Teste: `gchat-e2e.mjs` (grupo MOCK_GMAIL).
  Próximo passo possível: resposta no Chat entrar no chat do empréstimo.
- Desempenho (estrelas/luas — 👎 privado: quem recebeu + Super Admin), Jornada, Organograma, Impressoras (drag-and-drop), Compras por mês,
  Aprovações (trocar decisão), Cofre de Senhas (AES-GCM), **VLANs** (Gestão; senhas de Wi-Fi no banco **cifradas** como o Cofre — `password_enc/iv`, migração 0063; texto puro
  em `password` vindo de seed é cifrado e apagado pela rota ao abrir a tela/mostrar; não no repo; acesso = lista do Cofre).
- **Gestão → Desenvolvimentos** (`routes/developments.js`, `DevelopmentsPage.jsx`, módulo `gestao`): vitrine dos sistemas da equipe
  (logo, para que serve, link, situação). Logo reduzida a 256 px no navegador e guardada como data URL no D1 (sem SVG). O menu lateral
  lista cada um (`GET /developments?menu=1`, sem as logos). Etiquetas dos quadros: criar/editar pelo próprio cartão (CardModal).
- **Fluxos → Incidentes Laboratórios** (`routes/labIncidents.js`, `LabIncidentsPage.jsx`, módulo `incidents`, por prédio SEDE/CENTRO/G5):
  defeito, sinistro, projeção/TV, organização, rede; gravidade; data/hora da ocorrência (horário de Brasília, texto `YYYY-MM-DDTHH:MM`);
  situação aberto → em andamento → resolvido (+ solução, quem/quando). Até 10 fotos, reduzidas no navegador (`utils/imageResize.js`) e
  guardadas como data URL em `lab_incident_photos` (miniatura na lista, grande sob demanda — sem `?token=` na URL). Exporta Excel.
  Registra/muda situação: quem tem `incidents=edit`; editar dados/excluir: quem registrou ou Super Admin.
- **Fluxos → Vistoria de Laboratórios** (18/11/2026, migração 0072; `routes/labInspections.js`, `LabInspectionsPage.jsx` +
  `LabInspectionRunPage.jsx`, `components/labInspections/InspectionSetup.jsx`, rotas `/vistorias` e `/vistorias/:id`, módulo `incidents`,
  sem departamento): checklist feito no TABLET (botões ≥ 60 px). Laboratórios (`inspection_labs`: prédio, localização, nº de PCs — os
  iniciais vieram dos nomes usados nos Incidentes) e itens editáveis (`inspection_items`, 10 iniciais, ícone + tipo de incidente) em
  "Configurar". Cada toque grava na hora (rascunho `lab_inspections`/`lab_inspection_answers`, resposta guarda o TEXTO do item); um
  rascunho por pessoa por laboratório (tocar de novo retoma). Não conforme = problema (obrigatório), equipamentos, 1 foto (câmera,
  reduzida no navegador), "precisa de manutenção" → ao finalizar vira **Incidente Laboratórios** (com a foto; link `?abrir=<id>` abre o
  incidente). Finalizar tem trava (2 toques não duplicam incidente). Histórico + "Problemas que se repetem" (mesmo item não conforme em
  2+ vistorias em 90 dias). Rascunho: só quem começou (ou Super Admin) mexe/descarta; finalizada: só Super Admin apaga. Teste: `lab-inspections-e2e.mjs`.
  Referência pedida pelo Luiz (github ricardomacielalonso/uniflow-labs) deu 404 — feito sem ela.
  **Vistoria é DIÁRIA** (18/11/2026, migração 0074 = lista oficial: Lab 01–03 CENTRO, 04–22 SEDE menos o 21, Lab 21 G5, nomes
  "Laboratório NN"): dia = Brasília (`date(finished_at,'-3 hours')`, `brDay()` no front). Cartão "Feita hoje às HH:MM" / "Falta hoje",
  faixa "Faltam N hoje" com filtro (padrão "Faltam hoje"), nº na aba do prédio = faltam hoje; Histórico → "Dia a dia" (lab × 14 dias,
  `GET /daily`). Lembrete automático de quem não fez: ainda não existe.
  **Dois períodos por dia** (19/11/2026, pedido do Luiz): Manhã = finalizada até 13:59 de Brasília, Noite = 14:00 em diante —
  pelo horário de FINALIZAR, sem coluna nova (`PERIOD_SQL` na rota, `brPeriod()`/`DAY_PERIODS` em `utils/labInspections.js`).
  `/labs` traz `periods: {manha, noite}` de hoje; cartão mostra as duas linhas ("não foi feita" se a manhã passou), faixa/filtro/nº da
  aba = período de agora; `/daily` agrupa por período (grade com M/N por dia, x/28); histórico mostra o período.
  **Modo tablet** (botão na tela; `store/tabletModeStore.js`, lembrado no aparelho em `localStorage uniflow-vistoria-tablet`): nas rotas
  /vistorias o AppLayout some com menu e barra de cima, pede tela cheia (o navegador só deixa num toque → 1º toque na tela reentra) e
  segura a tela acesa (Wake Lock). **Tablet compartilhado** (18/11/2026, pedido do Luiz): com o modo tablet ligado, "Sair" (botão
  "Sair (nome)" na Vistoria ou o avatar) também desconecta a conta Google do navegador (`signOutGoogle` + `utils/googleAuth.js`: a PRÓPRIA
  tela vai para `accounts.google.com/Logout?continue=<URL de entrar com Google>` — o Google segue direto para a entrada dele, e a volta
  em `/auth/google/callback` sem janelinha entra na própria tela (`GoogleCallback.jsx`, confere o nonce da aba). A janelinha
  (window.open) não funcionava no app instalado; o caminho via appengine mostrava "Aviso de redirecionamento" (Luiz não quis); só em toque — `logout(true)`; o logout por 401 não sai do Google) → próxima entrada pede e-mail e
  senha; login nesse aparelho cai em /vistorias. Só a saída não bastou (19/11: a conta continuava "pré-salva", entrava com um clique) →
  **Desde 19/11/2026 o "Sair" do menu da conta SEMPRE sai também do Google, em qualquer aparelho** (`logout('google')`; decisão do
  Luiz — antes só com o modo tablet ligado, que desligou ao reinstalar o app). Portal do Professor e logout por 401 não saem do Google. O login nesse aparelho manda `max_age=0` ao Google (obriga a senha mesmo com a conta conectada). Não vale se a conta Google estiver adicionada no Android/Chrome do tablet. Manifesto do PWA tem atalho "Vistoria" (`shortcuts`, segurar o ícone do app instalado).
  **Log da vistoria** (Admin → Logs): `vistoria.start|finish|discard|delete` com "Laboratório NN (PRÉDIO)" e o resultado (problemas,
  incidentes); cada toque nas respostas NÃO vira linha — a rota faz `c.set('auditDone', true)` e o log genérico do worker.js pula
  (recusadas 401/403 continuam no genérico). Mesmo mecanismo serve pra qualquer rota que queira gravar log próprio.
- **Impressoras → Estoque de insumos** (`routes/printerSupplies.js`, `PrinterSuppliesPage.jsx`, rota `/estoque-insumos/:location`, módulo
  `printers`, sem separação por departamento — é estoque da TI): catálogo (tipo, cor, código, modelos compatíveis), saldo e mínimo **por
  prédio** em `printer_supply_stock` (não soma o histórico), histórico em `printer_supply_movements` (entrada, troca NA impressora,
  transferência, ajuste). Movimento grava saldo + histórico na mesma transação com trava otimista (`quantity = esperado` + `changes()`):
  concorrência dá 409, nunca saldo negativo. Consumo = trocas dos últimos 90 dias ÷ 3; cartão da impressora tem "🧴 Histórico de insumos".
  **Entrada com detalhes** (10/11/2026, migração 0069, pedido do Luiz — "ficou muito vago"): `supplier`, `invoice` (NF/pedido) e
  `unit_cost` (R$ por unidade; total = × quantidade, só na tela/Excel) em `printer_supply_movements`; `GET /suppliers` sugere os já usados.
  `PATCH /movements/:id` completa os DETALHES de um movimento já feito (nunca quantidade/saldo — errou = ajuste); quem registrou ou Super Admin.
  No histórico, entrada sem fornecedor/NF/valor aparece em âmbar com "Completar".
  **Aba de cada prédio só lista os insumos DELE** (11/11/2026, pedido do Luiz): `isHere` = saldo, mínimo ou troca em 90 dias ali; o resto
  do catálogo fica recolhido ("Mostrar todos"/"Mostrar o catálogo"; a busca procura no catálogo inteiro). Sem "outros prédios: X" na linha.
  **02/12/2026 (pedido do Luiz, migração 0076)**: coluna **"Última troca"** (data/hora + impressora no `title`; `lastSwap[local]` na
  lista); **ordem manual** do catálogo (`printer_supplies.sort`, `PUT /reorder`, alça ⠿ + ↑ ↓; some com busca/filtro; vale p/ todos
  os prédios); **G5 usa o estoque da SEDE** (aba "SEDE + G5"; `LOCATIONS` sem g5; `stockLocationOf` = impressora do G5 troca do
  estoque da SEDE; saldos somados e histórico do G5 virou SEDE na migração). As IMPRESSORAS continuam com o prédio G5.
  **Vazios** (03/12/2026, migração 0079, pedido do Luiz — "lixeira" do estoque): seletor "Em estoque | Vazios" na página (`?ver=vazios`).
  Cada TROCA soma o vazio (`printer_supply_empties` por insumo+prédio, histórico `printer_supply_empty_moves`, mesma transação da troca
  via `emptyStatements` com `requireId`); "Dar baixa" com destino recolhido (itprint) / devolvido / descartado e "Ajustar contagem" =
  só quem administra (supplies=edit). As trocas antigas também viraram vazio (migração 0080, 23 trocas desde 10/11 — o Luiz mudou de ideia: "tem que pegar os vazios das trocas").
  **Conferir trocas com o PrintWayy** (03/12/2026): o monitoramento das impressoras é o portal da itprint (app.printwayy.com, o Luiz
  é CLIENTE — sem token de API). Sob pedido ("puxa as trocas do PrintWayy"), ler pelo Chrome dele: Impressoras → filtrar pelo nº de
  série → duplo clique → tabela "Suprimentos e peças" (coluna "Última troca") ou aba "Linha do tempo de suprimentos e peças" ("Troca
  confirmada" com data/hora). Script no portal (fetch/JS) foi BARRADO pela checagem de segurança — só leitura de tela. Casar por IP.
  Onde faltou saldo: ajuste +1 ("Entrada não registrada…") + troca, nota "PrintWayy" (decisão do Luiz). 1ª rodada: 17 trocas de 11/11 a
  01/12 (só 2 estavam no UniFlow). Cadastro acertado com o PW em 03/12: .2/.15 (Canon×Epson estavam trocados) e .19 virou RICOH M320F.
  **Lição (03/12)**: ao lançar troca com data passada, decidir "ajuste + troca" pelo saldo NAQUELA DATA, não pelo de hoje (a 1ª rodada
  usou unidades que só chegaram depois — corrigido com 3 ajustes e o saldo de hoje voltou: Ricoh SEDE 1, Ricoh ADM 1, Samsung CENTRO 1).
  Migração 0078 recalcula o "Saldo" de todo o histórico de trás pra frente a partir do saldo atual (insumo+prédio). Quem só tem "ver" no
  Estoque não recebe fornecedor/NF/valor (`withoutCosts`); impressora do G5 lê o estoque da SEDE também na tela Impressoras.
  O PW chama o G5 de "UNIFECAF - SEDE" (o G5 é extensão da SEDE): impressora do G5 lá aparece como SEDE — NÃO é erro (ex.: .20).
  Menu "⋯" (`RowMenu`) é desenhado no `<body>` com posição fixa (dentro de tabela com rolagem era cortado) e sobe se não couber.
- **Telão PARISFE** (`/parisfe`, pública, sem login — pra TV): 2ª entrada do Vite (`client/parisfe.html` + `src/parisfe/`), fora do app
  React e do pré-cache do PWA (Three.js ~580 KB). Logo UniFECAF em 3D (`logo3d.js`, Three.js + bloom, desenhada do mesmo caminho SVG)
  gira e troca de lado com a rolagem; abertura + 7 valores + encerramento, uma tela cada. Modo TV: sem ninguém mexer, 9 s por seção e
  volta ao início; espaço pausa, F tela cheia. Textos dos valores só em `VALUES` do `main.js`.
  Visual (out/2026, skill frontend-design): fundo azul profundo `#061826` (cena 3D `0x01070d` — o tone mapping clareia, cor mais clara
  deixa a logo marinho parecendo preta), uma família só **Bricolage Grotesque** (o Bodoni de fio fino sumia/serrilhava na TV), abertura =
  acróstico (letra grande + valor embaixo, clicável), frase de atendimento num **balão de conversa**, letra de fundo cheia e suave.
  **O Início do app É o telão** (out/2026, pedido do Luiz): `DashboardPage.jsx` = iframe de `/parisfe?embed=1` (por isso o `_headers`
  tem `frame-src 'self'`, `frame-ancestors 'self'` e `X-Frame-Options: SAMEORIGIN`) + faixa do cronômetro rodando; "Meus cartões" e
  a grade de princípios saíram. Nitidez: o EffectComposer usa alvo com MSAA (`samples: 4`) — sem isso o pós-processamento perde o
  antialias e serrilha; dithering no fim contra faixas no degradê escuro. **Tema claro** (nov/2026): só com `?embed=1` o telão lê `uniflow-theme` (claro = fundo névoa, logo `#0f6aa8`,
  anel azul, sem bloom e sem tone mapping); trocar o tema no app recarrega o iframe (evento `storage`). Na TV, sempre escuro. Prints: o painel do navegador para de desenhar com o app em 2º plano — usar Playwright (chrome headless).
- **Gestão → Cases de Sucesso** (`routes/successCases.js`, `SuccessCasesPage.jsx`, rota `/gestao/cases-de-sucesso`, módulo `gestao`, sem
  separação por departamento): vitrine das entregas da TI no ano **para apresentar à diretoria (C-Level)** — linguagem simples, cada case =
  antes → o que fizemos → resultado; detalhe técnico recolhido (nada de IP/senha). Pilares: conectividade, segurança, gestão, operação.
  Número em destaque: o digitado vale mais que o "ao vivo" (`GET /stats`: chamados do GLPI, empréstimos do ano...). Até 6 fotos (como
  Incidentes). "Modo apresentação": tela cheia, capa + um case por tela, setas do teclado. Os 12 cases de 2026 vieram na migração 0057
  (textos iniciais deduzidos pelo nome — o Luiz ajusta pela tela). Catracas: o servidor passou a ser **local e administrado pela TI**.
  **Save financeiro** (migração 0061: `saving_value` em R$, `saving_period` unico|mensal|anual|meses36, `saving_note`): aba no editor do case,
  aba "💰 Save financeiro" na página (tabela + total) e KPI "Save financeiro" = soma dos valores (só o mensal × 12; "Em 36 meses" =
  valor do contrato inteiro, sem dividir). Aparece por último na capa da apresentação (depois dos chamados).
  **Baixar PPTX/PDF** (botões no topo): `utils/casesDeck.js` monta no navegador (pptxgenjs + pdf-lib, import dinâmico, fora do
  pré-cache — `manualChunks` dá nome ao `pdf-lib` pro `globIgnores` pegar). Um layout só em polegadas (16:9) desenhado pelos dois
  formatos; Arial/Helvetica, texto longo cortado com "…", mesmos cases/filtro do modo apresentação, fotos = miniaturas.
- **Portal do Professor** (nov/2026, migração 0066): cargo **Professor** (`role-professor`, só o módulo `teacher`) dado no 1º login de
  quem tem o domínio de `app_settings.teacher_email_domain` (`pro.fecaf.com.br`, regra em `auth.js`). Quem só tem `teacher` (`isTeacherOnly`
  em `utils/permissions.js`) cai em `/professor` (`TeacherPortalPage.jsx`), FORA do AppLayout: sem menu, sem tempo real, sem sininho
  (limite de 100 mil chamadas/dia). Pede Chromebooks (`chromebook_requests`: pendente → aprovada/recusada pela TI, cancelada por ele) e
  abre chamado no GLPI (`teacher_tickets`; `glpiCreateTicket` — 1ª escrita que CRIA chamado; requerente achado pelo e-mail ou e-mail
  alternativo; entidade em `app_settings.teacher_glpi_entity_id` = 4 SERVICE DESK; tipo vai no título; situação relida ≤ 1×/5 min, máx. 8).
  Rotas `routes/teacher.js` + `lib/teacherPortal.js`. TI: **Empréstimos → Pedidos de Chromebook** (`/pedidos-chromebook`,
  `routes/chromebookRequests.js`, módulo `loans`): confirma/recusa (motivo obrigatório), professor recebe e-mail; pedido novo = sininho
  de quem tem Empréstimos "editar". Teste: `teacher-portal-e2e.mjs` (sobe o `mock-glpi.mjs` sozinho).
- **Time → Escala** (nov/2026, migração 0067; `routes/shifts.js`, `ShiftSchedulePage.jsx`, rota `/time/escala`, módulo `team` —
  Time "editar" monta, "ver" consulta; pessoas por departamento): quadro pessoa × TODOS os dias do mês, situação SEDE/CENTRO/G5/G5_SEDE (reveza)/ADM/FOLGA/
  FERIAS (`shift_assignments`, sem registro = não marcado); pessoas são lista própria `shift_people` (nem todo mundo tem login). Pincel
  com arrastar manda vários dias num `PUT /assignments {items}` (≤500, 1 `db.batch`); "Repetir mês anterior" = mesmo dia da semana da
  mesma semana, só dias vazios. Dados iniciais vieram da planilha "Escala Time TI.xlsx" (nov/dez, só fins de semana; "-" = Folga),
  carregados direto no D1 (nomes de funcionários fora do repo). Dias úteis de nov/dez preenchidos com o prédio fixo de cada um (lista do Luiz, 05/11; feriados 02/11, 20/11, 25/12 vazios). Teste: `shifts-e2e.mjs`.
- **Time → Saída de pessoa** (08/12/2026, migração 0082; ideia 2 da pesquisa de TI escolar; `routes/offboarding.js`,
  `OffboardingPage.jsx`, rotas `/time/saida` e `/time/saida/:id`, módulo `team` — "editar" conduz, "ver" consulta; sem departamento):
  checklist de desligamento. Ao abrir (nome + e-mail) a rota procura o que a pessoa tem e cria passos (`offboarding_steps.code`,
  único por saída): empréstimos não devolvidos (e-mail), kit Brain (nome parecido), Chromebook (último usuário), Cofre (`vault_access`),
  login no UniFlow, Escala, + 2 manuais do Google (Drive e "Usuário arquivado"). "Procurar de novo" só acrescenta o que falta.
  As AÇÕES chamam as rotas de cada módulo com as permissões delas (devolver = loans edit; tirar do Cofre e bloquear = Super Admin)
  e depois marcam o passo; `resolved` = situação ao vivo. A conta Google é arquivada À MÃO (decisão do Luiz: sem escopo de escrita
  no domínio). Chamados da fila Desligamento (status 15, do resumo do Backlog) aparecem como sugestão. Concluída trava os passos;
  apagar = Super Admin. **Login bloqueado**: `users.blocked_at` (`/admin/users/:id/block|unblock`, também no ⋯ do Admin → Usuários):
  derruba a sessão (token_version) e o login Google responde 403; nunca Super Admin nem a própria conta. Teste: `offboarding-e2e.mjs`.
- **Inventário → Brain** (nov/2026, migração 0068; `routes/inventory.js`, `InventoryPage.jsx`, rota `/inventario/:kind`, módulo NOVO
  `inventory` — Analista/Super Admin editam, Gestor/Auditor veem, Colaborador/Professor não; sem departamento): `inventory_items` com `kind`
  (`brain` hoje; novos controles = entrada em `INVENTORY_KINDS` + `KINDS` da página + item no menu). Responsável, setor, patrimônio,
  observação; patrimônio repetido só avisa (⚠). 46 kits da planilha "CONTROLE BRAIN.xlsx" carregados direto no D1 (fora do repo). Teste: `inventory-e2e.mjs`.
- **Inventário → Chromebooks** (04/12/2026, migração 0081; ideia da pesquisa de TI escolar; `routes/chromebooks.js`, `lib/chromebookSync.js`,
  `ChromebooksPage.jsx`, rota `/inventario/chromebooks`, módulo `inventory`, recurso `chromebooks` no `RESOURCE_MODULE`): cópia SÓ DE LEITURA
  do Google Admin (Directory API `chromeosdevices`, conta de serviço com delegação, escopo `admin.directory.device.chromeos.readonly` —
  precisa ser autorizado no Admin junto do Client ID do Chat/Drive; a conta `GOOGLE_IMPERSONATE_EMAIL` precisa ser admin de dispositivos).
  Tabela `chromebooks` (série, patrimônio = "ID do recurso"/annotatedAssetId, fim do suporte/AUE, OU, últimos usuários...). Cópia refeita
  ao ABRIR a tela se tiver +12 h (waitUntil + tempo real) ou no "Atualizar agora" (quem edita) — sem cron (os 5 já estão usados e o tick de
  15 min não aguenta mais subrequests); 300 aparelhos por página, teto 15 páginas; aparelho que sumiu do Google é apagado só em cópia
  completa. Situação/erro em `app_settings.chromebooks_sync_status` (códigos not_authorized/forbidden → aviso na tela com o passo a passo).
  Empréstimo em aberto ligado pelo patrimônio (ou nº de série), só para quem vê Empréstimos. Teste: `chromebooks-e2e.mjs` (grupo MOCK_GMAIL,
  Google Admin de mentira em páginas de 2 via `POST /__mock/chromeos`).
- **Inventário → Vida útil** (08/12/2026, migração 0083; ideia 3 da pesquisa; `routes/assetLife.js`, `AssetLifePage.jsx`, rota
  `/inventario/vida-util`, recurso `asset-life` no módulo `inventory`): quando trocar cada MODELO e quanto custa (pra pedir verba).
  Ninguém tinha data de compra por aparelho e quase tudo veio em lote → dados por modelo em `asset_life_models` (chave
  `<origem>|<modelo>`: tipo, ano de compra, vida útil em anos — vazio = padrão do tipo em `ASSET_TYPES` —, custo por unidade).
  Junta impressoras, equipamentos de empréstimo, kits Brain e Chromebooks do Google (estes usam o fim do suporte/AUE; DEPROVISIONED
  fora; o de empréstimo que bate pelo patrimônio com o Google não conta duas vezes). Troca = 31/12 de (compra + vida útil).
  Painel: já passou / próximos 12 meses / sem ano de compra (filtram, `?ver=`) + "Troca por ano" com custo; edição na própria linha
  (salva ao sair do campo); Excel com 2 abas. Teste: `asset-life-e2e.mjs`. Data por aparelho: não feito (só se precisar).
- **Inventário → Consertos e garantia** (08/12/2026, migração 0084; ideia 4 da pesquisa; `routes/repairs.js`, `RepairsPage.jsx`,
  rota `/inventario/consertos`, recurso `repairs` no módulo `inventory`): tudo se liga pelo PATRIMÔNIO (`normPatrimony` tira o
  prefixo "Patrimônio"). `asset_repairs` (defeito, assistência ou conserto interno, envio/volta, custo, "pela garantia", situação
  na_assistencia → pronto | sem_conserto, chamado GLPI, incidente ligado) + `asset_warranties` (por patrimônio, lançada em lote colando
  vários). Ficha (`GET /device/:pat`) junta Chromebooks/empréstimo/Brain + garantia + consertos + Incidentes do mesmo patrimônio
  (só quem vê Incidentes). **Problemático** = consertos + incidentes em 12 meses ≥ 3. Gasto do ano não conta o que foi pela garantia.
  Incidentes ganharam "Mandar para conserto" (abre `?novo=1&patrimonio=&defeito=&incidente=`). Excluir: quem registrou ou Super Admin.
  Rotas de garantia ficam ANTES de `/:id` (Hono). Fora: fotos/NF e aviso de garantia vencendo. Teste: `repairs-e2e.mjs`.
- **Gestão → Segurança** (08/12/2026, migração 0085; ideia 5 da pesquisa; `routes/security.js`, `routes/phishingReports.js`,
  `lib/googleAlerts.js`, `SecurityPage.jsx`, rota `/gestao/seguranca` com `?aba=checklist|phishing|alertas`, módulo NOVO `security` —
  Super Admin/Gestor editam, Analista/Auditor/Resp. Impressoras veem, Colaborador/Professor none; sem departamento). Três partes:
  (1) **Checklist** `security_tasks` (7 itens iniciais CISA + PRC-TI, link `/base-conhecimento?busca=PRC-TI-0NN`); item que repete
  (`every_months`) ao "Marcar como feito" grava em `security_task_log` e o prazo anda (fim de mês ajustado); atrasado avisa o
  responsável (ou Super Admins) no cron de 15 min às 08:00 de Brasília, 1 aviso por prazo (`notified_due`).
  (2) **E-mail suspeito**: "Reportar e-mail suspeito" no menu da conta (avatar) para TODOS (`/api/phishing-reports`, fora do portão,
  20/dia por pessoa); avisa Super Admin + Segurança "editar"; a TI responde golpe/seguro/simulação e quem reportou recebe no sininho
  (link `/?reportar=meus` abre "Seus reportes" em qualquer tela — o Topbar lê o parâmetro). Simulações = só registro à mão
  (`phishing_campaigns`): **o UniFlow NÃO envia phishing de teste** (decisão: envio em massa pela conta da TI arrisca bloqueio).
  (3) **Alertas do Google**: Alert Center API (`apps.alerts`, só leitura, mesma conta de serviço/Client ID dos Chromebooks — precisa
  autorizar o escopo no Google Admin e a API ativa no projeto); cron de 1 min nos minutos 1/16/31/46 (pula as filas do GLPI nesse
  minuto, como a leitura de e-mails) + ao abrir a tela se +15 min; `google_alerts`; situação em `app_settings.google_alerts_status`
  (códigos not_authorized/forbidden/api_disabled → passo a passo na tela). Grave (lista `GRAVE` ou severidade HIGH) e novo = sininho dos
  Super Admins (máx. 6 + resumo) + Google Chat se `gchat_loans_enabled`; a 1ª leitura guarda 30 dias sem avisar. "Visto" por alerta.
  Testes: `security-center-e2e.mjs` e `google-alerts-e2e.mjs` (grupo MOCK_GMAIL, `POST /__mock/alerts`; `/__mock/cron` aceita `hour`).
- **Neve de Natal** (14/12/2026, pedido do Luiz): `components/layout/Snowfall.jsx` (canvas fixo, `pointer-events: none`, z-index 5 =
  abaixo da barra de cima, sem chamada à API, para com a aba escondida e com "menos movimento") montado no `AppLayout`; só de 1º/dez
  a 6/jan (`isSnowSeason` em `store/snowStore.js`), fora do modo tablet; "Ligar/Desligar a neve" no menu da conta (localStorage `uniflow-neve`).
  Sem escolha segue o "menos movimento" do sistema (efeitos de animação do Windows desligados = sem neve — era o PC do Luiz);
  **"Ligar a neve" vence o sistema** (decisão do Luiz, 14/12/2026; `useSnowShowing`).
  **Enfeites** (mesmo botão, "Desligar a neve e os enfeites"): varal de luzinhas embaixo da barra de cima e gorro de Papai Noel na
  logo e no avatar (`components/layout/Christmas.jsx`: `ChristmasLights`, `SantaHat`).
  **Telão** (`src/parisfe/snow.js` + `main.js`): neve entre a logo 3D e os textos (não com `?embed=1` — o app já neva por cima) e
  tela "Feliz Natal / e um <ano> cheio de sonhos realizados" (`#feliz-natal`, `data-pose=center`) antes do encerramento, mesmas datas.
  **Reforço** ("ficou fraco", 14/12): festão de pinheiro com lâmpadas grandes, neve acumulada no topo da barra/logo (`SnowCap`), árvore
  no menu lateral (`ChristmasTree`, some com altura < 820 px); telão: guirlanda 3D com 32 luzes no anel (`xmas` em `createLogoScene`),
  neve no chão (baixa, pra não tampar o contador) e brilho quente.
- **Menu "Administração" virou grupo** (08/12/2026, pedido do Luiz): "Usuários e configurações" (= /admin, Super Admin/Auditor) +
  Apps aprovados, Segurança e Ativos e riscos (saíram do grupo Gestão; cada um aparece pela permissão do módulo, como antes). Os endereços
  continuam `/gestao/apps|seguranca|ativos` (links já gravados no sininho). `ADMIN_PATHS` no `Sidebar.jsx`.
- **Gestão → Apps aprovados** (08/12/2026, migração 0086; ideia 6 da pesquisa; `routes/appCatalog.js`, `AppCatalogPage.jsx`,
  `utils/appCatalog.js`, rota `/gestao/apps` com `?app=<id>`, módulo NOVO `apps` — Super Admin/Gestor/Analista/Resp. Impressoras editam,
  Colaborador/Auditor veem, Professor none): catálogo dos apps/sites liberados para usar com alunos. `app_catalog` (categoria, para quem,
  idade mínima, custo, situação aprovado | restricoes | analise | nao_aprovado, restrição/motivo obrigatório nos dois do meio, análise de
  privacidade = 7 perguntas Sim/Não/Não sei em JSON, revisão em 1 ano por padrão). As perguntas e o que acende alerta ficam em
  `PRIVACY_QUESTIONS` (front). **Consultar e pedir análise = TODO mundo logado** (recurso fora do `RESOURCE_MODULE`; a rota confere
  `apps=edit` só para cadastrar/decidir) — inclusive o Professor, pela seção "Apps para usar nas aulas" do Portal (lista os aprovados +
  "Meus pedidos"). Pedido (`POST /requests`, 10/dia, nome repetido = 409 com o id) avisa no sininho quem analisa; decidir avisa quem
  pediu (Professor não tem sininho → vê em "Meus pedidos"). Quem não analisa não vê quem pediu os dos outros. 5 apps do Google já
  aprovados na migração. Na lista só alerta de privacidade VERMELHO aparece (os âmbar, tipo "dados fora do Brasil", só no detalhe).
  Teste: `app-catalog-e2e.mjs`.
- **Gestão → Ativos e riscos** (08/12/2026, migração 0087; ideia 7 = a única da pesquisa que faltava; `routes/itAssets.js`,
  `ItAssetsPage.jsx`, `utils/itAssets.js`, rota `/gestao/ativos` com `?aba=ativos|riscos` e `?ativo=<id>`, recurso `it-assets` no
  módulo **`security`** — sem módulo novo; sem departamento): mapa do que a TI depende. `it_assets` (tipo servidor/rede/sistema/conta/
  nuvem/outro, onde fica, responsável, criticidade 1–4, dados pessoais, backup, depende de, link, revisão anual = `reviewed_on` + 1 ano)
  e `it_asset_risks` (chance e impacto 1–3, nota = produto, 6+ alto; aberto/tratando/aceito — aceito exige o porquê — /resolvido).
  **Nada de IP/senha** (segredo fica no Cofre). "Virar item do checklist" (`POST /risks/:id/task`) cria `security_tasks` com o
  responsável e prazo (o do risco ou +1 mês) e põe o risco em "tratando"; apagou o item no checklist → pode virar de novo. Mapa de calor
  3×3 dos riscos em aberto (tocar filtra). Excel com 2 abas (`exportItAssetsXlsx`). 4 ativos e 2 riscos iniciais na migração.
  Fora: descoberta automática (rede/Google) e anexos. Teste: `it-assets-e2e.mjs`.
- **Base de Conhecimento → Padronização de máquinas** (`routes/machineStandards.js`, `components/kb/MachineStandards.jsx`, aba própria
  dentro de `KnowledgeBasePage`, recurso `/api/machine-standards` no módulo `kb`, sem departamento): processador/RAM/extra mínimos por
  **cargo** e exceções por **setor** (o setor vale para qualquer cargo dele). Os 5 perfis da apresentação vieram na migração 0060.

## Visual "premium" (out/2026)
- Referências: site da Gcore (pedida pelo Luiz) + Linear (skill awesome-design-md), **mantendo as cores do UniFlow** (azul `--brand` + verde).
  **Paleta = a do Início/telão em todas as abas** (29/10/2026, pedido do Luiz): azul da logo `#0f6aa8`, verde `#1bb266`, noite `#061826`,
  névoa `#e9f1f6`/`#8fa7bb`. Escuro: `--bg #061826`, superfícies `#0B2133`/`#122A3F`. O azul da logo é FUNDO de botão (`--brand-dark`);
  no escuro `--brand` é `#3F9BE0` (o `#0f6aa8` como texto no escuro dá 2,9:1). Botão verde usa texto noite (branco no verde dá 2,8:1).
  Antes era grafite (`--bg #111318`): bordas a 9%, brilho azul no `body` (`.main`,
  Topbar e menu transparentes/no mesmo fundo), item ativo do menu = degrau de cinza (sem azul), títulos h1/h2 peso 600 com tracking negativo,
  botões `.btn` em pílula (todos os temas), login no estilo Gcore (`Auth.module.css`).
- **Cases de Sucesso é a página-modelo**: ícones de linha (SVG) no lugar de emoji, KPIs num painel só dividido por linhas, cartões neutros
  (bloco "Acabamento premium" no fim do `.module.css`). Já aplicado também em Início (Dashboard), Backlog, Total de Chamados, Compras e
  Empréstimos; ícones de ação em `components/common/LineIcon.jsx` (usar no lugar de emoji). Outras telas: aplicar o mesmo tela a tela.
  **Admin** (out/2026, skills design-critique + design-taste-frontend): título "Administração" com o retrato do acesso embaixo, abas sublinhadas
  sem emoji, aba Usuários = `components/admin/UsersTab.jsx` (tabela real, busca, filtros por cargo/departamento, ações no menu "⋯").
  Abas Cargos/Departamentos/Notificações/GLPI refeitas (out/2026, skill frontend-design): uma frase `.lead` no lugar da caixa azul "Como
  funciona", Cargos = lista à esquerda + editor, permissões num seletor de 3 posições (`components/admin/LevelSwitch.jsx`, rádios de
  verdade — também no modal "O que aparece"), Departamentos = tabela com linha de criar, GLPI/Notificações = painel com linhas.
  `?tab=` abre qualquer aba do Admin.
  **Base de Conhecimento** refeita (out/2026): estante de leitura — lista com busca (destaca o termo) à esquerda, artigo inteiro à
  direita; texto pronto aparece como bloco de resposta com "Copiar texto" em destaque; no celular, lista → toca → artigo (com "Voltar").
  Categorias em abas sublinhadas; Padronização de máquinas = tabela comparativa por cargo/setor (o seletor de emoji saiu do editor,
  fica só a cor; o campo `icon` continua no banco).
  **Impressoras** refeita (out/2026): inventário em tabela com abas por prédio na própria tela, IP = botão de copiar, driver/link/histórico
  na linha, ordem com alça + ↑ ↓, editar/excluir no menu "⋯" (`components/common/RowMenu.jsx`, menu reutilizável). **Estoque de insumos**:
  abas sublinhadas, KPIs num painel só (o "No mínimo" filtra), linha com só "Trocar" e "Entrada" + o resto no "⋯", saldo baixo = ponto
  vermelho (sem pintar a linha).
  **Agenda** refeita (out/2026): "Semana" = linha do tempo dos 7 dias (dia em número grande, hoje com a linha "Agora, HH:MM" entre o que
  passou — esmaecido — e o que vem; dia vazio = "Nada marcado"); "Mês" = painel único dividido por linhas, hoje num círculo azul, no
  celular os eventos viram pontos. `isoDate` passou a usar a data LOCAL (com `toISOString`, depois das 21h de Brasília "hoje" virava
  amanhã).
  **Aprovações** refeita (out/2026): "Recebidas" em "Esperando você" + "Já decididas por você" ("Enviadas": "Em andamento" + "Concluídas");
  cada linha com prazo em linguagem de gente (`dueInfo`: "Venceu ontem" em vermelho) e as "assinaturas" (`SignOffs`: avatar de cada
  aprovador com ✓/✗/relógio + "1 de 2 aprovaram" ou "Fulano reprovou"); detalhe com botões grandes Aprovar/Reprovar. Botão = "Pedir aprovação".
  **Fila da crítica das 5 telas concluída** (Admin, KB, Impressoras, Agenda, Aprovações).
  **Quadros** refeitos (nov/2026): sem a faixa de cor (vira ponto ao lado do nome) + resumo "N cartões abertos, N atrasados";
  Lixeira/Arquivar/Excluir no "⋯"; etiquetas = ponto + nome em fundo suave (`--lc`); prazo em palavras (`dueMeta`: Venceu ontem/Hoje/Amanhã);
  andamento em anel (meio cheio = em andamento); alça da coluna só no hover. Cartão aberto (CardModal) refeito: conteúdo à esquerda (descrição, checklist,
  comentários, histórico recolhido) + painel de propriedades à direita (andamento em 3 anéis, coluna, prazo, prioridade, responsáveis,
  etiquetas, tempo, excluir); no celular o painel vem logo após o título.
  **Pedidos de Chromebook** (nov/2026): total do dia por prédio (pendentes + confirmados), filtro de prédio, Confirmar/Recusar só nos
  pendentes (filete âmbar) e "Mudar para..." no "⋯" dos decididos. **Portal do Professor**: próxima reserva em destaque no topo com a
  situação em uma frase. **Escala**: um bloco por dia com a sigla (o Luiz NÃO gostou da faixa contínua por lugar); Folga listrada.
  **Movimento** (nov/2026): sem corte seco — o que troca o "Carregando…", submenus da lateral, menus ⋯/coluna e o seletor de pessoas
  entram com `@starting-style` (CSS puro, sem lib); tokens `--dur-fast/--dur/--dur-slow`; `transition: all` proibido (lista as
  propriedades); `prefers-reduced-motion` global no `index.css`.
  **Revisão aba por aba (ui-ux-pro-max, 06/11/2026)**: padrão adotado em todas as listas — no celular a tabela vira FICHA (`thead` some,
  `td[data-label]::before` mostra o rótulo, o item principal vai em cima com `order:-1`, ações no canto); números na fonte normal (nada de
  `--font-mono` em data/valor); colunas quase sempre vazias viram linha embaixo do item; atalhos de período (Hoje/7/30/Tudo ou Este mês/3 meses/
  Este ano/Tudo) + "Outras datas"; ações secundárias no "⋯". Empréstimos: "atrasado" = aguardando devolução de dia que já passou (o prazo
  manhã/noite NÃO é gravado, só vai no e-mail). Total de Chamados: `flowByMonth` (criados × resolvidos; resolvido ≈ `date_mod`). Logs abrem
  com `hide_pages=1` (sem "Tela aberta"). Gestão → Documentos = `KnowledgeBasePage mode="gestao"`. Rótulo `.label` sem caixa alta (app todo).
  Cor verde/azul nas Empresas = cor institucional (SER/UniFECAF), de propósito. `npm run release` espera até ~40 s a produção trocar.
  **Menu lateral + barra de cima** (09/11/2026): conta no avatar (nome, tema, Sair — saíram do rodapé do menu); "Ir para"
  (`components/layout/GoTo.jsx`, Ctrl K ou "/", telas pela permissão + quadros) no lugar da busca que não buscava; menu só
  mostra número do que pede ação (aprovações, compras, incidentes, insumos no mínimo — nº de impressoras/filiais saiu).
  **Desempenho** (nov/2026): telas em `React.lazy` via `utils/lazyPage.js` (recarrega 1× se a aba antiga pedir arquivo que sumiu);
  Login/Início no pacote inicial. App inicial 1,9 MB → 350 KB. `manualChunks` dá pedaço próprio aos `commonjsHelpers` — senão caem no
  pdf-lib e TODA página pré-carrega o PDF (conferir `index.html` do build: não pode ter modulepreload de pdf-lib/exceljs/three).
  **Incidentes Laboratórios** refeita (out/2026): KPIs num painel, situação em abas (Pendentes = não resolvidos, Abertos, Em andamento,
  Resolvidos, Todos), lista em linhas com foto/ícone do tipo (`INCIDENT_CATEGORIES[].icon` = nome do `LineIcon`), "hoje, 08:40" e a
  gravidade como escala de 4 barras (`Severity`); detalhe com o andamento em passo a passo + "Começar atendimento", "Marcar como
  resolvido", "Reabrir", "Salvar anotação".
  **Cofre de Senhas e VLANs** refeitos (out/2026): senha = `components/common/SecretField.jsx` (bolinhas + Mostrar/Copiar, cada clique
  pede ao servidor com `purpose` → log; mostrada, uma barra esvazia nos 30 s até esconder). Cofre = lista agrupada por categoria, editar/
  excluir no "⋯" (`RowMenu`), aviso de que mostrar/copiar fica no histórico. VLANs: títulos em caixa normal, observações em cinza neutro.
  Para testar o Cofre/VLANs local: o node-server novo tem `/__mock/sql` (o de 3001 antigo não tinha) — VLANs não têm seed no repo, use dados fictícios.
  **Time → Desempenho** refeito (out/2026): equipe em linhas (👍/👎, "Reconhecer", "Apontar ponto de melhoria", histórico, "Tirar do quadro"
  no "⋯") + **Mural de reconhecimentos** (`GET /api/team-kudos/recent`: últimos 12, SÓ estrelas — a lua/👎 é privada e nunca entra;
  suíte `kudos-e2e.mjs` garante isso). Migração 0064 = índices de `team_kudos_events` (não tinha nenhum).
  **Time → Organograma** refeito (out/2026): prancheta pontilhada que rola nos dois sentidos e abre centralizada no topo; caixa = iniciais
  coloridas + nome + cargo (topo com filete azul); ações (subordinado, ligar, voltar ao lugar, editar, excluir) em ícones que aparecem no
  hover/foco (sempre no toque, `@media (hover: none)`; no modo "ligar" aparecem em todas). Arrastar/linhas/ligações/linhas soltas iguais.
  **Time → Jornada** refeita (out/2026): pessoas em fichas no topo (com nº de marcos, atualiza ao mexer), pessoa aberta com resumo
  "N marcos desde <mês> de <ano>", linha do tempo VERTICAL agrupada por ano (ano grande = capítulo) + História ao lado (embaixo no
  celular); editar/excluir marco no hover, "Tirar da Jornada" no "⋯". Meses em minúscula (antes saía "Fev De 2022").
  **Cada pessoa edita a PRÓPRIA jornada** (08/12/2026, pedido do Luiz): marcos e história, se estiver na lista; vale com Time só
  em "ver" (o portão do worker.js deixa a escrita do recurso `journey` passar e `canEditJourney` em `journey.js` confere o dono).
  A dos outros: só Super Admin. Lista (adicionar/tirar): só Super Admin. Teste: `journey-e2e.mjs`.
- **Auditoria /design-system (out/2026, nota 58/100)**: foco do teclado feito (`:focus-visible` com tag em `index.css`, vence
  `all: unset` dos módulos). Cores (1ª etapa feita): hex/rgba com o MESMO valor de um token viraram `var(--x)` / `color-mix(in srgb, var(--x) N%, transparent)`
  (146 trocas, telas idênticas); texto de situação por tema em `--info-text/--success-text/--danger-text/--warning-text/--purple-text`
  (etiquetas `.badge-*` usam); `--font-mono` definido. Pendentes: ~185 cores fixas no CSS (pares claro/escuro por tela) e 119 no JSX; aliases duplicados (`--white`/`--text`, `--blue`/`--brand`,
  `--navy2`/`--surface`); componentes repetidos por tela (KPI ×5, tabela ×6, chips ×6, vazio ×28).
  **Varredura ui-ux-pro-max (out/2026)**: rótulo `.label` sempre com `htmlFor` + `id` no campo (componente reutilizado usa `useId`);
  `div`/`span` clicável = `{...pressable(fn)}` (`utils/pressable.js`, Enter/Espaço); lista arrastável = `useSortableSensors()` +
  `accessibility={sortableAccessibility(...)}` (`utils/sortableA11y.js`) + botões ‹ › de mover; mensagem de erro `role="alert"`, de status `role="status"`.
  Pendentes da varredura: escala de fonte (21 tamanhos), alvos < 24px.
  **web-design-guidelines (09/11/2026)**: título da aba por tela (`pageTitle` em `GoTo.jsx`, lista `PAGES` — tela nova entra lá),
  confirmações só pelo `confirmDialog` (nada de `window.confirm`), reticências "…" (não "...") nos textos, miniatura com width/height.
  **Computador (10/11/2026)**: telas de lista/formulário com `max-width: var(--page-max)` (1440 px, `index.css`) — Backlog, Total,
  Escala, Organograma, Quadros e Início usam a largura toda. Filtros no endereço com `hooks/useUrlState.js` (Backlog, Total, Empréstimos,
  Incidentes, abas do Admin): F5/link/"Voltar" respeitam; várias trocas no mesmo clique = 1 navegação; campo de TEXTO não vai pro
  endereço (cursor pularia). Cabeçalho fixo (≥1025 px) em Usuários, Logs, Backlog, Total e Empréstimos: a tabela rola dentro do quadro.
  ☰ da barra só no celular (`.topbar .menuBtn` — o `.btn` global reexibia).
  Prints locais com o Playwright CLI (`%APPDATA%\npm\playwright-cli.cmd`: `open`, `localstorage-set token ...`, `goto`, `screenshot --filename`).
  Ele roda pelo cmd: `&` na URL corta o resto e `=>` num `eval` vira redirecionamento (cria arquivos lixo na pasta) — use URLs sem `&`
  e `snapshot` pra esperar. Auditoria a11y local: `npm install --no-save axe-core` no client (some quando o npm reinstala).

## Logs de auditoria (out/2026) — pedido do Luiz: controle maior do Cofre
- Tabela `audit_logs` (migração 0062), `lib/audit.js`, `routes/audit.js`, tela **Admin → 🕵️ Logs** (`components/admin/AuditLogTab.jsx`;
  textos em `utils/auditLabels.js`; Excel em `exports.js → exportAuditXlsx`). Ler: só Super Admin e Auditor. **Não existe editar/apagar log.**
- O que entra: (1) middleware no worker.js ANTES do portão de acesso — toda escrita (POST/PUT/PATCH/DELETE), inclusive as recusadas
  (401/403 = "Atenção"), e GET de `.../export`; (2) cada tela aberta (`POST /api/audit/view` do `AppLayout`, 30 s sem repetir; o Auditor
  pode, é exceção do só-leitura); (3) login/negado (`auth.js`) e saída (`POST /api/audit/logout`); (4) **Cofre e VLANs com detalhe**: abrir
  (1 a cada 5 min), ver e copiar senha (`?purpose=show|copy`, gravado com await ANTES de decifrar — sem log, sem senha), criar/editar
  (só NOMES dos campos)/excluir, dar/tirar acesso, tentativa sem autorização ("Crítico").
- Alertas no sininho dos Super Admins: 10 senhas vistas/copiadas por uma pessoa em 10 min (1 aviso por rajada); tentativa sem acesso ao
  Cofre (1 por pessoa por hora). No Cofre/VLANs a senha não fica guardada na tela e se esconde sozinha em 30 s.
- Nunca grava senha nem corpo de requisição. Retenção (cron de 15 min às 03:00 de Brasília): telas 90 dias; alterações/logins/exportações
  1 ano; Cofre nunca apaga. IP vem de `CF-Connecting-IP` (local fica "—"). `audit` fica fora do tempo real (LIVE_SKIP).

## Desempenho do banco (estudo de out/2026)
- Banco pequeno (~9 MB, ~8,5 mil linhas), mas lia **~2 milhões de linhas/dia** (40% do limite Free de 5 M/dia) por falta de índice —
  o sininho sozinho era 57%. Migração 0055 criou os índices (sininho 259 → 0 linhas por consulta). Medir: `wrangler d1 info uniflow`
  e `wrangler d1 insights uniflow --sort-by reads`. **Tabela nova = índice nas colunas do WHERE/ORDER BY desde o início**, e contadores
  do menu só no carregamento + tempo real (não a cada navegação).
- **Estudo de 23/11/2026** (`/saude-cloudflare`): tráfego ~12 mil chamadas/dia (ok); D1 1,54 M linhas lidas/dia (31%), 64% delas
  da fila de duplicatas do GLPI lida inteira a cada minuto (`glpi_dup_auto` ligado, sem índice) → migração 0075 (índice parcial).

## Estado / pendências conhecidas
- Tudo acima está em produção. Ainda **sem uso real confirmado pelo Luiz**: limpeza de duplicatas em massa de feriados, cargos/departamentos
  (cadastrar o 2º departamento e mover pessoas), entidades por departamento (Admin → Departamentos → "Entidade do GLPI").
- Limite a vigiar: cache cru do Total (`glpi_total_raw`, limite de linha do D1: 2 MB). Chegou a 1,95 MB (8,6 mil chamados) em out/2026 →
  formato compacto v2 (`encodeRaw`/`decodeRaw` em `glpiTotalSync.js`: chamado = array, origem/técnicos = índices) caiu p/ ~0,9 MB; a
  cópia `'current'` do cache cru deixou de existir (só o resumo `'current'` continua). Cresce ~110 bytes por chamado.
  **Aviso automático**: passou de 1,5 milhão de caracteres, os Super Admins recebem no sininho (1/dia; `alertRawSize`).
- **Total de Chamados → "Chamados por origem da requisição"**: campo 9 do GLPI (Origem da requisição), só no Total (`withOrigin`);
  ranking do período (vale o filtro De/Até) + mês a mês das 6 maiores (resto em "Outras"). Decisão do Luiz: o "setor" é a Origem da requisição;
  botão "Só setores" (ligado por padrão) esconde os canais Helpdesk, E-Mail e Sem origem (`isChannelOrigin`, `sectorSeries`/`sectorMonthly`).
- Ideias não feitas: cartão aberto (CardModal) ao vivo; eventos do GLPI por departamento/entidade;
  descobrir quem cria chamados de feriado em massa.
