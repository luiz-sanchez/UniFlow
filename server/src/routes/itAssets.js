import { Hono } from 'hono'
import { v4 as uuid } from 'uuid'
import { auth } from '../middleware/auth.js'
import { normalizeLink, isLinkError } from '../lib/safeUrl.js'
import { todayBr, addMonths } from './security.js'

// Gestão → Ativos e riscos (módulo `security`: o portão do worker.js barra quem não
// tem o módulo e quem só tem "ver" tentando escrever). Ativos = tudo de que a TI
// depende; cada ativo tem riscos (chance × impacto). Um risco pode virar item do
// checklist da Segurança, que já cobra o prazo sozinho.
const app = new Hono()
app.use('*', auth)

export const KINDS = ['servidor', 'rede', 'sistema', 'conta', 'nuvem', 'outro']
export const RISK_STATUSES = ['aberto', 'tratando', 'aceito', 'resolvido']
const YES_NO = ['sim', 'nao', 'nao_sei']
const BACKUP = ['sim', 'nao', 'nao_se_aplica', 'nao_sei']

const clean = (v, max) => {
  const s = typeof v === 'string' ? v.replace(/[ \t]+/g, ' ').trim() : (typeof v === 'number' ? String(v) : '')
  return s ? s.slice(0, max) : null
}
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const intIn = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : undefined }
const choice = (v, list) => (v === '' || v === null ? null : list.includes(v) ? v : undefined)

async function people(db) {
  return db.prepare(`SELECT u.id, u.name FROM users u LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.blocked_at IS NULL AND (u.system_role = 'super_admin' OR json_extract(r.permissions, '$.security') IN ('view', 'edit'))
    ORDER BY u.name COLLATE NOCASE`).all()
}
async function validOwner(db, id) {
  if (!id) return true
  return !!(await db.prepare('SELECT id FROM users WHERE id = ?').get(id))
}

// GET / — tudo da tela
app.get('/', async c => {
  const db = c.get('db')
  const [assets, risks, team] = await Promise.all([
    db.prepare(`SELECT a.*, u.name AS owner_name FROM it_assets a LEFT JOIN users u ON u.id = a.owner_id
      ORDER BY a.criticality DESC, a.name COLLATE NOCASE LIMIT 1000`).all(),
    db.prepare(`SELECT r.*, a.name AS asset_name, a.criticality AS asset_criticality, u.name AS owner_name,
        t.status AS task_status, t.due_on AS task_due_on
      FROM it_asset_risks r JOIN it_assets a ON a.id = r.asset_id
      LEFT JOIN users u ON u.id = r.owner_id LEFT JOIN security_tasks t ON t.id = r.task_id
      ORDER BY r.status = 'resolvido', r.likelihood * r.impact DESC, r.created_at LIMIT 3000`).all(),
    people(db),
  ])
  return c.json({ assets, risks, people: team, today: todayBr() })
})

// GET /export?format=json — o Excel é montado no navegador
app.get('/export', async c => {
  const db = c.get('db')
  const [assets, risks] = await Promise.all([
    db.prepare(`SELECT a.*, u.name AS owner_name FROM it_assets a LEFT JOIN users u ON u.id = a.owner_id ORDER BY a.criticality DESC, a.name COLLATE NOCASE`).all(),
    db.prepare(`SELECT r.*, a.name AS asset_name, u.name AS owner_name FROM it_asset_risks r JOIN it_assets a ON a.id = r.asset_id
      LEFT JOIN users u ON u.id = r.owner_id ORDER BY r.likelihood * r.impact DESC, a.name COLLATE NOCASE`).all(),
  ])
  return c.json({ assets, risks, today: todayBr() })
})

// ── Riscos (antes de /:id) ──────────────────────────────────────────────────
function readRisk(b, cur = {}) {
  const has = k => b[k] !== undefined
  const f = {
    asset_id: has('asset_id') ? clean(b.asset_id, 64) : cur.asset_id,
    title: has('title') ? clean(b.title, 300) : cur.title,
    likelihood: has('likelihood') ? intIn(b.likelihood, 1, 3) : (cur.likelihood ?? 2),
    impact: has('impact') ? intIn(b.impact, 1, 3) : (cur.impact ?? 2),
    status: has('status') ? (RISK_STATUSES.includes(b.status) ? b.status : undefined) : (cur.status || 'aberto'),
    treatment: has('treatment') ? clean(b.treatment, 2000) : cur.treatment,
    owner_id: has('owner_id') ? (b.owner_id || null) : cur.owner_id,
    due_on: has('due_on') ? (b.due_on || null) : cur.due_on,
  }
  if (!f.title) return { error: 'Escreva o que pode acontecer.' }
  if (!f.asset_id) return { error: 'Escolha o ativo.' }
  if (f.likelihood === undefined || f.impact === undefined) return { error: 'Chance e impacto vão de 1 a 3.' }
  if (f.status === undefined) return { error: 'Situação inválida.' }
  if (f.due_on && !isDate(f.due_on)) return { error: 'Prazo inválido.' }
  if (f.status === 'aceito' && !f.treatment) return { error: 'Para aceitar o risco, escreva o porquê.' }
  for (const k of Object.keys(f)) if (f[k] === undefined) f[k] = null
  return { f }
}

app.post('/risks', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const { f, error } = readRisk(await c.req.json().catch(() => ({})))
  if (error) return c.json({ error }, 400)
  if (!(await db.prepare('SELECT id FROM it_assets WHERE id = ?').get(f.asset_id))) return c.json({ error: 'Ativo não encontrado' }, 404)
  if (!(await validOwner(db, f.owner_id))) return c.json({ error: 'Responsável inválido.' }, 400)
  const id = uuid()
  await db.prepare(`INSERT INTO it_asset_risks (id, asset_id, title, likelihood, impact, status, treatment, owner_id, due_on, created_by, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
    .run(id, f.asset_id, f.title, f.likelihood, f.impact, f.status, f.treatment, f.owner_id, f.due_on, user.id, user.id)
  return c.json({ id }, 201)
})

app.put('/risks/:id', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const cur = await db.prepare('SELECT * FROM it_asset_risks WHERE id = ?').get(c.req.param('id'))
  if (!cur) return c.json({ error: 'Risco não encontrado' }, 404)
  const { f, error } = readRisk(await c.req.json().catch(() => ({})), cur)
  if (error) return c.json({ error }, 400)
  if (f.asset_id !== cur.asset_id && !(await db.prepare('SELECT id FROM it_assets WHERE id = ?').get(f.asset_id))) return c.json({ error: 'Ativo não encontrado' }, 404)
  if (f.owner_id !== cur.owner_id && !(await validOwner(db, f.owner_id))) return c.json({ error: 'Responsável inválido.' }, 400)
  await db.prepare(`UPDATE it_asset_risks SET asset_id = ?, title = ?, likelihood = ?, impact = ?, status = ?, treatment = ?, owner_id = ?, due_on = ?,
    updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(f.asset_id, f.title, f.likelihood, f.impact, f.status, f.treatment, f.owner_id, f.due_on, user.id, cur.id)
  return c.json({ ok: true })
})

app.delete('/risks/:id', async c => {
  const r = await c.get('db').prepare('DELETE FROM it_asset_risks WHERE id = ?').run(c.req.param('id'))
  if (!r.changes && !r.meta?.changes) return c.json({ error: 'Risco não encontrado' }, 404)
  return c.json({ ok: true })
})

// POST /risks/:id/task — vira item do checklist da Segurança (prazo = o do risco ou +1 mês)
app.post('/risks/:id/task', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const risk = await db.prepare(`SELECT r.*, a.name AS asset_name FROM it_asset_risks r JOIN it_assets a ON a.id = r.asset_id WHERE r.id = ?`).get(c.req.param('id'))
  if (!risk) return c.json({ error: 'Risco não encontrado' }, 404)
  if (risk.task_id && (await db.prepare('SELECT id FROM security_tasks WHERE id = ?').get(risk.task_id))) {
    return c.json({ error: 'Este risco já virou item do checklist.', task_id: risk.task_id }, 409)
  }
  const taskId = uuid()
  const due = risk.due_on || addMonths(todayBr(), 1)
  const title = `${risk.asset_name}: ${risk.title}`.slice(0, 200)
  const details = [risk.treatment, 'Criado a partir de Ativos e riscos.'].filter(Boolean).join('\n\n').slice(0, 2000)
  const sort = (await db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM security_tasks').get())?.n || 1
  await db.batch([
    { sql: `INSERT INTO security_tasks (id, title, details, area, owner_id, due_on, status, sort, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, 'outro', ?, ?, 'pendente', ?, ?, ?, datetime('now'))`, args: [taskId, title, details, risk.owner_id, due, sort, user.id, user.id] },
    { sql: `UPDATE it_asset_risks SET task_id = ?, status = CASE WHEN status = 'aberto' THEN 'tratando' ELSE status END,
        updated_by = ?, updated_at = datetime('now') WHERE id = ?`, args: [taskId, user.id, risk.id] },
  ])
  return c.json({ task_id: taskId, due_on: due }, 201)
})

// ── Ativos ──────────────────────────────────────────────────────────────────
function readAsset(b, cur = {}) {
  const has = k => b[k] !== undefined
  const link = has('link') ? normalizeLink(b.link) : cur.link
  if (isLinkError(link)) return { error: link.error }
  const f = {
    name: has('name') ? clean(b.name, 160) : cur.name,
    kind: has('kind') ? (KINDS.includes(b.kind) ? b.kind : undefined) : (cur.kind || 'outro'),
    location: has('location') ? clean(b.location, 160) : cur.location,
    owner_id: has('owner_id') ? (b.owner_id || null) : cur.owner_id,
    criticality: has('criticality') ? intIn(b.criticality, 1, 4) : (cur.criticality ?? 2),
    personal_data: has('personal_data') ? choice(b.personal_data, YES_NO) : cur.personal_data,
    backup: has('backup') ? choice(b.backup, BACKUP) : cur.backup,
    depends_on: has('depends_on') ? clean(b.depends_on, 500) : cur.depends_on,
    link: link ?? null,
    notes: has('notes') ? clean(b.notes, 2000) : cur.notes,
    reviewed_on: has('reviewed_on') ? (b.reviewed_on || null) : cur.reviewed_on,
  }
  if (!f.name) return { error: 'Informe o nome do ativo.' }
  if (f.kind === undefined) return { error: 'Tipo inválido.' }
  if (f.criticality === undefined) return { error: 'Criticidade vai de 1 a 4.' }
  if (f.personal_data === undefined || f.backup === undefined) return { error: 'Resposta inválida.' }
  if (f.reviewed_on && (!isDate(f.reviewed_on) || f.reviewed_on > todayBr())) return { error: 'Data de revisão inválida.' }
  for (const k of Object.keys(f)) if (f[k] === undefined) f[k] = null
  return { f }
}

app.post('/', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const { f, error } = readAsset(await c.req.json().catch(() => ({})))
  if (error) return c.json({ error }, 400)
  if (!(await validOwner(db, f.owner_id))) return c.json({ error: 'Responsável inválido.' }, 400)
  const id = uuid()
  await db.prepare(`INSERT INTO it_assets (id, name, kind, location, owner_id, criticality, personal_data, backup, depends_on, link, notes, reviewed_on,
    created_by, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
    .run(id, f.name, f.kind, f.location, f.owner_id, f.criticality, f.personal_data, f.backup, f.depends_on, f.link, f.notes,
      f.reviewed_on || todayBr(), user.id, user.id)
  return c.json({ id }, 201)
})

app.put('/:id', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const cur = await db.prepare('SELECT * FROM it_assets WHERE id = ?').get(c.req.param('id'))
  if (!cur) return c.json({ error: 'Ativo não encontrado' }, 404)
  const { f, error } = readAsset(await c.req.json().catch(() => ({})), cur)
  if (error) return c.json({ error }, 400)
  if (f.owner_id !== cur.owner_id && !(await validOwner(db, f.owner_id))) return c.json({ error: 'Responsável inválido.' }, 400)
  await db.prepare(`UPDATE it_assets SET name = ?, kind = ?, location = ?, owner_id = ?, criticality = ?, personal_data = ?, backup = ?, depends_on = ?,
    link = ?, notes = ?, reviewed_on = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(f.name, f.kind, f.location, f.owner_id, f.criticality, f.personal_data, f.backup, f.depends_on, f.link, f.notes, f.reviewed_on,
      user.id, cur.id)
  return c.json({ ok: true })
})

// POST /:id/reviewed — "Revisado hoje"
app.post('/:id/reviewed', async c => {
  const db = c.get('db')
  const r = await db.prepare(`UPDATE it_assets SET reviewed_on = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(todayBr(), c.get('user').id, c.req.param('id'))
  if (!r.changes && !r.meta?.changes) return c.json({ error: 'Ativo não encontrado' }, 404)
  return c.json({ ok: true, reviewed_on: todayBr() })
})

// Excluir o ativo leva os riscos dele (o item do checklist, se houver, continua).
app.delete('/:id', async c => {
  const db = c.get('db')
  const id = c.req.param('id')
  if (!(await db.prepare('SELECT id FROM it_assets WHERE id = ?').get(id))) return c.json({ error: 'Ativo não encontrado' }, 404)
  await db.batch([
    { sql: 'DELETE FROM it_asset_risks WHERE asset_id = ?', args: [id] },
    { sql: 'DELETE FROM it_assets WHERE id = ?', args: [id] },
  ])
  return c.json({ ok: true })
})

export default app
