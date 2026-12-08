import { Hono } from 'hono'
import { v4 as uuid } from 'uuid'
import { auth } from '../middleware/auth.js'
import { accessOf, levelOf } from '../lib/permissions.js'

// Inventário → Consertos e garantia (módulo `inventory`; o portão do worker.js barra
// quem não tem o módulo e quem só tem "ver" tentando escrever). Tudo se liga pelo
// PATRIMÔNIO: conserto, garantia, Incidentes Laboratórios e os controles do Inventário.
// "Problemático" = 3+ consertos e incidentes do mesmo patrimônio nos últimos 12 meses.
const app = new Hono()
app.use('*', auth)

export const REPAIR_STATUSES = ['na_assistencia', 'pronto', 'sem_conserto']
const PROBLEM_MIN = 3
const clean = (v, max) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : (typeof v === 'number' ? String(v) : '')
  return s ? s.slice(0, max) : null
}
// "Patrimônio nº 05288" → "05288" (mesma regra da cópia do Google Admin)
export const normPatrimony = v => clean(String(v ?? '').replace(/^\s*patrim[oô]nio\s*(n[ºo°.]*\s*)?[:#-]?\s*/i, ''), 40)
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const dateOrNull = v => (isDate(v) ? v : null)
const yearAgo = () => new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10)
const isSuper = access => access?.systemRole === 'super_admin'

// patrimônios "problemáticos": { pat: { repairs, incidents } }
async function problemCounts(db) {
  const since = yearAgo()
  const [reps, incs] = await Promise.all([
    db.prepare(`SELECT patrimony, COUNT(*) AS n FROM asset_repairs
      WHERE COALESCE(sent_on, substr(created_at, 1, 10)) >= ? GROUP BY patrimony`).all(since),
    db.prepare(`SELECT trim(patrimony) AS patrimony, COUNT(*) AS n FROM lab_incidents
      WHERE patrimony IS NOT NULL AND trim(patrimony) != '' AND substr(occurred_at, 1, 10) >= ? GROUP BY trim(patrimony)`).all(since),
  ])
  const map = {}
  for (const r of reps) (map[r.patrimony] ||= { repairs: 0, incidents: 0 }).repairs = r.n
  for (const r of incs) {
    const p = normPatrimony(r.patrimony)
    if (p) (map[p] ||= { repairs: 0, incidents: 0 }).incidents += r.n
  }
  return map
}

// GET / — consertos + garantias + problemáticos
app.get('/', async c => {
  const db = c.get('db')
  const [items, warranties, counts] = await Promise.all([
    db.prepare(`SELECT r.*, u.name AS created_by_name FROM asset_repairs r LEFT JOIN users u ON u.id = r.created_by
      ORDER BY r.status != 'na_assistencia', COALESCE(r.sent_on, substr(r.created_at, 1, 10)) DESC, r.created_at DESC LIMIT 2000`).all(),
    db.prepare('SELECT * FROM asset_warranties ORDER BY warranty_until').all(),
    problemCounts(db),
  ])
  const labelOf = {}
  for (const r of items) if (r.device_label && !labelOf[r.patrimony]) labelOf[r.patrimony] = r.device_label
  const problematic = Object.entries(counts)
    .filter(([, v]) => v.repairs + v.incidents >= PROBLEM_MIN)
    .map(([patrimony, v]) => ({
      patrimony, ...v, device_label: labelOf[patrimony] || null,
      cost: items.filter(r => r.patrimony === patrimony).reduce((t, r) => t + (r.cost || 0), 0),
    }))
    .sort((a, b) => (b.repairs + b.incidents) - (a.repairs + a.incidents))
  return c.json({ items, warranties: warranties.map(w => ({ ...w, device_label: labelOf[w.patrimony] || null })), problematic, problemMin: PROBLEM_MIN })
})

// GET /vendors — assistências já usadas (sugestão)
app.get('/vendors', async c => {
  const rows = await c.get('db').prepare(`SELECT vendor FROM (SELECT vendor FROM asset_repairs UNION SELECT vendor FROM asset_warranties)
    WHERE vendor IS NOT NULL AND vendor != '' ORDER BY vendor COLLATE NOCASE LIMIT 200`).all()
  return c.json(rows.map(r => r.vendor))
})

// GET /device/:patrimony — ficha: o que é, garantia, consertos e incidentes
app.get('/device/:patrimony', async c => {
  const db = c.get('db')
  const pat = normPatrimony(decodeURIComponent(c.req.param('patrimony')))
  if (!pat) return c.json({ error: 'Informe o patrimônio' }, 400)
  const access = await accessOf(c)
  const seeIncidents = levelOf(access, 'incidents') !== 'none'
  const [cb, eq, brain, warranty, repairs, incidents] = await Promise.all([
    db.prepare('SELECT model, serial, status, aue FROM chromebooks WHERE asset_id = ? OR serial = ? LIMIT 1').get(pat, pat),
    db.prepare('SELECT equipment_model, variant, building FROM equipment_inventory WHERE patrimony = ? LIMIT 1').get(pat),
    db.prepare("SELECT holder_name, sector FROM inventory_items WHERE kind = 'brain' AND asset_tag = ? LIMIT 1").get(pat),
    db.prepare('SELECT * FROM asset_warranties WHERE patrimony = ?').get(pat),
    db.prepare(`SELECT r.*, u.name AS created_by_name FROM asset_repairs r LEFT JOIN users u ON u.id = r.created_by
      WHERE r.patrimony = ? ORDER BY COALESCE(r.sent_on, substr(r.created_at, 1, 10)) DESC`).all(pat),
    seeIncidents
      ? db.prepare(`SELECT id, building, lab, title, status, occurred_at FROM lab_incidents
          WHERE trim(patrimony) = ? ORDER BY occurred_at DESC LIMIT 50`).all(pat)
      : [],
  ])
  const found = []
  if (cb) found.push({ label: cb.model || 'Chromebook', where: `Chromebooks (Google)${cb.serial ? ` · série ${cb.serial}` : ''}` })
  if (eq) found.push({ label: [eq.equipment_model, eq.variant].filter(Boolean).join(' '), where: `Empréstimo · ${String(eq.building || '').toUpperCase()}` })
  if (brain) found.push({ label: 'Kit Brain', where: `Inventário: Brain · ${brain.holder_name}${brain.sector ? ` (${brain.sector})` : ''}` })
  const since = yearAgo()
  const recent = repairs.filter(r => (r.sent_on || r.created_at.slice(0, 10)) >= since).length
    + incidents.filter(i => i.occurred_at.slice(0, 10) >= since).length
  return c.json({
    patrimony: pat, found, warranty: warranty || null, repairs, incidents: seeIncidents ? incidents : null,
    problematic: recent >= PROBLEM_MIN, recentCount: recent, problemMin: PROBLEM_MIN,
  })
})

function repairFields(body, row = {}) {
  const v = { ...row, ...body }
  const patrimony = normPatrimony(v.patrimony)
  if (!patrimony) return { error: 'Informe o patrimônio (ou o nº de série)' }
  const problem = clean(v.problem, 500)
  if (!problem) return { error: 'Descreva o defeito' }
  const status = REPAIR_STATUSES.includes(v.status) ? v.status : 'na_assistencia'
  let cost = null
  if (v.cost !== null && v.cost !== undefined && v.cost !== '') {
    cost = Number(String(v.cost).replace(',', '.'))
    if (!Number.isFinite(cost) || cost < 0 || cost > 10_000_000) return { error: 'Custo inválido' }
    cost = Math.round(cost * 100) / 100
  }
  const internal = v.internal ? 1 : 0
  const sent_on = dateOrNull(v.sent_on)
  const returned_on = status === 'na_assistencia' ? null : dateOrNull(v.returned_on)
  if (sent_on && returned_on && returned_on < sent_on) return { error: 'A volta não pode ser antes do envio' }
  return {
    patrimony, problem, status, cost, internal, sent_on, returned_on,
    device_label: clean(v.device_label, 120), vendor: internal ? null : clean(v.vendor, 120),
    under_warranty: v.under_warranty ? 1 : 0, glpi_ticket: clean(v.glpi_ticket, 20)?.replace(/^#/, '') || null,
    incident_id: clean(v.incident_id, 60), notes: clean(v.notes, 500),
  }
}

// POST / — registra conserto
app.post('/', async c => {
  const db = c.get('db')
  const v = repairFields(await c.req.json().catch(() => ({})))
  if (v.error) return c.json(v, 400)
  if (v.incident_id && !(await db.prepare('SELECT 1 AS x FROM lab_incidents WHERE id = ?').get(v.incident_id))) v.incident_id = null
  const id = uuid()
  await db.prepare(`INSERT INTO asset_repairs (id, patrimony, device_label, problem, internal, vendor, sent_on, returned_on, cost, under_warranty,
      status, glpi_ticket, incident_id, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, v.patrimony, v.device_label, v.problem, v.internal, v.vendor, v.sent_on || new Date().toISOString().slice(0, 10), v.returned_on,
      v.cost, v.under_warranty, v.status, v.glpi_ticket, v.incident_id, v.notes, c.get('user').id)
  return c.json(await db.prepare('SELECT * FROM asset_repairs WHERE id = ?').get(id))
})

// (rotas de garantia ANTES de /:id — senão o Hono lê "warranty" como id)
// PUT /warranty { patrimonies: "05288 05289\n05290" | [...], warranty_until, vendor, notes } — lança vários de uma vez
app.put('/warranty', async c => {
  const db = c.get('db')
  const body = await c.req.json().catch(() => ({}))
  const raw = Array.isArray(body.patrimonies) ? body.patrimonies : String(body.patrimonies || '').split(/[\s,;]+/)
  const pats = [...new Set(raw.map(normPatrimony).filter(Boolean))]
  if (!pats.length) return c.json({ error: 'Informe ao menos um patrimônio' }, 400)
  if (pats.length > 300) return c.json({ error: 'No máximo 300 patrimônios de uma vez' }, 400)
  if (!isDate(body.warranty_until)) return c.json({ error: 'Informe até quando vai a garantia' }, 400)
  const vendor = clean(body.vendor, 120), notes = clean(body.notes, 300), uid = c.get('user').id
  await db.batch(pats.map(p => ({
    sql: `INSERT INTO asset_warranties (patrimony, warranty_until, vendor, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(patrimony) DO UPDATE SET warranty_until = excluded.warranty_until, vendor = excluded.vendor, notes = excluded.notes,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    args: [p, body.warranty_until, vendor, notes, uid],
  })))
  return c.json({ ok: true, count: pats.length })
})

// DELETE /warranty/:patrimony
app.delete('/warranty/:patrimony', async c => {
  const pat = normPatrimony(decodeURIComponent(c.req.param('patrimony')))
  const db = c.get('db')
  if (!pat || !(await db.prepare('SELECT 1 AS x FROM asset_warranties WHERE patrimony = ?').get(pat))) return c.json({ error: 'Garantia não encontrada' }, 404)
  await db.prepare('DELETE FROM asset_warranties WHERE patrimony = ?').run(pat)
  return c.json({ ok: true })
})

// PUT /:id — edita (inclui mudar a situação)
app.put('/:id', async c => {
  const db = c.get('db')
  const row = await db.prepare('SELECT * FROM asset_repairs WHERE id = ?').get(c.req.param('id'))
  if (!row) return c.json({ error: 'Conserto não encontrado' }, 404)
  const body = await c.req.json().catch(() => ({}))
  // "Pronto"/"Sem conserto" sem data de volta = hoje
  if (body.status && body.status !== 'na_assistencia' && !body.returned_on && !row.returned_on) body.returned_on = new Date().toISOString().slice(0, 10)
  const v = repairFields(body, row)
  if (v.error) return c.json(v, 400)
  await db.prepare(`UPDATE asset_repairs SET patrimony = ?, device_label = ?, problem = ?, internal = ?, vendor = ?, sent_on = ?, returned_on = ?,
      cost = ?, under_warranty = ?, status = ?, glpi_ticket = ?, notes = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(v.patrimony, v.device_label, v.problem, v.internal, v.vendor, v.sent_on || row.sent_on, v.returned_on, v.cost, v.under_warranty,
      v.status, v.glpi_ticket, v.notes, c.get('user').id, row.id)
  return c.json(await db.prepare('SELECT * FROM asset_repairs WHERE id = ?').get(row.id))
})

// DELETE /:id — quem registrou ou Super Admin
app.delete('/:id', async c => {
  const db = c.get('db')
  const row = await db.prepare('SELECT id, created_by FROM asset_repairs WHERE id = ?').get(c.req.param('id'))
  if (!row) return c.json({ error: 'Conserto não encontrado' }, 404)
  if (row.created_by !== c.get('user').id && !isSuper(await accessOf(c))) return c.json({ error: 'Só quem registrou (ou o Super Admin) pode excluir.' }, 403)
  await db.prepare('DELETE FROM asset_repairs WHERE id = ?').run(row.id)
  return c.json({ ok: true })
})

export default app
