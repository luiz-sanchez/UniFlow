import { Hono } from 'hono'
import { v4 as uuid } from 'uuid'
import { auth } from '../middleware/auth.js'
import { accessOf, levelOf } from '../lib/permissions.js'

// Impressoras → Estoque de insumos (toner, cilindro, tinta...). Saldo POR PRÉDIO
// (mesmos locais das impressoras) + histórico: entrada, troca na impressora,
// transferência entre prédios e ajuste de contagem. Módulo "printers" (o portão
// do worker.js já barra quem não vê / só vê): quem edita Impressoras movimenta e
// cadastra; apagar item do catálogo só o Super Admin. Estoque é da TI — não é
// separado por departamento.
//
// Desempenho (estudo de out/2026): dezenas de itens, ~50 movimentações/mês. O
// saldo fica em printer_supply_stock (não soma o histórico a cada leitura) e o
// histórico é lido por índice, com limite.
const app = new Hono()
app.use('*', auth)

// Portão do módulo `supplies` (02/12/2026, pedido do Luiz): o responsável pelas
// impressoras ADMINISTRA (cargo com "editar"); colaboradores e analistas só
// REGISTRAM TROCA ("ver"). O Auditor já é barrado em toda escrita pelo worker.js.
// O histórico de uma impressora (tela Impressoras) vale também pra quem vê Impressoras.
app.use('*', async (c, next) => {
  const access = await accessOf(c)
  const level = levelOf(access, 'supplies')
  const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)
  if (isRead && c.req.path.includes('/printer-supplies/printer/') && levelOf(access, 'printers') !== 'none') return next()
  if (level === 'none') return c.json({ error: 'Seu cargo não tem acesso ao Estoque de insumos.' }, 403)
  if (isRead || level === 'edit') return next()
  // "ver": só a troca (POST /:id/movements com kind = troca)
  if (c.req.method === 'POST' && /\/printer-supplies\/[^/]+\/movements$/.test(c.req.path)) {
    let kind
    try { kind = (await c.req.raw.clone().json())?.kind } catch { /* sem corpo */ }
    if (kind === 'troca') return next()
  }
  return c.json({ error: 'Seu cargo só registra trocas. Entradas, ajustes, transferências e cadastro ficam com o responsável pelas impressoras.' }, 403)
})

// GET /printers — impressoras pra escolher na troca (quem só tem o Estoque
// pode não ter acesso à tela Impressoras)
app.get('/printers', async c => c.json(await c.get('db').prepare(
  'SELECT id, model, department, location, ip FROM printers ORDER BY location, order_index, model',
).all()))

// G5 usa o estoque da SEDE (migração 0076): impressora do G5 troca insumo da SEDE.
export const LOCATIONS = ['sede', 'adm', 'centro', 'clinicas']
export const stockLocationOf = printerLocation => (printerLocation === 'g5' ? 'sede' : printerLocation)
export const TYPES = ['toner', 'cilindro', 'tinta', 'cartucho', 'fusor', 'residuo', 'kit', 'outro']
export const COLORS = ['', 'preto', 'ciano', 'magenta', 'amarelo', 'colorido']
const KINDS = ['entrada', 'troca', 'transferencia', 'ajuste']
const MAX_QTY = 10_000

const str = (v, max) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null }
const int = v => (Number.isInteger(Number(v)) ? Number(v) : NaN)
// "Agora" no horário de Brasília, no formato do campo happened_at
const nowBrasilia = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16).replace(' ', 'T')
const validWhen = v => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v || '')

async function isSuperAdmin(c) {
  const u = await c.get('db').prepare('SELECT system_role FROM users WHERE id = ?').get(c.get('user').id)
  return u?.system_role === 'super_admin'
}

function cleanSupply(body, current = {}) {
  const pick = (k, fn) => (body[k] !== undefined ? fn(body[k]) : (current[k] ?? null))
  const out = {
    name: pick('name', v => str(v, 120)),
    code: pick('code', v => str(v, 60)),
    type: pick('type', v => String(v || '')),
    color: pick('color', v => String(v || '')) || '',
    notes: pick('notes', v => str(v, 1000)),
    models: body.models !== undefined
      ? JSON.stringify([...new Set((Array.isArray(body.models) ? body.models : []).map(m => str(m, 80)).filter(Boolean))].slice(0, 40))
      : (current.models || '[]'),
  }
  if (!out.name) return { error: 'Informe o nome do insumo' }
  if (!TYPES.includes(out.type)) return { error: 'Tipo inválido' }
  if (!COLORS.includes(out.color)) return { error: 'Cor inválida' }
  return out
}

// Mínimos por prédio: { sede: 2, adm: 1, ... } → só números inteiros ≥ 0
function cleanMinimums(raw) {
  const out = {}
  for (const loc of LOCATIONS) {
    if (raw?.[loc] === undefined || raw[loc] === '') continue
    const n = int(raw[loc])
    if (!(n >= 0 && n <= MAX_QTY)) return { error: `Mínimo inválido em ${loc.toUpperCase()}` }
    out[loc] = n
  }
  return out
}

const parseModels = s => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : [] } catch { return [] } }

// Catálogo + saldo/mínimo por prédio + consumo (trocas) dos últimos 90 dias
async function listSupplies(db, { includeInactive = false } = {}) {
  const since = new Date(Date.now() - 90 * 86400000).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 10)
  const [supplies, stock, usage, lastSwaps, empties] = await Promise.all([
    db.prepare(`SELECT * FROM printer_supplies ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort IS NULL, sort, type, name`).all(),
    db.prepare('SELECT supply_id, location, quantity, min_quantity FROM printer_supply_stock').all(),
    db.prepare("SELECT supply_id, location, -SUM(delta) AS used FROM printer_supply_movements WHERE kind = 'troca' AND happened_at >= ? GROUP BY supply_id, location").all(since),
    // última troca em cada prédio (data/hora de Brasília + impressora)
    db.prepare(`SELECT m.supply_id, m.location, m.happened_at, p.model AS printer_model, p.department AS printer_department
      FROM printer_supply_movements m LEFT JOIN printers p ON p.id = m.printer_id
      WHERE m.kind = 'troca' AND m.happened_at = (SELECT MAX(happened_at) FROM printer_supply_movements x
        WHERE x.supply_id = m.supply_id AND x.location = m.location AND x.kind = 'troca')`).all(),
    db.prepare('SELECT supply_id, location, quantity FROM printer_supply_empties WHERE quantity <> 0').all(),
  ])
  const byId = new Map(supplies.map(s => [s.id, { ...s, models: parseModels(s.models), stocks: {}, usage90: {}, lastSwap: {}, empties: {} }]))
  for (const r of empties) {
    const s = byId.get(r.supply_id)
    if (s) s.empties[r.location] = r.quantity
  }
  for (const r of lastSwaps) {
    const s = byId.get(r.supply_id)
    if (s) s.lastSwap[r.location] = { at: r.happened_at, printer: r.printer_model ? `${r.printer_model}${r.printer_department ? ` — ${r.printer_department}` : ''}` : null }
  }
  for (const r of stock) {
    const s = byId.get(r.supply_id)
    if (s) s.stocks[r.location] = { quantity: r.quantity, min_quantity: r.min_quantity }
  }
  for (const r of usage) {
    const s = byId.get(r.supply_id)
    if (s) s.usage90[r.location] = r.used
  }
  for (const s of byId.values()) for (const loc of LOCATIONS) s.stocks[loc] ||= { quantity: 0, min_quantity: 0 }
  return [...byId.values()]
}

const one = async (db, id) => (await listSupplies(db, { includeInactive: true })).find(s => s.id === id)

// GET / — catálogo com saldo de todos os prédios (a tela filtra o prédio)
app.get('/', async c => c.json(await listSupplies(c.get('db'))))

// GET /low — quantos itens estão no mínimo ou abaixo, por prédio (número do menu)
app.get('/low', async c => {
  const rows = await c.get('db').prepare(`
    SELECT st.location, COUNT(*) AS n FROM printer_supply_stock st
    JOIN printer_supplies s ON s.id = st.supply_id AND s.active = 1
    WHERE st.min_quantity > 0 AND st.quantity <= st.min_quantity
    GROUP BY st.location
  `).all()
  return c.json(Object.fromEntries(rows.map(r => [r.location, r.n])))
})

// GET /export?format=json — saldo atual + histórico (pra planilha no navegador)
app.get('/export', async c => {
  const db = c.get('db')
  const movements = await db.prepare(`
    SELECT m.*, s.name AS supply_name, s.code AS supply_code, p.model AS printer_model, p.location AS printer_location, p.ip AS printer_ip, u.name AS user_name
    FROM printer_supply_movements m
    JOIN printer_supplies s ON s.id = m.supply_id
    LEFT JOIN printers p ON p.id = m.printer_id
    LEFT JOIN users u ON u.id = m.created_by
    ORDER BY m.happened_at DESC, m.created_at DESC LIMIT 5000
  `).all()
  return c.json({ supplies: await listSupplies(db, { includeInactive: true }), movements: await withoutCosts(c, movements) })
})

// GET /printer/:printerId — trocas feitas naquela impressora (histórico + intervalo médio)
app.get('/printer/:printerId', async c => {
  const rows = await c.get('db').prepare(`
    SELECT m.id, m.supply_id, m.delta, m.happened_at, m.note, s.name AS supply_name, s.type, s.color, u.name AS user_name
    FROM printer_supply_movements m
    JOIN printer_supplies s ON s.id = m.supply_id
    LEFT JOIN users u ON u.id = m.created_by
    WHERE m.printer_id = ? AND m.kind = 'troca'
    ORDER BY m.happened_at DESC LIMIT 200
  `).all(c.req.param('printerId'))
  return c.json(rows)
})

// PUT /reorder { ids: [...] } — ordem do catálogo (arrastar na tela). Vem ANTES
// de PUT /:id, senão "reorder" vira um :id. Quem edita Impressoras.
app.put('/reorder', async c => {
  const { ids } = await c.req.json()
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(x => typeof x !== 'string')) return c.json({ error: 'Lista inválida' }, 400)
  await c.get('db').batch(ids.map((id, i) => ({ sql: 'UPDATE printer_supplies SET sort = ? WHERE id = ?', args: [i, id] })))
  return c.json({ ok: true })
})

app.post('/', async c => {
  const db = c.get('db')
  const body = await c.req.json()
  const v = cleanSupply(body)
  if (v.error) return c.json(v, 400)
  const mins = cleanMinimums(body.minimums)
  if (mins.error) return c.json(mins, 400)
  const id = uuid()
  await db.batch([
    // insumo novo entra no fim da lista
    { sql: 'INSERT INTO printer_supplies (id, name, code, type, color, models, notes, created_by, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort), -1) + 1 FROM printer_supplies))', args: [id, v.name, v.code, v.type, v.color, v.models, v.notes, c.get('user').id] },
    ...LOCATIONS.map(loc => ({ sql: 'INSERT INTO printer_supply_stock (supply_id, location, quantity, min_quantity) VALUES (?, ?, 0, ?)', args: [id, loc, mins[loc] ?? 0] })),
  ])
  return c.json(await one(db, id))
})

app.put('/:id', async c => {
  const db = c.get('db')
  const id = c.req.param('id')
  const row = await db.prepare('SELECT * FROM printer_supplies WHERE id = ?').get(id)
  if (!row) return c.json({ error: 'Insumo não encontrado' }, 404)
  const body = await c.req.json()
  const v = cleanSupply(body, row)
  if (v.error) return c.json(v, 400)
  const mins = cleanMinimums(body.minimums)
  if (mins.error) return c.json(mins, 400)
  await db.batch([
    { sql: "UPDATE printer_supplies SET name = ?, code = ?, type = ?, color = ?, models = ?, notes = ?, updated_at = datetime('now') WHERE id = ?", args: [v.name, v.code, v.type, v.color, v.models, v.notes, id] },
    ...Object.entries(mins).map(([loc, n]) => ({
      sql: `INSERT INTO printer_supply_stock (supply_id, location, quantity, min_quantity) VALUES (?, ?, 0, ?)
            ON CONFLICT(supply_id, location) DO UPDATE SET min_quantity = excluded.min_quantity, updated_at = datetime('now')`,
      args: [id, loc, n],
    })),
  ])
  return c.json(await one(db, id))
})

// DELETE /:id — Super Admin. Com histórico, só desativa (o histórico fica).
app.delete('/:id', async c => {
  if (!(await isSuperAdmin(c))) return c.json({ error: 'Só o Super Admin remove itens do catálogo.' }, 403)
  const db = c.get('db')
  const id = c.req.param('id')
  const used = await db.scalar('SELECT COUNT(*) FROM printer_supply_movements WHERE supply_id = ?', id)
  if (used > 0) {
    await db.prepare("UPDATE printer_supplies SET active = 0, updated_at = datetime('now') WHERE id = ?").run(id)
    return c.json({ ok: true, deactivated: true })
  }
  await db.batch([
    { sql: 'DELETE FROM printer_supply_stock WHERE supply_id = ?', args: [id] },
    { sql: 'DELETE FROM printer_supplies WHERE id = ?', args: [id] },
  ])
  return c.json({ ok: true })
})

// Detalhes da ENTRADA: fornecedor, nota fiscal e valor por unidade (R$).
// Tudo opcional; valor aceita "60,50" ou "60.50".
function cleanEntry(body) {
  let unit = body.unit_cost
  if (unit === '' || unit == null) unit = null
  else {
    unit = Number(String(unit).replace(/\s|R\$/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
    if (!Number.isFinite(unit) || unit < 0 || unit > 1_000_000) return { error: 'Valor por unidade inválido' }
    unit = Math.round(unit * 100) / 100
  }
  return { supplier: str(body.supplier, 120), invoice: str(body.invoice, 60), unit_cost: unit }
}

// Fornecedor, NF e valor das entradas são da gestão do estoque: quem só tem
// "ver" (registra troca) não recebe esses campos (revisão de 03/12/2026).
async function withoutCosts(c, movements) {
  if (levelOf(await accessOf(c), 'supplies') === 'edit') return movements
  return movements.map(({ supplier, invoice, unit_cost, ...m }) => m)
}

// GET /suppliers — fornecedores já usados nas entradas (sugestão no formulário de
// entrada, que só quem administra o estoque usa)
app.get('/suppliers', async c => {
  if (levelOf(await accessOf(c), 'supplies') !== 'edit') return c.json([])
  const rows = await c.get('db').prepare(`
    SELECT supplier, COUNT(*) AS n FROM printer_supply_movements
    WHERE supplier IS NOT NULL GROUP BY supplier ORDER BY n DESC, supplier LIMIT 50
  `).all()
  return c.json(rows.map(r => r.supplier))
})

// PATCH /movements/:movId { supplier?, invoice?, unit_cost?, note? } — completa os
// DETALHES de um movimento já registrado (quantidade e saldo não mudam: errou a
// quantidade = registre um ajuste). Fornecedor/NF/valor só na entrada. Quem
// registrou ou o Super Admin.
app.patch('/movements/:movId', async c => {
  const db = c.get('db')
  const mov = await db.prepare('SELECT id, kind, created_by FROM printer_supply_movements WHERE id = ?').get(c.req.param('movId'))
  if (!mov) return c.json({ error: 'Movimento não encontrado' }, 404)
  if (mov.created_by !== c.get('user').id && !(await isSuperAdmin(c))) {
    return c.json({ error: 'Só quem registrou (ou o Super Admin) completa este movimento.' }, 403)
  }
  const body = await c.req.json()
  const note = str(body.note, 500)
  if (mov.kind === 'entrada') {
    const entry = cleanEntry(body)
    if (entry.error) return c.json(entry, 400)
    await db.prepare('UPDATE printer_supply_movements SET supplier = ?, invoice = ?, unit_cost = ?, note = ? WHERE id = ?')
      .run(entry.supplier, entry.invoice, entry.unit_cost, note, mov.id)
  } else {
    await db.prepare('UPDATE printer_supply_movements SET note = ? WHERE id = ?').run(note, mov.id)
  }
  return c.json(await db.prepare('SELECT m.*, u.name AS user_name FROM printer_supply_movements m LEFT JOIN users u ON u.id = m.created_by WHERE m.id = ?').get(mov.id))
})

// GET /:id/movements?location= — histórico do item (mais recente primeiro)
app.get('/:id/movements', async c => {
  const loc = c.req.query('location')
  const args = [c.req.param('id')]
  let where = 'm.supply_id = ?'
  if (LOCATIONS.includes(loc)) { where += ' AND m.location = ?'; args.push(loc) }
  const rows = await c.get('db').prepare(`
    SELECT m.*, p.model AS printer_model, p.location AS printer_location, p.ip AS printer_ip, p.department AS printer_department, u.name AS user_name
    FROM printer_supply_movements m
    LEFT JOIN printers p ON p.id = m.printer_id
    LEFT JOIN users u ON u.id = m.created_by
    WHERE ${where}
    ORDER BY m.happened_at DESC, m.created_at DESC LIMIT 100
  `).all(...args)
  return c.json(await withoutCosts(c, rows))
})

// Movimento que muda o saldo de UM prédio: atualiza o saldo e grava o histórico
// na mesma transação. O UPDATE só acontece se o saldo ainda for o que lemos
// (`quantity = expected`) e o INSERT só se o UPDATE aconteceu (changes() = 1) —
// duas pessoas mexendo ao mesmo tempo não deixam o saldo errado.
// `requireId`: só aplica se aquele outro movimento já foi gravado nesta mesma
// transação (transferência: o destino só recebe se a origem saiu).
function moveStatements({ id, supplyId, location, kind, expected, delta, printerId, relatedLocation, when, note, userId, requireId, entry = {} }) {
  const guard = requireId ? ' AND EXISTS (SELECT 1 FROM printer_supply_movements WHERE id = ?)' : ''
  return [
    { sql: 'INSERT OR IGNORE INTO printer_supply_stock (supply_id, location, quantity, min_quantity) VALUES (?, ?, 0, 0)', args: [supplyId, location] },
    { sql: `UPDATE printer_supply_stock SET quantity = quantity + ?, updated_at = datetime('now') WHERE supply_id = ? AND location = ? AND quantity = ?${guard}`, args: [delta, supplyId, location, expected, ...(requireId ? [requireId] : [])] },
    {
      sql: `INSERT INTO printer_supply_movements (id, supply_id, location, kind, delta, balance_after, printer_id, related_location, happened_at, note, created_by, supplier, invoice, unit_cost)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
      args: [id, supplyId, location, kind, delta, expected + delta, printerId || null, relatedLocation || null, when, note, userId,
        entry.supplier ?? null, entry.invoice ?? null, entry.unit_cost ?? null],
    },
  ]
}

// ── Vazios (toner/tinta usados guardados na TI) ───────────────────────────
// A troca soma; recolhido/devolvido/descartado subtrai; ajuste acerta a contagem.
// `requireId` (troca): só grava se aquele movimento do estoque foi gravado.
// `expected` (baixa/ajuste): trava otimista como no estoque — mexeram ao mesmo
// tempo = nada grava (o INSERT do histórico confere o saldo novo).
const EMPTY_OUT = { recolhido: 'Recolhido pela itprint', devolvido: 'Devolvido ao fornecedor', descartado: 'Descartado (reciclagem)' }
function emptyStatements({ supplyId, location, kind, delta, movementId = null, when, note, userId, requireId = null, expected = null }) {
  const id = uuid()
  const cond = requireId
    ? { sql: 'EXISTS (SELECT 1 FROM printer_supply_movements WHERE id = ?)', args: [requireId] }
    : { sql: 'COALESCE((SELECT quantity FROM printer_supply_empties WHERE supply_id = ? AND location = ?), 0) = ?', args: [supplyId, location, expected] }
  return [
    { sql: `INSERT INTO printer_supply_empty_moves (id, supply_id, location, kind, delta, balance_after, movement_id, happened_at, note, created_by)
            SELECT ?, ?, ?, ?, ?, COALESCE((SELECT quantity FROM printer_supply_empties WHERE supply_id = ? AND location = ?), 0) + ?, ?, ?, ?, ?
            WHERE ${cond.sql}`,
      args: [id, supplyId, location, kind, delta, supplyId, location, delta, movementId, when, note, userId, ...cond.args] },
    { sql: `INSERT INTO printer_supply_empties (supply_id, location, quantity) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM printer_supply_empty_moves WHERE id = ?)
            ON CONFLICT(supply_id, location) DO UPDATE SET quantity = printer_supply_empties.quantity + excluded.quantity, updated_at = datetime('now')`,
      args: [supplyId, location, delta, id] },
  ].map(s => ({ ...s, emptyMoveId: id }))
}

// POST /:id/empties { location, kind: recolhido|devolvido|descartado|ajuste, quantity, happened_at?, note? }
//   baixa: tira `quantity` vazios (não mais do que tem) · ajuste: `quantity` = contagem real.
//   Só quem administra o estoque (o portão do topo barra o "ver").
app.post('/:id/empties', async c => {
  const db = c.get('db')
  const supply = await db.prepare('SELECT id FROM printer_supplies WHERE id = ?').get(c.req.param('id'))
  if (!supply) return c.json({ error: 'Insumo não encontrado' }, 404)
  const body = await c.req.json()
  const { kind, location } = body
  if (!EMPTY_OUT[kind] && kind !== 'ajuste') return c.json({ error: 'Escolha o destino dos vazios' }, 400)
  if (!LOCATIONS.includes(location)) return c.json({ error: 'Prédio inválido' }, 400)
  const qty = int(body.quantity)
  if (!(qty >= (kind === 'ajuste' ? 0 : 1) && qty <= MAX_QTY)) return c.json({ error: 'Quantidade inválida' }, 400)
  const when = body.happened_at ? String(body.happened_at) : nowBrasilia()
  if (!validWhen(when)) return c.json({ error: 'Data/hora inválida' }, 400)
  const current = (await db.prepare('SELECT quantity FROM printer_supply_empties WHERE supply_id = ? AND location = ?').get(supply.id, location))?.quantity ?? 0
  const delta = kind === 'ajuste' ? qty - current : -qty
  if (kind !== 'ajuste' && qty > current) return c.json({ error: `Só há ${current} ${current === 1 ? 'vazio' : 'vazios'} deste item aqui.` }, 400)
  if (delta === 0) return c.json({ error: 'A contagem já é essa — nada a ajustar.' }, 400)
  const statements = emptyStatements({ supplyId: supply.id, location, kind, delta, when, note: str(body.note, 500), userId: c.get('user').id, expected: current })
  await db.batch(statements)
  const ok = await db.prepare('SELECT 1 AS ok FROM printer_supply_empty_moves WHERE id = ?').get(statements[0].emptyMoveId)
  if (!ok) return c.json({ error: 'A contagem mudou enquanto você registrava — confira e tente de novo.' }, 409)
  return c.json(await one(db, supply.id))
})

// GET /:id/empties?location= — histórico dos vazios do item no prédio
app.get('/:id/empties', async c => {
  const loc = c.req.query('location')
  if (!LOCATIONS.includes(loc)) return c.json({ error: 'Prédio inválido' }, 400)
  return c.json(await c.get('db').prepare(`
    SELECT e.*, p.model AS printer_model, p.department AS printer_department, u.name AS user_name
    FROM printer_supply_empty_moves e
    LEFT JOIN printer_supply_movements m ON m.id = e.movement_id
    LEFT JOIN printers p ON p.id = m.printer_id
    LEFT JOIN users u ON u.id = e.created_by
    WHERE e.supply_id = ? AND e.location = ?
    ORDER BY e.happened_at DESC, e.created_at DESC LIMIT 100
  `).all(c.req.param('id'), loc))
})

// POST /:id/movements { kind, location, quantity, printer_id?, to_location?, happened_at?, note? }
//   entrada: +quantity · troca: −quantity numa impressora do mesmo prédio ·
//   transferencia: −quantity aqui e +quantity em to_location · ajuste: quantity = saldo contado
app.post('/:id/movements', async c => {
  const db = c.get('db')
  const supply = await db.prepare('SELECT * FROM printer_supplies WHERE id = ?').get(c.req.param('id'))
  if (!supply) return c.json({ error: 'Insumo não encontrado' }, 404)
  const body = await c.req.json()
  const { kind, location } = body
  if (!KINDS.includes(kind)) return c.json({ error: 'Tipo de movimento inválido' }, 400)
  if (!LOCATIONS.includes(location)) return c.json({ error: 'Prédio inválido' }, 400)
  const qty = int(body.quantity)
  if (!(qty >= (kind === 'ajuste' ? 0 : 1) && qty <= MAX_QTY)) return c.json({ error: 'Quantidade inválida' }, 400)
  const when = body.happened_at ? String(body.happened_at) : nowBrasilia()
  if (!validWhen(when)) return c.json({ error: 'Data/hora inválida' }, 400)
  const note = str(body.note, 500)
  const userId = c.get('user').id
  const current = (await db.prepare('SELECT quantity FROM printer_supply_stock WHERE supply_id = ? AND location = ?').get(supply.id, location))?.quantity ?? 0

  let statements = []
  const ids = []
  if (kind === 'entrada') {
    const entry = cleanEntry(body)
    if (entry.error) return c.json(entry, 400)
    ids.push(uuid())
    statements = moveStatements({ id: ids[0], supplyId: supply.id, location, kind, expected: current, delta: qty, when, note, userId, entry })
  } else if (kind === 'troca') {
    const printer = body.printer_id ? await db.prepare('SELECT id, location FROM printers WHERE id = ?').get(body.printer_id) : null
    if (!printer) return c.json({ error: 'Escolha a impressora em que o insumo foi trocado' }, 400)
    if (stockLocationOf(printer.location) !== location) return c.json({ error: 'A impressora é de outro prédio — tire o insumo do estoque daquele prédio.' }, 400)
    if (qty > current) return c.json({ error: `Saldo insuficiente em ${location.toUpperCase()} (tem ${current}).` }, 400)
    ids.push(uuid())
    statements = [
      ...moveStatements({ id: ids[0], supplyId: supply.id, location, kind, expected: current, delta: -qty, printerId: printer.id, when, note, userId }),
      // o que saiu da impressora vira VAZIO guardado na TI (só se a troca gravou)
      ...emptyStatements({ supplyId: supply.id, location, kind: 'troca', delta: qty, movementId: ids[0], when, note: null, userId, requireId: ids[0] }),
    ]
  } else if (kind === 'transferencia') {
    const to = body.to_location
    if (!LOCATIONS.includes(to) || to === location) return c.json({ error: 'Escolha o prédio de destino' }, 400)
    if (qty > current) return c.json({ error: `Saldo insuficiente em ${location.toUpperCase()} (tem ${current}).` }, 400)
    const toCurrent = (await db.prepare('SELECT quantity FROM printer_supply_stock WHERE supply_id = ? AND location = ?').get(supply.id, to))?.quantity ?? 0
    ids.push(uuid(), uuid())
    statements = [
      ...moveStatements({ id: ids[0], supplyId: supply.id, location, kind: 'transferencia_saida', expected: current, delta: -qty, relatedLocation: to, when, note, userId }),
      ...moveStatements({ id: ids[1], supplyId: supply.id, location: to, kind: 'transferencia_entrada', expected: toCurrent, delta: qty, relatedLocation: location, when, note, userId, requireId: ids[0] }),
    ]
  } else {
    const delta = qty - current
    if (delta === 0) return c.json({ error: 'O saldo já é esse — nada a ajustar.' }, 400)
    ids.push(uuid())
    statements = moveStatements({ id: ids[0], supplyId: supply.id, location, kind, expected: current, delta, when, note, userId })
  }

  await db.batch(statements)
  const saved = await db.prepare(`SELECT COUNT(*) AS n FROM printer_supply_movements WHERE id IN (${ids.map(() => '?').join(',')})`).get(...ids)
  if ((saved?.n || 0) !== ids.length) return c.json({ error: 'O saldo mudou enquanto você registrava — confira e tente de novo.' }, 409)
  return c.json(await one(db, supply.id))
})

export default app
