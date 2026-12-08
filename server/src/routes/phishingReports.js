import { Hono } from 'hono'
import { v4 as uuid } from 'uuid'
import { auth } from '../middleware/auth.js'

// "Reportar e-mail suspeito" (menu da conta, para TODO mundo logado — fora do portão
// por cargo). A TI vê e responde em Gestão → Segurança (/api/security/reports).
const app = new Hono()
app.use('*', auth)

const MAX_PER_DAY = 20
const clean = (v, max) => {
  const s = typeof v === 'string' ? v.replace(/[ \t]+/g, ' ').trim() : ''
  return s ? s.slice(0, max) : null
}
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

// GET /mine — meus reportes e a resposta da TI
app.get('/mine', async c => {
  const rows = await c.get('db').prepare(`SELECT id, sender, subject, received_on, description, status, answer, answered_at, created_at
    FROM phishing_reports WHERE reporter_id = ? ORDER BY created_at DESC LIMIT 50`).all(c.get('user').id)
  return c.json(rows)
})

// POST / {sender, subject, received_on?, description}
app.post('/', async c => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await c.req.json().catch(() => ({}))
  const f = {
    sender: clean(b.sender, 200), subject: clean(b.subject, 300),
    received_on: isDate(b.received_on) ? b.received_on : null, description: clean(b.description, 2000),
  }
  if (!f.sender && !f.subject) return c.json({ error: 'Informe quem mandou ou o assunto do e-mail.' }, 400)
  const today = (await db.prepare(`SELECT COUNT(*) AS n FROM phishing_reports WHERE reporter_id = ? AND created_at >= datetime('now', '-1 day')`).get(user.id))?.n || 0
  if (today >= MAX_PER_DAY) return c.json({ error: 'Muitos reportes em 24 horas. Fale com a TI pelo chamado.' }, 429)
  const id = uuid()
  // Quem cuida (Super Admin ou Segurança "editar") recebe no sininho.
  const team = await db.prepare(`SELECT u.id FROM users u LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.blocked_at IS NULL AND u.id != ? AND (u.system_role = 'super_admin' OR json_extract(r.permissions, '$.security') = 'edit') LIMIT 30`).all(user.id)
  const title = `E-mail suspeito reportado por ${String(user.name || 'alguém').slice(0, 60)}`
  const content = f.subject ? `Assunto: ${f.subject.slice(0, 120)}` : `De: ${f.sender}`
  await db.batch([
    { sql: 'INSERT INTO phishing_reports (id, reporter_id, sender, subject, received_on, description) VALUES (?, ?, ?, ?, ?, ?)',
      args: [id, user.id, f.sender, f.subject, f.received_on, f.description] },
    ...team.map(t => ({ sql: 'INSERT INTO notifications (id, user_id, type, title, content, link) VALUES (?, ?, ?, ?, ?, ?)',
      args: [uuid(), t.id, 'security', title, content, '/gestao/seguranca?aba=phishing'] })),
  ])
  return c.json({ id }, 201)
})

export default app
