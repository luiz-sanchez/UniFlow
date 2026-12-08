// E2E: Gestão → Segurança (/api/security) — checklist, e-mails suspeitos (reportar é
// aberto a todos em /api/phishing-reports) e simulações. Os alertas do Google estão em
// google-alerts-e2e.mjs (precisa do Google de mentira).
//   cd server && node test-e2e/node-server.mjs
//   node test-e2e/security-center-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = (id, name = id) => new SignJWT({ id, name, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), ana: await tok('u-ana', 'Analista'), colab: await tok('u-col', 'Colab'), aud: await tok('u-aud') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
const mock = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
const sql = (q, args = []) => mock('/__mock/sql', { sql: q, args })
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }
const todayBr = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
const notifsOf = async who => (await call(who, 'GET', '/api/notifications')).j?.notifications || []

// ── Acesso ──────────────────────────────────────────────────────────────────
let r = await call('admin', 'GET', '/api/security')
expect('Super Admin abre a tela', r.s, 200)
expect('vem com os 7 itens iniciais', r.j?.tasks?.filter(t => t.id.startsWith('sec-')).length, 7)
expect('Analista consulta', (await call('ana', 'GET', '/api/security')).s, 200)
expect('Auditor consulta', (await call('aud', 'GET', '/api/security')).s, 200)
expect('Colaborador não vê a tela', (await call('colab', 'GET', '/api/security')).s, 403)
expect('Analista (só ver) não cria item', (await call('ana', 'POST', '/api/security/tasks', { title: 'X' })).s, 403)
expect('responsáveis = quem vê a tela (sem o colaborador)', r.j?.people?.some(p => p.id === 'u-col'), false)

// ── Checklist ───────────────────────────────────────────────────────────────
expect('item sem título = 400', (await call('admin', 'POST', '/api/security/tasks', { title: ' ' })).s, 400)
expect('repetição inválida = 400', (await call('admin', 'POST', '/api/security/tasks', { title: 'X', every_months: 99 })).s, 400)
r = await call('admin', 'POST', '/api/security/tasks', { title: 'Treinar a equipe nova', area: 'pessoas', owner_id: 'u-ana', due_on: '2026-01-10' })
expect('cria item de uma vez só', r.s, 201)
const once = r.j.id
r = await call('admin', 'PUT', `/api/security/tasks/${once}`, { status: 'andamento' })
expect('muda para "em andamento"', r.j?.status, 'andamento')
expect('"feito" pelo editar = 400 (só pelo botão)', (await call('admin', 'PUT', `/api/security/tasks/${once}`, { status: 'feito' })).s, 400)
expect('feito sem contar como = 400', (await call('admin', 'POST', `/api/security/tasks/${once}/done`, { evidence: '' })).s, 400)
expect('feito no futuro = 400', (await call('admin', 'POST', `/api/security/tasks/${once}/done`, { evidence: 'ok', done_on: '2099-01-01' })).s, 400)
r = await call('admin', 'POST', `/api/security/tasks/${once}/done`, { evidence: 'Treinamento dado na sala 3' })
expect('item de uma vez só fica "feito"', [r.j?.status, r.j?.evidence, r.j?.last_done_on], ['feito', 'Treinamento dado na sala 3', todayBr()])
expect('reabrir volta para "falta fazer"', (await call('admin', 'POST', `/api/security/tasks/${once}/reopen`)).s, 200)

r = await call('admin', 'POST', `/api/security/tasks/sec-backup-restore/done`, { evidence: 'Restaurei a pasta Financeiro', done_on: '2026-01-31' })
expect('item que repete: prazo anda 3 meses (fim de mês ajustado)', [r.j?.status, r.j?.due_on, r.j?.last_done_on, r.j?.evidence], ['pendente', '2026-04-30', '2026-01-31', null])
r = await call('admin', 'POST', `/api/security/tasks/sec-patch-kev/done`, { evidence: 'Firewall atualizado', done_on: '2026-01-31' })
expect('todo mês: 31/01 → 28/02', r.j?.due_on, '2026-02-28')
r = await call('admin', 'GET', '/api/security')
expect('histórico guarda a vez', r.j?.log?.filter(l => l.task_id === 'sec-backup-restore').map(l => [l.done_on, l.evidence, l.done_by_name]), [['2026-01-31', 'Restaurei a pasta Financeiro', 'Teste Live']])

// Aviso de atrasado (cron de 15 min às 11h UTC): 1 por prazo, para o responsável
await sql("UPDATE security_tasks SET due_on = '2026-01-05', owner_id = 'u-ana', notified_due = NULL WHERE id = ?", [once])
await sql("UPDATE security_tasks SET due_on = '2099-01-01' WHERE id LIKE 'sec-%'")
await sql("UPDATE security_tasks SET due_on = '2026-01-06', owner_id = NULL, notified_due = NULL WHERE id = 'sec-vault-review'")
await mock('/__mock/cron', { cron: '*/15 * * * *', minute: 0, hour: 11 })
let n = (await notifsOf('ana')).filter(x => x.title.startsWith('Segurança atrasada'))
expect('responsável avisado do atraso', n.map(x => x.title), ['Segurança atrasada: Treinar a equipe nova'])
n = (await notifsOf('admin')).filter(x => x.title.startsWith('Segurança atrasada'))
expect('sem responsável: avisa o Super Admin', n.map(x => x.title), ['Segurança atrasada: Revisar quem tem acesso ao Cofre de Senhas'])
await mock('/__mock/cron', { cron: '*/15 * * * *', minute: 0, hour: 11 })
expect('não avisa de novo no mesmo prazo', (await notifsOf('ana')).filter(x => x.title.startsWith('Segurança atrasada')).length, 1)
await call('admin', 'PUT', `/api/security/tasks/${once}`, { due_on: '2026-01-07' })
await mock('/__mock/cron', { cron: '*/15 * * * *', minute: 0, hour: 11 })
expect('prazo mudou e venceu de novo: avisa de novo', (await notifsOf('ana')).filter(x => x.title.startsWith('Segurança atrasada')).length, 2)

expect('Analista não exclui', (await call('ana', 'DELETE', `/api/security/tasks/${once}`)).s, 403)
expect('Super Admin exclui', (await call('admin', 'DELETE', `/api/security/tasks/${once}`)).s, 200)
expect('histórico do item some junto', (await sql('SELECT COUNT(*) AS n FROM security_task_log WHERE task_id = ?', [once]))[0].n, 0)

// ── E-mails suspeitos ───────────────────────────────────────────────────────
expect('reporte vazio = 400', (await call('colab', 'POST', '/api/phishing-reports', { description: 'x' })).s, 400)
r = await call('colab', 'POST', '/api/phishing-reports', { sender: 'suporte@banco-falso.com', subject: 'Sua senha expira hoje', received_on: '2026-12-01', description: 'pede senha num link' })
expect('colaborador (sem a tela) reporta', r.s, 201)
const rep = r.j.id
n = (await notifsOf('admin')).filter(x => x.title.startsWith('E-mail suspeito reportado'))
expect('Super Admin avisado no sininho', n.length, 1)
expect('Analista (só ver) não é avisado', (await notifsOf('ana')).some(x => x.title.startsWith('E-mail suspeito reportado')), false)
r = await call('colab', 'GET', '/api/phishing-reports/mine')
expect('aparece em "Seus reportes"', r.j?.map(x => [x.subject, x.status]), [['Sua senha expira hoje', 'novo']])
expect('outra pessoa não vê os reportes dele', (await call('ana', 'GET', '/api/phishing-reports/mine')).j?.length, 0)
r = await call('admin', 'GET', '/api/security')
expect('TI vê o reporte com o nome de quem mandou', r.j?.reports?.map(x => [x.reporter_name, x.status]), [['Colab', 'novo']])
expect('Analista (só ver) não responde', (await call('ana', 'PUT', `/api/security/reports/${rep}`, { status: 'golpe' })).s, 403)
expect('resposta sem veredito = 400', (await call('admin', 'PUT', `/api/security/reports/${rep}`, { status: 'novo' })).s, 400)
r = await call('admin', 'PUT', `/api/security/reports/${rep}`, { status: 'golpe', answer: 'Golpe. Bloqueamos o remetente.' })
expect('TI responde "é golpe"', r.s, 200)
n = (await notifsOf('colab')).filter(x => x.title.includes('é golpe'))
expect('quem reportou recebe a resposta', n.map(x => [x.content, x.link]), [['Golpe. Bloqueamos o remetente.', '/?reportar=meus']])
r = await call('colab', 'GET', '/api/phishing-reports/mine')
expect('"Seus reportes" mostra a resposta', [r.j?.[0]?.status, r.j?.[0]?.answer], ['golpe', 'Golpe. Bloqueamos o remetente.'])
await call('admin', 'PUT', `/api/security/reports/${rep}`, { status: 'golpe', answer: 'Golpe. Bloqueamos o remetente para todos.' })
expect('mudar só o recado não avisa de novo', (await notifsOf('colab')).filter(x => x.title.includes('é golpe')).length, 1)
// limite por dia
await sql("INSERT INTO phishing_reports (id, reporter_id, subject) SELECT 'flood-' || value, 'u-col', 'x' FROM json_each('[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19]')")
expect('mais de 20 em 24 h = 429', (await call('colab', 'POST', '/api/phishing-reports', { subject: 'mais um' })).s, 429)
await sql("DELETE FROM phishing_reports WHERE id LIKE 'flood-%'")
expect('Auditor não apaga reporte', (await call('aud', 'DELETE', `/api/security/reports/${rep}`)).s, 403)
expect('Super Admin apaga reporte', (await call('admin', 'DELETE', `/api/security/reports/${rep}`)).s, 200)

// ── Simulações ──────────────────────────────────────────────────────────────
expect('simulação sem data = 400', (await call('admin', 'POST', '/api/security/campaigns', { name: 'X' })).s, 400)
expect('clicaram > receberam = 400', (await call('admin', 'POST', '/api/security/campaigns', { name: 'X', held_on: '2026-11-10', recipients: 10, clicked: 11 })).s, 400)
r = await call('admin', 'POST', '/api/security/campaigns', { name: 'Falso aviso de senha', held_on: '2026-11-10', recipients: 120, clicked: 14, reported: 31 })
expect('registra simulação', r.s, 201)
const camp = r.j.id
r = await call('admin', 'GET', '/api/security')
expect('simulação aparece', r.j?.campaigns?.map(c => [c.name, c.recipients, c.clicked, c.reported]), [['Falso aviso de senha', 120, 14, 31]])
expect('exclui simulação', (await call('admin', 'DELETE', `/api/security/campaigns/${camp}`)).s, 200)

// ── Limpa (as próximas suítes contam avisos do sininho) ─────────────────────
await sql("DELETE FROM notifications WHERE link LIKE '/gestao/seguranca%' OR link = '/?reportar=meus'")
await sql('DELETE FROM phishing_reports'); await sql('DELETE FROM security_task_log')

process.exit(ok ? 0 : 1)
