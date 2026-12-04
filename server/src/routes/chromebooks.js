import { Hono } from 'hono'
import { auth } from '../middleware/auth.js'
import { accessOf, departmentFilter, levelOf } from '../lib/permissions.js'
import { syncChromebooks, readSyncStatus, claimSync } from '../lib/chromebookSync.js'
import { broadcastLive } from '../lib/liveHub.js'

// Inventário → Chromebooks (módulo `inventory`; o portão do worker.js barra quem não
// tem o módulo e quem só tem "ver" no POST). Cópia SÓ DE LEITURA do Google Admin.
const app = new Hono()
app.use('*', auth)

const STALE_MS = 12 * 60 * 60 * 1000
const key = v => String(v || '').trim().toLowerCase()

// GET / — aparelhos + situação da cópia. Se a cópia tem mais de 12 h, refaz em
// segundo plano (quem está na tela recebe o aviso do tempo real e recarrega).
app.get('/', async c => {
  const db = c.get('db')
  const access = await accessOf(c)
  const status = await readSyncStatus(db)
  const last = status?.at ? new Date(status.at).getTime() : 0
  let refreshing = false
  if (Date.now() - last > STALE_MS && await claimSync(db)) {
    refreshing = true
    c.executionCtx.waitUntil(syncChromebooks(c.env, db)
      .then(st => broadcastLive(c.env, { r: 'chromebooks' }).then(() => st))
      .catch(e => console.error('[chromebooks] sync em segundo plano', e.message)))
  }

  const devices = await db.prepare(`
    SELECT device_id, serial, model, status, aue, org_unit, asset_id, location, annotated_user, notes,
      last_user, recent_users, last_sync, os_version, mac
    FROM chromebooks ORDER BY aue IS NULL, aue, serial
  `).all()

  // Empréstimo em aberto com o mesmo patrimônio (ou nº de série) — só para quem vê Empréstimos.
  if (levelOf(access, 'loans') !== 'none' && devices.length) {
    const dept = departmentFilter(access, 'e.department_id')
    const loans = await db.prepare(`
      SELECT e.id, e.patrimony, e.requester_name, e.building, e.location, e.loan_date, e.status
      FROM equipment_loans e
      WHERE e.status IN ('aguardando_devolucao', 'uso_permanente') AND e.patrimony IS NOT NULL AND e.patrimony != ''${dept.sql}
    `).all(...dept.args)
    const byTag = new Map(loans.map(l => [key(l.patrimony), l]))
    for (const d of devices) {
      const l = byTag.get(key(d.asset_id)) || byTag.get(key(d.serial))
      if (l && (d.asset_id || d.serial)) d.loan = { requester_name: l.requester_name, building: l.building, location: l.location, loan_date: l.loan_date, status: l.status }
    }
  }
  for (const d of devices) {
    try { d.recent_users = d.recent_users ? JSON.parse(d.recent_users) : [] } catch { d.recent_users = [] }
  }
  return c.json({ devices, status: status ? { ...status, running: refreshing || !!status.running_since } : { running: refreshing }, refreshing })
})

// POST /sync — "Atualizar agora" (quem edita o Inventário). Espera terminar.
app.post('/sync', async c => {
  const db = c.get('db')
  if (!(await claimSync(db))) return c.json({ error: 'Já está atualizando. Espere um pouco.' }, 409)
  const st = await syncChromebooks(c.env, db)
  return c.json({ status: st }, st.ok ? 200 : 502)
})

export default app
