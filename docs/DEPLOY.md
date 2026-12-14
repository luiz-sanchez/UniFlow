# Manual de publicação do UniFlow

Como colocar uma mudança no ar com segurança, o que fazer quando algo dá
errado e como voltar atrás. Vale para qualquer pessoa da TI que publique o
app (https://uniflow.serfecaf.workers.dev).

> **Resumo de 30 segundos**
> 1. Commite tudo.
> 2. `npm run release` na raiz do projeto.
> 3. `git push origin main`.
> 4. Avise a equipe: **"feche e reabra a aba"**.

---

## 1. Antes de publicar

| Conferir | Como | Por quê |
|---|---|---|
| Alguém aprovou a mudança | Pergunte ao responsável (hoje o Luiz). Cada publicação é aprovada à parte. | Produção é usada pela escola inteira. |
| Testes passaram | `cd server && npm test` | É o mesmo que o GitHub Actions roda a cada push. |
| Tudo commitado | `git status` | O `release` recusa publicar com alteração solta. |
| Está na pasta certa | A raiz do projeto (onde fica o `wrangler.jsonc`) | Os comandos usam caminhos relativos. |

**Mudança com migração de banco** (arquivo novo em `migrations/`): leia a
migração mais uma vez. Ela vai rodar no banco de produção e **não tem
desfazer automático** (ver seção 5). Se a mudança troca o `JWT_SECRET`,
**pare**: trocar esse secret derruba a sessão de todo mundo de uma vez. Publique
antes a correção do app e só depois troque o secret (ver CLAUDE.md → Produção).

## 2. Publicar (o jeito normal)

Na raiz do projeto:

```bash
npm run release
```

O `scripts/release.mjs` faz tudo em ordem e **para no primeiro erro**, sem
publicar pela metade:

| Passo | O que faz | Se falhar |
|---|---|---|
| 1. Conta | `wrangler whoami` tem que mostrar a conta **helpdesk.ti@fecaf.com.br** (account `fc23b9ee…`). | Ver "Conta errada" na seção 4. |
| 2. Git limpo | Recusa alteração não commitada. | Commite. Só em emergência: `npm run release -- --allow-dirty`. |
| 3. Migrações | Se houver migração pendente: **backup do banco** e depois aplica. | O backup já está salvo; nada foi publicado. Ver seção 4. |
| 4. Build | `npm run build` gera `client/dist`. | Erro de código: corrija e rode de novo. |
| 5. Deploy | `wrangler deploy` sobe o Worker e as telas juntos. | Rode de novo; se persistir, seção 4. |
| 6. Produção | Espera até ~40 s o site servir a versão nova. | Aguarde 1 min e abra o site; às vezes só demora. |

No fim aparece `✔ no ar: https://uniflow.serfecaf.workers.dev (...)`.

## 3. Depois de publicar

1. **Envie ao GitHub**: `git push origin main`. O GitHub Actions roda os testes
   de novo.
2. **Avise a equipe**: "feche e reabra a aba". O app é instalado (PWA) e guarda a
   versão antiga até a aba ser reaberta.
3. **Telão na TV** (`/parisfe`): recarregue a página na TV (F5).
4. **Confira** a tela que mudou no próprio site de produção.
5. Mudança grande: registre no **CLAUDE.md** (seção "Outras funcionalidades") e,
   se for o caso, abra o chamado no GLPI (categoria UniFlow).

## 4. Quando dá errado

### Conta errada (erro 7403 ou "wrangler não está na conta certa")

O wrangler já trocou de conta sozinho algumas vezes, porque segue a conta
logada no navegador.

```bash
npx wrangler logout
npx wrangler login --browser=false
```

Copie o link que aparece, abra numa **janela anônima**, entre com
**helpdesk.ti@fecaf.com.br** e autorize em até ~2 minutos (depois disso o link
expira). Confira com `npx wrangler whoami` e rode o `release` de novo.

Às vezes o 7403 é passageiro: antes de trocar de conta, tente o mesmo comando
mais uma vez.

### Migração falhou

Nada foi publicado e o backup do momento está em
`Documentos\UniFlow-backups`. Leia o erro: na maioria das vezes é SQL inválido
ou uma coluna que já existe. Corrija a migração **com um número novo** (nunca
edite uma migração que já rodou em produção) e publique de novo.

### Build falhou

É erro no código das telas. Rode `npm run build` sozinho para ver a mensagem
inteira, corrija, commite e rode o `release`.

### "Produção ainda não serve a versão nova"

Quase sempre é demora da Cloudflare. Espere 1 minuto e abra o site. Se depois
de 5 minutos continuar na versão antiga, rode `npx wrangler deployments list` e
confira se a última publicação aparece com a sua hora.

### Publicou e o app quebrou

Volte para a versão anterior (seção 5) e só depois investigue com calma.

## 5. Voltar atrás

### O código (telas + servidor)

```bash
npx wrangler deployments list      # mostra as publicações, a mais nova embaixo
npx wrangler rollback              # volta para a publicação anterior
```

Para voltar a uma versão específica, use o ID que o `deployments list` mostra
em "Version(s)": `npx wrangler rollback <id-da-versão>`. Depois corrija o
código, commite e publique normalmente.

**Atenção**: o `rollback` volta o código, **não o banco**. Se a publicação
tinha migração, o banco continua com a mudança nova. Isso costuma ser seguro
quando a migração só **acrescenta** coisas (tabela, coluna, índice), porque o
código antigo simplesmente as ignora.

### O banco (último recurso)

Restaurar backup apaga o que foi gravado depois dele. Só com o ok do
responsável.

1. Pegue o backup em `Documentos\UniFlow-backups` (`uniflow-AAAA-MM-DD-HHMM.sql.gz`)
   e descompacte.
2. Restaure **num banco novo**, confira, e só então troque. Nunca por cima do de
   produção sem pensar:
   ```bash
   npx wrangler d1 execute <banco> --remote --file uniflow-AAAA-MM-DD-HHMM.sql
   ```
3. Linhas muito grandes (> ~100 KB) dão `SQLITE_TOOBIG`: divida em `INSERT` com
   `''` + `UPDATE coluna = coluna || 'pedaço'`.

## 6. Publicar à mão (se o `release` não puder rodar)

Mesmos passos do script, nesta ordem:

```bash
npx wrangler whoami                                   # CONFERIR a conta
npm run backup                                        # só se houver migração
npx wrangler d1 migrations apply uniflow --remote     # migração ANTES do deploy
npm run build                                         # gera client/dist
npx wrangler deploy                                   # sobe Worker + telas juntos
```

---

## Referência

### Backup do banco

`npm run backup` (`scripts/backup.mjs`): exporta o D1 de produção em SQL
compactado para `Documentos\UniFlow-backups`. Essa pasta fica fora do
repositório porque o backup tem dados sensíveis. Para usar outra pasta, defina
a variável `UNIFLOW_BACKUP_DIR`. O script mantém os 12 backups mais novos. O
`release` faz um backup sozinho antes de aplicar migração. Durante o export
(alguns segundos) o banco fica indisponível para consultas.

### Secrets de produção

Conferir os nomes (não mostra valores): `npx wrangler secret list`. Hoje são
12, entre eles `JWT_SECRET`, `VAULT_ENCRYPTION_KEY`, os do GLPI
(`GLPI_APP_TOKEN`, `GLPI_USER_TOKEN`), os do Gmail (`GMAIL_*`) e os da conta de
serviço do Google (`GOOGLE_*`).

Definir ou trocar: `npx wrangler secret put NOME` (pede o valor na hora, nunca
fica em arquivo). **Nunca** coloque secret no código, no `wrangler.jsonc` ou em
seed de migração. A chave do Cofre (`VAULT_ENCRYPTION_KEY`) não pode se perder:
sem ela as senhas do Cofre e das VLANs não abrem mais.

### Crons (5 de 5 usados — o limite da conta)

Configurados em `wrangler.jsonc` → `triggers.crons` e executados em
`server/src/worker.js` → `scheduled()`.

| Cron | O que roda |
|---|---|
| `* * * * *` | Backlog e filas do GLPI; leitura de e-mails (min. x3/x8); alertas do Google (1/16/31/46) |
| `*/15 * * * *` | SLA, resumos, Eventos do GLPI, envio de e-mails, avisos do checklist de segurança, limpeza de logs |
| `5,20,35,50 * * * *` | Cache de técnicos do GLPI (pesado) |
| `10,25,40,55 * * * *` | Total de Chamados do GLPI (pesado, 5 min depois do cache) |
| `0 12 * * SUN` | Grade de salas (Browser Rendering) |

Os passos pesados ficam em horários separados por causa do limite de **50
subrequests por execução** do plano grátis (cada consulta ao banco e cada
chamada ao GLPI conta). Uma sincronização nova e pesada não deve ser empilhada
num horário que já existe.

### Limites do plano grátis

| Recurso | Limite | Observação |
|---|---|---|
| Chamadas ao Worker | 100 mil/dia | Estourou = app fora do ar até 21h de Brasília |
| Subrequests | 50 por execução | Consulta ao banco conta |
| CPU | ~10 ms por chamada | Por isso o Excel é montado no navegador |
| D1 leituras | 5 milhões/dia | Tabela nova precisa de índice |
| D1 gravações | 100 mil/dia | Um backup + carga grava ~45 mil |
| Logs | 200 mil eventos/dia | Amostragem em 20% (`head_sampling_rate: 0.2`) |

Medir o uso: skill `/saude-cloudflare`. Ver logs ao vivo:
`npx wrangler tail --format json`.
