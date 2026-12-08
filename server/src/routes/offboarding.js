import { Hono } from 'hono'
import { v4 as uuid } from 'uuid'
import { auth } from '../middleware/auth.js'
import { accessOf, levelOf } from '../lib/permissions.js'

// Time → Saída de pessoa (desligamento). Módulo `team` (RESOURCE_MODULE.offboarding):
// o portão do worker.js barra quem não tem o Time e quem só tem "ver" tentando escrever.
// Sem departamento: é trabalho da TI.
//
// A saída guarda uma LISTA DE PASSOS. Ao abrir (e no "Procurar de novo") o UniFlow
// procura o que a pessoa tem e cria um passo para cada coisa. As ações de verdade
// (devolver empréstimo, tirar do Cofre, bloquear login, tirar da Escala) são feitas
// pela tela chamando as rotas que já existem — com as permissões delas — e depois
// o passo é marcado. Aqui só se calcula a situação ao vivo de cada passo (`resolved`).
const app = new Hono()
app.use('*', auth)

const clean = (v, max) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s ? s.slice(0, max) : null
}
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const norm = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim()
const tokens = v => norm(v).split(/\s+/).filter(t => t.length > 2 && !['dos', 'das', 'de', 'da', 'do'].includes(t))
// Kit do Brain é do mesmo nome? Todas as palavras do nome mais curto aparecem no outro (mín. 2).
function sameName(a, b) {
  const ta = tokens(a), tb = tokens(b)
  const [small, big] = ta.length <= tb.length ? [ta, tb] : [tb, ta]
  if (small.length < 2) return norm(a) === norm(b) && !!norm(a)
  return small.every(t => big.includes(t))
}

const isSuperAdmin = access => access?.systemRole === 'super_admin'
const MANUAL = code => code.startsWith('custom:') || code.startsWith('google_')

// Passos que a saída deveria ter agora (mesmo `code` = mesmo passo; não duplica).
async function scanSteps(db, access, off) {
  const steps = []
  const email = off.person_email ? off.person_email.toLowerCase() : null
  let sort = 0
  const add = (code, label, detail) => steps.push({ code, label, detail: detail || null, sort: sort++ })

  if (email && levelOf(access, 'loans') !== 'none') {
    const loans = await db.prepare(`SELECT id, equipment_model, patrimony, loan_date, status FROM equipment_loans
      WHERE lower(requester_email) = ? AND status != 'devolvido' ORDER BY loan_date`).all(email)
    for (const l of loans) {
      add(`loan:${l.id}`, `Recolher ${l.equipment_model}${l.patrimony ? ` (patrimônio ${l.patrimony})` : ''}`,
        `Empréstimo de ${l.loan_date?.split('-').reverse().join('/') || '—'}${l.status === 'uso_permanente' ? ' · uso permanente' : ''}`)
    }
  }
  if (levelOf(access, 'inventory') !== 'none') {
    const kits = await db.prepare("SELECT id, holder_name, asset_tag, sector FROM inventory_items WHERE kind = 'brain'").all()
    for (const k of kits.filter(k => sameName(k.holder_name, off.person_name))) {
      add(`brain:${k.id}`, `Recolher kit Brain${k.asset_tag ? ` (patrimônio ${k.asset_tag})` : ''}`, `No Inventário em nome de ${k.holder_name}${k.sector ? ` · ${k.sector}` : ''}`)
    }
    if (email) {
      const cbs = await db.prepare(`SELECT device_id AS id, serial, asset_id, model, last_user FROM chromebooks
        WHERE lower(last_user) = ? OR lower(recent_users) LIKE ?`).all(email, `%"${email.replace(/[%_"]/g, '')}"%`)
      for (const cb of cbs) {
        add(`chromebook:${cb.id}`, `Conferir Chromebook ${cb.asset_id || cb.serial || ''}`.trim(),
          `${cb.model || 'Chromebook'} · ${cb.last_user?.toLowerCase() === email ? 'foi a última pessoa a usar' : 'está entre os últimos usuários'}`)
      }
    }
  }
  if (off.user_id) {
    const vault = await db.prepare('SELECT 1 AS x FROM vault_access WHERE user_id = ?').get(off.user_id)
    if (vault) add('vault', 'Tirar o acesso ao Cofre de Senhas e às VLANs', 'Está na lista pessoal do Cofre')
    add('uniflow_login', 'Bloquear o login no UniFlow', 'Encerra a sessão na hora e não deixa entrar de novo')
  }
  const shift = await db.prepare(`SELECT id, name FROM shift_people WHERE active = 1 AND (user_id = ? OR lower(name) = lower(?))`)
    .all(off.user_id || '', off.person_name)
  for (const p of shift) add(`shift:${p.id}`, 'Tirar da Escala', `Aparece na Escala como ${p.name}`)

  if (email) {
    add('google_drive', 'Transferir os arquivos do Drive para o gestor', 'Google Admin → Contas → Transferência de dados')
    add('google_archive', 'Arquivar a conta Google', 'Licença "Usuário arquivado": a conta para de funcionar e os dados ficam guardados')
  }
  return steps
}

async function insertMissing(db, offId, wanted) {
  const have = new Set((await db.prepare('SELECT code FROM offboarding_steps WHERE offboarding_id = ?').all(offId)).map(r => r.code))
  const base = (await db.scalar('SELECT COALESCE(MAX(sort), -1) FROM offboarding_steps WHERE offboarding_id = ?', offId)) + 1
  const fresh = wanted.filter(s => !have.has(s.code))
  if (fresh.length) {
    await db.batch(fresh.map((s, k) => ({
      sql: 'INSERT INTO offboarding_steps (id, offboarding_id, code, label, detail, sort) VALUES (?, ?, ?, ?, ?, ?)',
      args: [uuid(), offId, s.code, s.label, s.detail, have.size ? base + k : s.sort],
    })))
  }
  return fresh.length
}

// Situação ao vivo de cada passo com ação (o que a pessoa ainda tem de verdade).
async function liveState(db, off, steps) {
  const ids = kind => steps.filter(s => s.code.startsWith(kind + ':')).map(s => s.code.slice(kind.length + 1))
  const inList = list => list.map(() => '?').join(',') || "''"
  const loanIds = ids('loan'), shiftIds = ids('shift')
  const [loans, shifts, user, vault] = await Promise.all([
    loanIds.length ? db.prepare(`SELECT id, status FROM equipment_loans WHERE id IN (${inList(loanIds)})`).all(...loanIds) : [],
    shiftIds.length ? db.prepare(`SELECT id, active FROM shift_people WHERE id IN (${inList(shiftIds)})`).all(...shiftIds) : [],
    off.user_id ? db.prepare('SELECT id, blocked_at, system_role FROM users WHERE id = ?').get(off.user_id) : null,
    off.user_id ? db.prepare('SELECT 1 AS x FROM vault_access WHERE user_id = ?').get(off.user_id) : null,
  ])
  const loanBy = Object.fromEntries(loans.map(l => [l.id, l.status]))
  const shiftBy = Object.fromEntries(shifts.map(p => [p.id, p.active]))
  return steps.map(s => {
    const [kind, ref] = [s.code.split(':')[0], s.code.split(':').slice(1).join(':')]
    let action = null, resolved = null
    if (kind === 'loan') { action = { type: 'loan', id: ref }; resolved = loanBy[ref] === undefined ? true : loanBy[ref] === 'devolvido' }
    else if (kind === 'shift') { action = { type: 'shift', id: ref }; resolved = shiftBy[ref] === undefined ? true : !shiftBy[ref] }
    else if (kind === 'vault') { action = { type: 'vault', id: off.user_id }; resolved = !vault }
    else if (kind === 'uniflow_login') {
      action = { type: 'block', id: off.user_id, superAdmin: user?.system_role === 'super_admin' }
      resolved = !user || !!user.blocked_at
    }
    return { ...s, action, resolved, manual: MANUAL(s.code) }
  })
}

async function detail(db, id) {
  const off = await db.prepare(`SELECT o.*, cu.name AS created_by_name, fu.name AS finished_by_name
    FROM offboardings o LEFT JOIN users cu ON cu.id = o.created_by LEFT JOIN users fu ON fu.id = o.finished_by
    WHERE o.id = ?`).get(id)
  if (!off) return null
  const steps = await db.prepare(`SELECT s.id, s.code, s.label, s.detail, s.sort, s.done_at, u.name AS done_by_name
    FROM offboarding_steps s LEFT JOIN users u ON u.id = s.done_by
    WHERE s.offboarding_id = ? ORDER BY s.sort, s.created_at`).all(id)
  return { ...off, steps: await liveState(db, off, steps) }
}

const notFound = c => c.json({ error: 'Saída não encontrada' }, 404)

// GET / — lista (?status=open|done|all), com o andamento
app.get('/', async c => {
  const status = c.req.query('status')
  const where = status === 'open' || status === 'done' ? 'WHERE o.status = ?' : ''
  const items = await c.get('db').prepare(`
    SELECT o.id, o.person_name, o.person_email, o.last_day, o.status, o.glpi_ticket_id, o.created_at, o.finished_at,
      u.name AS created_by_name,
      (SELECT COUNT(*) FROM offboarding_steps s WHERE s.offboarding_id = o.id) AS total,
      (SELECT COUNT(*) FROM offboarding_steps s WHERE s.offboarding_id = o.id AND s.done_at IS NOT NULL) AS done
    FROM offboardings o LEFT JOIN users u ON u.id = o.created_by
    ${where} ORDER BY o.status = 'done', COALESCE(o.last_day, o.created_at) DESC LIMIT 300
  `).all(...(where ? [status] : []))
  return c.json({ items })
})

// GET /suggestions — chamados da fila Desligamento (status 15 do GLPI) sem saída aberta.
// Vem do resumo do Backlog já guardado (não chama o GLPI).
app.get('/suggestions', async c => {
  const db = c.get('db')
  const row = await db.prepare("SELECT data FROM glpi_backlog_snapshot WHERE id = 'current'").get()
  let tickets = []
  try { tickets = (JSON.parse(row?.data || '{}').tickets || []).filter(t => Number(t.status) === 15) } catch { /* resumo inválido */ }
  if (!tickets.length) return c.json({ items: [] })
  const used = new Set((await db.prepare('SELECT glpi_ticket_id FROM offboardings WHERE glpi_ticket_id IS NOT NULL').all()).map(r => r.glpi_ticket_id))
  return c.json({ items: tickets.filter(t => !used.has(Number(t.id))).slice(0, 30).map(t => ({ id: Number(t.id), title: t.title, date_creation: t.date_creation })) })
})

// GET /:id — saída com os passos e a situação ao vivo
app.get('/:id', async c => {
  const d = await detail(c.get('db'), c.req.param('id'))
  return d ? c.json(d) : notFound(c)
})

// POST / { person_name, person_email, last_day, glpi_ticket_id, notes } — abre e já procura
app.post('/', async c => {
  const db = c.get('db')
  const body = await c.req.json().catch(() => ({}))
  const person_name = clean(body.person_name, 120)
  if (!person_name) return c.json({ error: 'Informe o nome da pessoa' }, 400)
  let person_email = clean(body.person_email, 160)?.toLowerCase() || null
  if (person_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person_email)) return c.json({ error: 'E-mail inválido' }, 400)
  const last_day = isDate(body.last_day) ? body.last_day : null
  const glpi = Number.isInteger(+body.glpi_ticket_id) && +body.glpi_ticket_id > 0 ? +body.glpi_ticket_id : null
  if (glpi && await db.prepare("SELECT 1 AS x FROM offboardings WHERE glpi_ticket_id = ?").get(glpi)) {
    return c.json({ error: `Já existe uma saída para o chamado #${glpi}.` }, 409)
  }
  if (person_email && await db.prepare("SELECT 1 AS x FROM offboardings WHERE person_email = ? AND status = 'open'").get(person_email)) {
    return c.json({ error: 'Já existe uma saída em aberto para este e-mail.' }, 409)
  }
  const user = person_email ? await db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(person_email) : null
  if (user && user.id === c.get('user').id) return c.json({ error: 'Você não pode abrir a saída da sua própria conta.' }, 400)
  const id = uuid()
  const off = { id, person_name, person_email, user_id: user?.id || null }
  await db.prepare(`INSERT INTO offboardings (id, person_name, person_email, user_id, last_day, glpi_ticket_id, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, person_name, person_email, off.user_id, last_day, glpi, clean(body.notes, 500), c.get('user').id)
  await insertMissing(db, id, await scanSteps(db, await accessOf(c), off))
  return c.json(await detail(db, id))
})

// PUT /:id { person_name, last_day, notes } — o e-mail não muda (a busca depende dele)
app.put('/:id', async c => {
  const db = c.get('db')
  const row = await db.prepare('SELECT * FROM offboardings WHERE id = ?').get(c.req.param('id'))
  if (!row) return notFound(c)
  const body = await c.req.json().catch(() => ({}))
  const person_name = body.person_name === undefined ? row.person_name : clean(body.person_name, 120)
  if (!person_name) return c.json({ error: 'Informe o nome da pessoa' }, 400)
  const last_day = body.last_day === undefined ? row.last_day : (isDate(body.last_day) ? body.last_day : null)
  const notes = body.notes === undefined ? row.notes : clean(body.notes, 500)
  await db.prepare('UPDATE offboardings SET person_name = ?, last_day = ?, notes = ? WHERE id = ?').run(person_name, last_day, notes, row.id)
  return c.json(await detail(db, row.id))
})

// POST /:id/rescan — procura de novo (empréstimo feito depois, Chromebook novo...)
app.post('/:id/rescan', async c => {
  const db = c.get('db')
  const row = await db.prepare('SELECT * FROM offboardings WHERE id = ?').get(c.req.param('id'))
  if (!row) return notFound(c)
  if (row.status === 'done') return c.json({ error: 'Reabra a saída para procurar de novo.' }, 409)
  const added = await insertMissing(db, row.id, await scanSteps(db, await accessOf(c), row))
  return c.json({ added, ...(await detail(db, row.id)) })
})

// POST /:id/steps { label } — passo manual a mais
app.post('/:id/steps', async c => {
  const db = c.get('db')
  const row = await db.prepare('SELECT id, status FROM offboardings WHERE id = ?').get(c.req.param('id'))
  if (!row) return notFound(c)
  const label = clean((await c.req.json().catch(() => ({}))).label, 160)
  if (!label) return c.json({ error: 'Escreva o passo' }, 400)
  await insertMissing(db, row.id, [{ code: `custom:${uuid()}`, label, detail: null, sort: 0 }])
  return c.json(await detail(db, row.id))
})

// PATCH /steps/:stepId { done }
app.patch('/steps/:stepId', async c => {
  const db = c.get('db')
  const step = await db.prepare(`SELECT s.id, s.offboarding_id, o.status FROM offboarding_steps s
    JOIN offboardings o ON o.id = s.offboarding_id WHERE s.id = ?`).get(c.req.param('stepId'))
  if (!step) return c.json({ error: 'Passo não encontrado' }, 404)
  if (step.status === 'done') return c.json({ error: 'Esta saída já foi concluída. Reabra para mexer.' }, 409)
  const done = !!(await c.req.json().catch(() => ({}))).done
  if (done) await db.prepare("UPDATE offboarding_steps SET done_at = datetime('now'), done_by = ? WHERE id = ? AND done_at IS NULL").run(c.get('user').id, step.id)
  else await db.prepare('UPDATE offboarding_steps SET done_at = NULL, done_by = NULL WHERE id = ?').run(step.id)
  return c.json(await detail(db, step.offboarding_id))
})

// DELETE /steps/:stepId — só passos manuais (os achados voltariam no "Procurar de novo")
app.delete('/steps/:stepId', async c => {
  const db = c.get('db')
  const step = await db.prepare('SELECT id, code, offboarding_id FROM offboarding_steps WHERE id = ?').get(c.req.param('stepId'))
  if (!step) return c.json({ error: 'Passo não encontrado' }, 404)
  if (!MANUAL(step.code)) return c.json({ error: 'Só dá para tirar os passos manuais.' }, 400)
  await db.prepare('DELETE FROM offboarding_steps WHERE id = ?').run(step.id)
  return c.json(await detail(db, step.offboarding_id))
})

// POST /:id/finish e /:id/reopen
app.post('/:id/finish', async c => {
  const db = c.get('db')
  const row = await db.prepare('SELECT id FROM offboardings WHERE id = ?').get(c.req.param('id'))
  if (!row) return notFound(c)
  await db.prepare("UPDATE offboardings SET status = 'done', finished_at = datetime('now'), finished_by = ? WHERE id = ?").run(c.get('user').id, row.id)
  return c.json(await detail(db, row.id))
})
app.post('/:id/reopen', async c => {
  const db = c.get('db')
  const row = await db.prepare('SELECT id FROM offboardings WHERE id = ?').get(c.req.param('id'))
  if (!row) return notFound(c)
  await db.prepare("UPDATE offboardings SET status = 'open', finished_at = NULL, finished_by = NULL WHERE id = ?").run(row.id)
  return c.json(await detail(db, row.id))
})

// DELETE /:id — só Super Admin
app.delete('/:id', async c => {
  const db = c.get('db')
  if (!isSuperAdmin(await accessOf(c))) return c.json({ error: 'Só o Super Admin pode apagar uma saída.' }, 403)
  const row = await db.prepare('SELECT id FROM offboardings WHERE id = ?').get(c.req.param('id'))
  if (!row) return notFound(c)
  await db.batch([
    { sql: 'DELETE FROM offboarding_steps WHERE offboarding_id = ?', args: [row.id] },
    { sql: 'DELETE FROM offboardings WHERE id = ?', args: [row.id] },
  ])
  return c.json({ ok: true })
})

export default app
