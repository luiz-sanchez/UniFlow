import { Hono } from 'hono'
import { v4 as uuid } from 'uuid'
import { auth } from '../middleware/auth.js'
import { accessOf, levelOf } from '../lib/permissions.js'
import { normalizeLink, isLinkError } from '../lib/safeUrl.js'

// Gestão → Apps aprovados. Consultar e pedir análise: TODO mundo logado (inclusive o
// Professor, pelo Portal) — por isso o recurso fica fora do portão por cargo. Cadastrar,
// analisar e decidir: módulo `apps` em "editar" (conferido aqui).
const app = new Hono()
app.use('*', auth)

export const CATEGORIES = ['ensino', 'avaliacao', 'comunicacao', 'produtividade', 'ia', 'outro']
export const STATUSES = ['aprovado', 'restricoes', 'analise', 'nao_aprovado']
const AUDIENCES = ['alunos', 'professores', 'administrativo']
const COSTS = ['gratuito', 'freemium', 'pago']
export const PRIVACY_KEYS = ['students_data', 'minors', 'google_login', 'policy_pt', 'ads', 'delete_data', 'abroad']
const ANSWERS = ['sim', 'nao', 'nao_sei']
const STATUS_TEXT = { aprovado: 'foi aprovado', restricoes: 'foi aprovado com restrições', nao_aprovado: 'não foi aprovado' }
const MAX_REQUESTS_PER_DAY = 10

const clean = (v, max) => {
  const s = typeof v === 'string' ? v.replace(/[ \t]+/g, ' ').trim() : (typeof v === 'number' ? String(v) : '')
  return s ? s.slice(0, max) : null
}
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const normName = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const todayBr = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
const plusYear = d => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`
const canEdit = access => levelOf(access, 'apps') === 'edit'

function parsePrivacy(v) {
  if (v === undefined) return undefined
  const src = typeof v === 'string' ? (() => { try { return JSON.parse(v) } catch { return {} } })() : (v || {})
  const out = {}
  for (const k of PRIVACY_KEYS) if (ANSWERS.includes(src[k])) out[k] = src[k]
  return JSON.stringify(out)
}
const parseAudience = v => {
  if (v === undefined) return undefined
  const list = (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(x => AUDIENCES.includes(x))
  return list.length ? [...new Set(list)].join(',') : null
}

// Quem cuida (Super Admin ou Apps "editar") — recebe os pedidos no sininho.
async function reviewers(db, exceptId) {
  return db.prepare(`SELECT u.id FROM users u LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.blocked_at IS NULL AND u.id != ? AND (u.system_role = 'super_admin' OR json_extract(r.permissions, '$.apps') = 'edit') LIMIT 30`).all(exceptId || '')
}

// GET / — catálogo. Quem não analisa não vê quem pediu (só os próprios pedidos).
app.get('/', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const access = await accessOf(c)
  const editor = canEdit(access)
  const rows = await db.prepare(`SELECT a.*, r.name AS reviewed_by_name, q.name AS requested_by_name FROM app_catalog a
    LEFT JOIN users r ON r.id = a.reviewed_by LEFT JOIN users q ON q.id = a.requested_by
    ORDER BY a.name COLLATE NOCASE LIMIT 1000`).all()
  const items = rows.map(a => {
    const mine = a.requested_by && a.requested_by === user.id
    const out = { ...a, privacy: (() => { try { return JSON.parse(a.privacy || '{}') } catch { return {} } })(), mine: !!mine }
    if (!editor && !mine) { delete out.requested_by; delete out.requested_by_name; delete out.request_purpose; delete out.request_audience }
    return out
  })
  return c.json({ items, canEdit: editor, today: todayBr() })
})

function readApp(b, cur = {}) {
  const pick = (k, fn) => (b[k] !== undefined ? fn(b[k]) : cur[k])
  const url = b.url !== undefined ? normalizeLink(b.url) : cur.url
  if (isLinkError(url)) return { error: url.error }
  const f = {
    name: pick('name', v => clean(v, 120)),
    url: url ?? null,
    category: pick('category', v => v),
    audience: b.audience !== undefined ? parseAudience(b.audience) : cur.audience,
    min_age: pick('min_age', v => (v === '' || v === null ? null : Number(v))),
    cost: pick('cost', v => (v === '' ? null : v)),
    status: pick('status', v => v),
    restrictions: pick('restrictions', v => clean(v, 1000)),
    privacy: b.privacy !== undefined ? parsePrivacy(b.privacy) : cur.privacy,
    description: pick('description', v => clean(v, 600)),
    review_due: pick('review_due', v => (v === '' ? null : v)),
  }
  if (!f.name) return { error: 'Informe o nome do app.' }
  if (!CATEGORIES.includes(f.category || 'outro')) return { error: 'Categoria inválida.' }
  if (f.min_age != null && !(Number.isInteger(f.min_age) && f.min_age >= 0 && f.min_age <= 21)) return { error: 'Idade mínima inválida.' }
  if (f.cost != null && !COSTS.includes(f.cost)) return { error: 'Custo inválido.' }
  if (!STATUSES.includes(f.status || 'analise')) return { error: 'Situação inválida.' }
  if (f.review_due != null && !isDate(f.review_due)) return { error: 'Data de revisão inválida.' }
  if ((f.status === 'restricoes' || f.status === 'nao_aprovado') && !f.restrictions) {
    return { error: f.status === 'restricoes' ? 'Escreva a restrição (como pode ser usado).' : 'Escreva o motivo de não aprovar.' }
  }
  f.category ||= 'outro'
  f.status ||= 'analise'
  for (const k of Object.keys(f)) if (f[k] === undefined) f[k] = null
  return { f }
}

// Decidiu (saiu de "em análise" ou mudou a decisão): guarda quem/quando e o prazo de revisão.
function decisionFields(f, cur, userId) {
  const decided = f.status !== 'analise'
  const changed = !cur || cur.status !== f.status
  if (!decided) return { reviewed_at: cur?.reviewed_at || null, reviewed_by: cur?.reviewed_by || null, review_due: f.review_due }
  const today = todayBr()
  return {
    reviewed_at: changed ? new Date().toISOString().replace('T', ' ').slice(0, 19) : (cur?.reviewed_at || null),
    reviewed_by: changed ? userId : (cur?.reviewed_by || userId),
    review_due: f.review_due || (changed ? plusYear(today) : cur?.review_due) || plusYear(today),
  }
}

// POST / — a TI cadastra um app
app.post('/', async c => {
  const access = await accessOf(c)
  if (!canEdit(access)) return c.json({ error: 'Só quem analisa os apps pode cadastrar.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const { f, error } = readApp(await c.req.json().catch(() => ({})))
  if (error) return c.json({ error }, 400)
  const dup = (await db.prepare('SELECT id, name FROM app_catalog').all()).find(a => normName(a.name) === normName(f.name))
  if (dup) return c.json({ error: `"${dup.name}" já está no catálogo.` }, 409)
  const d = decisionFields(f, null, user.id)
  const id = uuid()
  await db.prepare(`INSERT INTO app_catalog (id, name, url, category, audience, min_age, cost, status, restrictions, privacy, description,
    reviewed_at, reviewed_by, review_due, created_by, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
    .run(id, f.name, f.url, f.category, f.audience, f.min_age, f.cost, f.status, f.restrictions, f.privacy, f.description,
      d.reviewed_at, d.reviewed_by, d.review_due, user.id, user.id)
  return c.json({ id }, 201)
})

// POST /requests {name, url, purpose, audience} — qualquer pessoa pede análise
app.post('/requests', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await c.req.json().catch(() => ({}))
  const name = clean(b.name, 120)
  const purpose = clean(b.purpose, 600)
  const audience = clean(b.audience, 160)
  const url = normalizeLink(b.url ?? '')
  if (!name) return c.json({ error: 'Informe o nome do app.' }, 400)
  if (isLinkError(url)) return c.json({ error: url.error }, 400)
  if (!purpose) return c.json({ error: 'Conte para que vai usar.' }, 400)
  const all = await db.prepare('SELECT id, name, status FROM app_catalog').all()
  const dup = all.find(a => normName(a.name) === normName(name))
  if (dup) {
    const st = { aprovado: 'aprovado', restricoes: 'aprovado com restrições', analise: 'em análise', nao_aprovado: 'não aprovado' }[dup.status]
    return c.json({ error: `"${dup.name}" já está no catálogo (${st}).`, id: dup.id }, 409)
  }
  const today = (await db.prepare(`SELECT COUNT(*) AS n FROM app_catalog WHERE requested_by = ? AND created_at >= datetime('now', '-1 day')`).get(user.id))?.n || 0
  if (today >= MAX_REQUESTS_PER_DAY) return c.json({ error: 'Muitos pedidos em 24 horas. Fale com a TI.' }, 429)
  const id = uuid()
  const team = await reviewers(db, user.id)
  await db.batch([
    { sql: `INSERT INTO app_catalog (id, name, url, status, requested_by, request_purpose, request_audience, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, 'analise', ?, ?, ?, ?, ?, datetime('now'))`, args: [id, name, url, user.id, purpose, audience, user.id, user.id] },
    ...team.map(t => ({ sql: 'INSERT INTO notifications (id, user_id, type, title, content, link) VALUES (?, ?, ?, ?, ?, ?)',
      args: [uuid(), t.id, 'apps', `Pedido de análise: ${name.slice(0, 60)}`, `${String(user.name || 'Alguém').slice(0, 60)} quer usar: ${purpose.slice(0, 100)}`, `/gestao/apps?app=${id}`] })),
  ])
  return c.json({ id }, 201)
})

// PUT /:id — a TI analisa / edita. Decidiu um pedido → quem pediu recebe no sininho.
app.put('/:id', async c => {
  const access = await accessOf(c)
  if (!canEdit(access)) return c.json({ error: 'Só quem analisa os apps pode alterar.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const cur = await db.prepare('SELECT * FROM app_catalog WHERE id = ?').get(c.req.param('id'))
  if (!cur) return c.json({ error: 'App não encontrado' }, 404)
  const { f, error } = readApp(await c.req.json().catch(() => ({})), cur)
  if (error) return c.json({ error }, 400)
  if (normName(f.name) !== normName(cur.name)) {
    const dup = (await db.prepare('SELECT id, name FROM app_catalog WHERE id != ?').all(cur.id)).find(a => normName(a.name) === normName(f.name))
    if (dup) return c.json({ error: `"${dup.name}" já está no catálogo.` }, 409)
  }
  const d = decisionFields(f, cur, user.id)
  const stmts = [{
    sql: `UPDATE app_catalog SET name = ?, url = ?, category = ?, audience = ?, min_age = ?, cost = ?, status = ?, restrictions = ?, privacy = ?,
      description = ?, reviewed_at = ?, reviewed_by = ?, review_due = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`,
    args: [f.name, f.url, f.category, f.audience, f.min_age, f.cost, f.status, f.restrictions, f.privacy, f.description,
      d.reviewed_at, d.reviewed_by, d.review_due, user.id, cur.id],
  }]
  if (cur.requested_by && cur.requested_by !== user.id && f.status !== 'analise' && cur.status !== f.status) {
    stmts.push({ sql: 'INSERT INTO notifications (id, user_id, type, title, content, link) VALUES (?, ?, ?, ?, ?, ?)',
      args: [uuid(), cur.requested_by, 'apps', `${f.name.slice(0, 60)} ${STATUS_TEXT[f.status]}`,
        f.restrictions ? f.restrictions.slice(0, 200) : 'Veja os detalhes no catálogo de apps.', `/gestao/apps?app=${cur.id}`] })
  }
  await db.batch(stmts)
  return c.json({ ok: true })
})

app.delete('/:id', async c => {
  const access = await accessOf(c)
  if (!canEdit(access)) return c.json({ error: 'Só quem analisa os apps pode excluir.' }, 403)
  const r = await c.get('db').prepare('DELETE FROM app_catalog WHERE id = ?').run(c.req.param('id'))
  if (!r.changes && !r.meta?.changes) return c.json({ error: 'App não encontrado' }, 404)
  return c.json({ ok: true })
})

export default app
