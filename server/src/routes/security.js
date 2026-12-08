import { Hono } from 'hono'
import { v4 as uuid } from 'uuid'
import { auth } from '../middleware/auth.js'
import { createNotification } from './notifications.js'
import { accessOf } from '../lib/permissions.js'
import { readAlertsStatus, claimAlertsSync, syncGoogleAlerts, alertsStale, alertsConfigured } from '../lib/googleAlerts.js'
import { broadcastLive } from '../lib/liveHub.js'

// Gestão → Segurança (módulo `security`; o portão do worker.js barra quem não tem o
// módulo e quem só tem "ver" tentando escrever). Três partes:
//  - checklist com prazos (item que se repete volta sozinho ao ser marcado como feito);
//  - e-mails suspeitos reportados por qualquer pessoa (o reporte em si entra por
//    /api/phishing-reports, aberto a todos) + simulações feitas fora do UniFlow;
//  - alertas da Central de alertas do Google (lib/googleAlerts.js).
const app = new Hono()
app.use('*', auth)

export const AREAS = ['acesso', 'backup', 'atualizacao', 'resposta', 'pessoas', 'outro']
export const TASK_STATUSES = ['pendente', 'andamento', 'feito']
export const REPORT_STATUSES = ['novo', 'golpe', 'seguro', 'simulacao']
const REPORT_LABEL = { golpe: 'é golpe', seguro: 'é seguro', simulacao: 'era uma simulação da TI' }

const clean = (v, max) => {
  const s = typeof v === 'string' ? v.replace(/[ \t]+/g, ' ').trim() : (typeof v === 'number' ? String(v) : '')
  return s ? s.slice(0, max) : null
}
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const intOrNull = (v, min, max) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined
}
// "Hoje" em Brasília (UTC-3), como o resto do app.
export const todayBr = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  t.setUTCDate(Math.min(d, last))
  return t.toISOString().slice(0, 10)
}

// Quem pode ser responsável: quem enxerga a tela (Super Admin ou cargo com o módulo).
async function securityPeople(db) {
  return db.prepare(`SELECT u.id, u.name, u.email FROM users u LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.blocked_at IS NULL AND (u.system_role = 'super_admin' OR json_extract(r.permissions, '$.security') IN ('view', 'edit'))
    ORDER BY u.name COLLATE NOCASE`).all()
}

// GET / — tudo da tela
app.get('/', async c => {
  const db = c.get('db')
  const [tasks, log, reports, campaigns, alerts, people, status] = await Promise.all([
    db.prepare(`SELECT t.*, u.name AS owner_name, d.name AS last_done_by_name FROM security_tasks t
      LEFT JOIN users u ON u.id = t.owner_id LEFT JOIN users d ON d.id = t.last_done_by
      ORDER BY t.status = 'feito', t.due_on IS NULL, t.due_on, t.sort`).all(),
    db.prepare(`SELECT l.*, u.name AS done_by_name FROM security_task_log l LEFT JOIN users u ON u.id = l.done_by
      ORDER BY l.done_on DESC, l.created_at DESC LIMIT 300`).all(),
    db.prepare(`SELECT p.*, u.name AS reporter_name, u.email AS reporter_email, a.name AS answered_by_name FROM phishing_reports p
      LEFT JOIN users u ON u.id = p.reporter_id LEFT JOIN users a ON a.id = p.answered_by
      ORDER BY p.status != 'novo', p.created_at DESC LIMIT 500`).all(),
    db.prepare('SELECT * FROM phishing_campaigns ORDER BY held_on DESC LIMIT 200').all(),
    db.prepare(`SELECT g.alert_id, g.type, g.source, g.severity, g.email, g.create_time, g.details, g.seen_at, u.name AS seen_by_name
      FROM google_alerts g LEFT JOIN users u ON u.id = g.seen_by ORDER BY g.create_time DESC LIMIT 300`).all(),
    securityPeople(db),
    readAlertsStatus(db),
  ])
  // Abriu a tela e a última leitura dos alertas tem +15 min: lê de novo em segundo plano.
  if (alertsConfigured(c.env) && alertsStale(status) && await claimAlertsSync(db)) {
    const p = syncGoogleAlerts(c.env, db).then(st => { if (st.ok && st.fresh) return broadcastLive(c.env, { r: 'security' }) }).catch(() => {})
    try { c.executionCtx.waitUntil(p) } catch { /* fora do Worker (testes) */ }
  }
  return c.json({ tasks, log, reports, campaigns, alerts, people, alertsStatus: status, today: todayBr() })
})

// ── Checklist ───────────────────────────────────────────────────────────────
function readTask(b, current = {}) {
  const f = {
    title: b.title !== undefined ? clean(b.title, 200) : current.title,
    details: b.details !== undefined ? clean(b.details, 2000) : current.details,
    area: b.area !== undefined ? b.area : (current.area || 'outro'),
    policy: b.policy !== undefined ? clean(b.policy, 40) : current.policy,
    owner_id: b.owner_id !== undefined ? (clean(b.owner_id, 80)) : current.owner_id,
    due_on: b.due_on !== undefined ? (b.due_on || null) : current.due_on,
    every_months: b.every_months !== undefined ? intOrNull(b.every_months, 1, 36) : (current.every_months ?? null),
    status: b.status !== undefined ? b.status : (current.status || 'pendente'),
    evidence: b.evidence !== undefined ? clean(b.evidence, 2000) : current.evidence,
  }
  if (!f.title) return { error: 'Escreva o que precisa ser feito.' }
  if (!AREAS.includes(f.area)) return { error: 'Área inválida.' }
  if (f.due_on !== null && f.due_on !== undefined && !isDate(f.due_on)) return { error: 'Prazo inválido.' }
  if (f.every_months === undefined) return { error: 'Repetição inválida (1 a 36 meses).' }
  if (!TASK_STATUSES.includes(f.status)) return { error: 'Situação inválida.' }
  for (const k of Object.keys(f)) if (f[k] === undefined) f[k] = null // item novo: campos não enviados
  return { f }
}

app.post('/tasks', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const { f, error } = readTask(await c.req.json().catch(() => ({})))
  if (error) return c.json({ error }, 400)
  if (f.status === 'feito') f.status = 'pendente' // "feito" só pelo botão (que guarda no histórico)
  const id = uuid()
  const sort = (await db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM security_tasks').get())?.n || 1
  await db.prepare(`INSERT INTO security_tasks (id, title, details, area, policy, owner_id, due_on, every_months, status, evidence, sort, created_by, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
    .run(id, f.title, f.details, f.area, f.policy, f.owner_id, f.due_on, f.every_months, f.status, f.evidence, sort, user.id, user.id)
  return c.json(await db.prepare('SELECT * FROM security_tasks WHERE id = ?').get(id), 201)
})

app.put('/tasks/:id', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const cur = await db.prepare('SELECT * FROM security_tasks WHERE id = ?').get(c.req.param('id'))
  if (!cur) return c.json({ error: 'Item não encontrado' }, 404)
  const b = await c.req.json().catch(() => ({}))
  if (b.status === 'feito' && cur.status !== 'feito') return c.json({ error: 'Use "Marcar como feito".' }, 400)
  const { f, error } = readTask(b, cur)
  if (error) return c.json({ error }, 400)
  // Prazo mudou → pode avisar de novo quando atrasar.
  const notified = f.due_on !== cur.due_on ? null : cur.notified_due
  await db.prepare(`UPDATE security_tasks SET title = ?, details = ?, area = ?, policy = ?, owner_id = ?, due_on = ?, every_months = ?, status = ?,
    evidence = ?, notified_due = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(f.title, f.details, f.area, f.policy, f.owner_id, f.due_on, f.every_months, f.status, f.evidence, notified, user.id, cur.id)
  return c.json(await db.prepare('SELECT * FROM security_tasks WHERE id = ?').get(cur.id))
})

// POST /tasks/:id/done {evidence, done_on?} — guarda no histórico; se repete, o prazo anda.
app.post('/tasks/:id/done', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const cur = await db.prepare('SELECT * FROM security_tasks WHERE id = ?').get(c.req.param('id'))
  if (!cur) return c.json({ error: 'Item não encontrado' }, 404)
  const b = await c.req.json().catch(() => ({}))
  const today = todayBr()
  const doneOn = b.done_on === undefined || b.done_on === '' ? today : b.done_on
  if (!isDate(doneOn) || doneOn > today) return c.json({ error: 'Data inválida (não pode ser no futuro).' }, 400)
  const evidence = clean(b.evidence, 2000)
  if (!evidence) return c.json({ error: 'Conte como foi feito (fica no histórico).' }, 400)
  const next = cur.every_months ? addMonths(doneOn, cur.every_months) : null
  await db.batch([
    { sql: 'INSERT INTO security_task_log (id, task_id, done_on, done_by, evidence) VALUES (?, ?, ?, ?, ?)', args: [uuid(), cur.id, doneOn, user.id, evidence] },
    cur.every_months
      ? { sql: `UPDATE security_tasks SET status = 'pendente', due_on = ?, evidence = NULL, last_done_on = ?, last_done_by = ?, notified_due = NULL,
          updated_by = ?, updated_at = datetime('now') WHERE id = ?`, args: [next, doneOn, user.id, user.id, cur.id] }
      : { sql: `UPDATE security_tasks SET status = 'feito', evidence = ?, last_done_on = ?, last_done_by = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`,
          args: [evidence, doneOn, user.id, user.id, cur.id] },
  ])
  return c.json(await db.prepare('SELECT * FROM security_tasks WHERE id = ?').get(cur.id))
})

// POST /tasks/:id/reopen — item de uma vez só que foi marcado como feito sem querer
app.post('/tasks/:id/reopen', async c => {
  const db = c.get('db')
  const cur = await db.prepare('SELECT * FROM security_tasks WHERE id = ?').get(c.req.param('id'))
  if (!cur) return c.json({ error: 'Item não encontrado' }, 404)
  await db.prepare(`UPDATE security_tasks SET status = 'pendente', updated_by = ?, updated_at = datetime('now') WHERE id = ?`).run(c.get('user').id, cur.id)
  return c.json({ ok: true })
})

app.delete('/tasks/:id', async c => {
  const db = c.get('db')
  const id = c.req.param('id')
  const r = await db.prepare('DELETE FROM security_tasks WHERE id = ?').run(id)
  if (!r.changes && !r.meta?.changes) return c.json({ error: 'Item não encontrado' }, 404)
  await db.prepare('DELETE FROM security_task_log WHERE task_id = ?').run(id)
  return c.json({ ok: true })
})

// ── E-mails suspeitos: resposta da TI ───────────────────────────────────────
app.put('/reports/:id', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const cur = await db.prepare('SELECT * FROM phishing_reports WHERE id = ?').get(c.req.param('id'))
  if (!cur) return c.json({ error: 'Reporte não encontrado' }, 404)
  const b = await c.req.json().catch(() => ({}))
  if (!REPORT_STATUSES.includes(b.status) || b.status === 'novo') return c.json({ error: 'Escolha: é golpe, é seguro ou era simulação.' }, 400)
  const answer = clean(b.answer, 1000)
  await db.prepare(`UPDATE phishing_reports SET status = ?, answer = ?, answered_by = ?, answered_at = datetime('now') WHERE id = ?`)
    .run(b.status, answer, user.id, cur.id)
  // Quem reportou fica sabendo (só na 1ª resposta ou quando o veredito muda).
  if (cur.status !== b.status) {
    const subj = cur.subject ? `"${cur.subject.slice(0, 60)}"` : 'que você reportou'
    await createNotification(db, cur.reporter_id, 'security', `E-mail ${subj}: ${REPORT_LABEL[b.status]}`,
      answer || (b.status === 'golpe' ? 'Não clique em links nem responda. Pode apagar.' : b.status === 'seguro' ? 'Pode usar normalmente.' : 'Obrigado por reportar: era um teste da TI.'),
      '/?reportar=meus')
  }
  return c.json({ ok: true })
})

app.delete('/reports/:id', async c => {
  const db = c.get('db')
  if ((await accessOf(c))?.systemRole !== 'super_admin') {
    return c.json({ error: 'Só o Super Admin apaga reportes.' }, 403)
  }
  await db.prepare('DELETE FROM phishing_reports WHERE id = ?').run(c.req.param('id'))
  return c.json({ ok: true })
})

// ── Simulações (feitas fora do UniFlow; só o resultado) ─────────────────────
function readCampaign(b) {
  const f = {
    held_on: b.held_on, name: clean(b.name, 160),
    recipients: intOrNull(b.recipients, 0, 100000), clicked: intOrNull(b.clicked, 0, 100000), reported: intOrNull(b.reported, 0, 100000),
    notes: clean(b.notes, 1000),
  }
  if (!isDate(f.held_on)) return { error: 'Informe a data da simulação.' }
  if (!f.name) return { error: 'Dê um nome à simulação.' }
  if ([f.recipients, f.clicked, f.reported].includes(undefined)) return { error: 'Números inválidos.' }
  if (f.recipients != null && ((f.clicked ?? 0) > f.recipients || (f.reported ?? 0) > f.recipients)) return { error: 'Clicaram/reportaram não pode passar de quantos receberam.' }
  return { f }
}
app.post('/campaigns', async c => {
  const db = c.get('db')
  const { f, error } = readCampaign(await c.req.json().catch(() => ({})))
  if (error) return c.json({ error }, 400)
  const id = uuid()
  await db.prepare('INSERT INTO phishing_campaigns (id, held_on, name, recipients, clicked, reported, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, f.held_on, f.name, f.recipients, f.clicked, f.reported, f.notes, c.get('user').id)
  return c.json({ id }, 201)
})
app.put('/campaigns/:id', async c => {
  const db = c.get('db')
  const { f, error } = readCampaign(await c.req.json().catch(() => ({})))
  if (error) return c.json({ error }, 400)
  const r = await db.prepare('UPDATE phishing_campaigns SET held_on = ?, name = ?, recipients = ?, clicked = ?, reported = ?, notes = ? WHERE id = ?')
    .run(f.held_on, f.name, f.recipients, f.clicked, f.reported, f.notes, c.req.param('id'))
  if (!r.changes && !r.meta?.changes) return c.json({ error: 'Simulação não encontrada' }, 404)
  return c.json({ ok: true })
})
app.delete('/campaigns/:id', async c => {
  await c.get('db').prepare('DELETE FROM phishing_campaigns WHERE id = ?').run(c.req.param('id'))
  return c.json({ ok: true })
})

// ── Alertas do Google ───────────────────────────────────────────────────────
app.post('/alerts/sync', async c => {
  const db = c.get('db')
  if (!(await claimAlertsSync(db))) return c.json({ error: 'Já está lendo os alertas. Tente em instantes.' }, 409)
  const st = await syncGoogleAlerts(c.env, db)
  return c.json({ status: st }, st.ok ? 200 : 502)
})
app.put('/alerts/:id/seen', async c => {
  const db = c.get('db')
  const b = await c.req.json().catch(() => ({}))
  const r = b.seen === false
    ? await db.prepare('UPDATE google_alerts SET seen_at = NULL, seen_by = NULL WHERE alert_id = ?').run(c.req.param('id'))
    : await db.prepare("UPDATE google_alerts SET seen_at = datetime('now'), seen_by = ? WHERE alert_id = ?").run(c.get('user').id, c.req.param('id'))
  if (!r.changes && !r.meta?.changes) return c.json({ error: 'Alerta não encontrado' }, 404)
  return c.json({ ok: true })
})

// ── Aviso diário de item atrasado (cron de 15 min, às 08:00 de Brasília) ────
// 1 aviso por prazo: ao responsável ou, sem responsável, aos Super Admins.
export async function runSecurityReminders(db) {
  const today = todayBr()
  const late = await db.prepare(`SELECT id, title, owner_id, due_on FROM security_tasks
    WHERE status != 'feito' AND due_on IS NOT NULL AND due_on < ? AND (notified_due IS NULL OR notified_due != due_on) LIMIT 20`).all(today)
  if (!late.length) return 0
  const admins = late.some(t => !t.owner_id)
    ? await db.prepare("SELECT id FROM users WHERE system_role = 'super_admin' AND blocked_at IS NULL").all()
    : []
  const stmts = []
  for (const t of late) {
    const to = t.owner_id ? [t.owner_id] : admins.map(a => a.id)
    const br = t.due_on.split('-').reverse().join('/')
    for (const uid of to) {
      stmts.push({ sql: 'INSERT INTO notifications (id, user_id, type, title, content, link) VALUES (?, ?, ?, ?, ?, ?)',
        args: [uuid(), uid, 'security', `Segurança atrasada: ${t.title.slice(0, 80)}`, `O prazo era ${br}.`, '/gestao/seguranca'] })
    }
    stmts.push({ sql: 'UPDATE security_tasks SET notified_due = due_on WHERE id = ?', args: [t.id] })
  }
  await db.batch(stmts)
  return late.length
}

export default app
