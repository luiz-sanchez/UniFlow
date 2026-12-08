// E2E: Time → Saída de pessoa. Ao abrir, o UniFlow acha o que a pessoa tem
// (empréstimo, kit Brain, Chromebook, Cofre, login, Escala) e vira passos; as ações
// usam as rotas de cada módulo; bloquear login derruba a sessão e recusa o Google.
//   cd server && node test-e2e/node-server.mjs   ·   node test-e2e/offboarding-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = (id, tv = 0) => new SignJWT({ id, name: id, email: `${id}@colegioser.com`, tv }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), col: await tok('u-col'), ana: await tok('u-ana'), off: await tok('u-off') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
const sql = (q, args = []) => fetch(BASE + '/__mock/sql', { method: 'POST', body: JSON.stringify({ sql: q, args }) }).then(x => x.json())
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }

// ── a pessoa que sai e o que ela tem ──
const EMAIL = 'saida.teste@colegioser.com'
await sql("DELETE FROM users WHERE id = 'u-off'")
// a tentativa do Analista no Cofre avisou o Super Admin (1 por pessoa/hora) — a suíte audit conta esses avisos
await sql("DELETE FROM notifications WHERE title LIKE '%Tentativa de acesso ao Cofre%'")
await sql("INSERT INTO users (id, name, email, password, system_role, role_id) VALUES ('u-off', 'Saída Teste da Silva', ?, '', 'user', 'role-analista')", [EMAIL])
await sql("INSERT OR IGNORE INTO vault_access (id, user_id, granted_by) VALUES ('va-off', 'u-off', 'u-test')")
await sql("INSERT INTO equipment_loans (id, requester_name, requester_email, equipment_model, patrimony, status, created_by) VALUES ('ln-off', 'Saída Teste', ?, 'Notebook Dell', '7001', 'aguardando_devolucao', 'u-test')", [EMAIL])
await sql("INSERT INTO equipment_loans (id, requester_name, requester_email, equipment_model, status, created_by) VALUES ('ln-off-old', 'Saída Teste', ?, 'Projetor', 'devolvido', 'u-test')", [EMAIL])
await sql("INSERT INTO inventory_items (id, kind, holder_name, asset_tag, created_by) VALUES ('br-off', 'brain', 'SAÍDA TESTE SILVA', '8888', 'u-test')")
await sql("INSERT INTO chromebooks (device_id, serial, asset_id, model, last_user, recent_users) VALUES ('cb-off', 'SER-OFF', '05999', 'Acer 311', ?, ?)", [EMAIL, JSON.stringify([EMAIL])])
await sql("INSERT INTO shift_people (id, name, user_id, created_by) VALUES ('sp-off', 'Saída Teste', 'u-off', 'u-test')")

// ── permissões ──
expect('Colaborador (Time "ver") consulta a lista', (await call('col', 'GET', '/api/offboarding')).s, 200)
expect('Colaborador NÃO abre saída', (await call('col', 'POST', '/api/offboarding', { person_name: 'X' })).s, 403)
expect('sem nome = 400', (await call('ana', 'POST', '/api/offboarding', { person_name: ' ' })).s, 400)

// ── abrir: a busca ──
let r = await call('ana', 'POST', '/api/offboarding', { person_name: 'Saída Teste da Silva', person_email: EMAIL.toUpperCase(), last_day: '2026-12-10' })
expect('Analista abre a saída', r.s, 200)
const off = r.j
const codes = (off?.steps || []).map(x => x.code).sort()
expect('achou empréstimo em aberto (o devolvido não)', codes.filter(c => c.startsWith('loan:')), ['loan:ln-off'])
expect('achou o kit Brain pelo nome', codes.includes('brain:br-off'), true)
expect('achou o Chromebook pelo último usuário', codes.includes('chromebook:cb-off'), true)
expect('achou Cofre, login e Escala', ['vault', 'uniflow_login', 'shift:sp-off'].every(c => codes.includes(c)), true)
expect('passos manuais do Google', ['google_archive', 'google_drive'].every(c => codes.includes(c)), true)
expect('ligou ao usuário do UniFlow', off?.user_id, 'u-off')
expect('e-mail repetido com saída aberta = 409', (await call('ana', 'POST', '/api/offboarding', { person_name: 'X', person_email: EMAIL })).s, 409)

const step = code => off.steps.find(x => x.code === code)
// ── ações ──
expect('Analista NÃO bloqueia login (só Super Admin)', (await call('ana', 'POST', '/api/admin/users/u-off/block')).s, 403)
expect('Analista NÃO tira do Cofre (só Super Admin)', (await call('ana', 'DELETE', '/api/vault/access/u-off')).s, 403)
expect('a pessoa ainda entra antes do bloqueio', (await call('off', 'GET', '/api/auth/me')).s, 200)
expect('Super Admin bloqueia o login', (await call('admin', 'POST', '/api/admin/users/u-off/block')).s, 200)
expect('a sessão dela cai na hora', (await call('off', 'GET', '/api/offboarding')).s, 401)
const { credential } = await (await fetch(`${BASE}/__mock/google-token`, { method: 'POST', body: JSON.stringify({ email: EMAIL }) })).json()
const login = await fetch(`${BASE}/api/auth/google`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) })
expect('o login pelo Google é recusado', login.status, 403)
expect('ninguém bloqueia a própria conta', (await call('admin', 'POST', '/api/admin/users/u-test/block')).s, 400)
await call('admin', 'DELETE', '/api/vault/access/u-off')
await call('ana', 'POST', '/api/equipment-loans/ln-off/status', { status: 'devolvido' })

r = await call('ana', 'GET', `/api/offboarding/${off.id}`)
const live = Object.fromEntries(r.j.steps.map(x => [x.code, x.resolved]))
expect('situação ao vivo: login, Cofre e empréstimo resolvidos; Escala não', [live.uniflow_login, live.vault, live['loan:ln-off'], live['shift:sp-off']], [true, true, true, false])

// ── marcar passos ──
r = await call('ana', 'PATCH', `/api/offboarding/steps/${step('vault').id}`, { done: true })
expect('marca o passo como feito', [r.s, !!r.j.steps.find(x => x.code === 'vault').done_at], [200, true])
expect('Colaborador NÃO marca passo', (await call('col', 'PATCH', `/api/offboarding/steps/${step('vault').id}`, { done: false })).s, 403)
r = await call('ana', 'POST', `/api/offboarding/${off.id}/steps`, { label: 'Recolher o crachá' })
const custom = r.j.steps.find(x => x.label === 'Recolher o crachá')
expect('passo manual a mais', [r.s, custom?.manual], [200, true])
expect('não tira passo achado pela busca', (await call('ana', 'DELETE', `/api/offboarding/steps/${step('vault').id}`)).s, 400)
expect('tira o passo manual', (await call('ana', 'DELETE', `/api/offboarding/steps/${custom.id}`)).s, 200)

// procurar de novo: empréstimo novo entra, nada duplica
await sql("INSERT INTO equipment_loans (id, requester_name, requester_email, equipment_model, status, created_by) VALUES ('ln-off-2', 'Saída Teste', ?, 'Caixa de som', 'aguardando_devolucao', 'u-test')", [EMAIL])
r = await call('ana', 'POST', `/api/offboarding/${off.id}/rescan`)
expect('procurar de novo acha só o que é novo', [r.s, r.j.added], [200, 1])

// ── concluir ──
r = await call('ana', 'POST', `/api/offboarding/${off.id}/finish`)
expect('conclui', r.j?.status, 'done')
expect('concluída não deixa marcar passo', (await call('ana', 'PATCH', `/api/offboarding/steps/${step('vault').id}`, { done: false })).s, 409)
expect('lista "Concluídas" tem a saída', (await call('col', 'GET', '/api/offboarding?status=done')).j.items.some(x => x.id === off.id), true)
expect('Analista NÃO apaga saída', (await call('ana', 'DELETE', `/api/offboarding/${off.id}`)).s, 403)
expect('Super Admin apaga', (await call('admin', 'DELETE', `/api/offboarding/${off.id}`)).s, 200)

// ── desbloquear volta a deixar entrar ──
expect('Super Admin desbloqueia', (await call('admin', 'POST', '/api/admin/users/u-off/unblock')).s, 200)
const { credential: c2 } = await (await fetch(`${BASE}/__mock/google-token`, { method: 'POST', body: JSON.stringify({ email: EMAIL }) })).json()
const login2 = await fetch(`${BASE}/api/auth/google`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: c2 }) })
expect('depois de desbloquear o login volta', login2.status, 200)

// limpeza
await sql("DELETE FROM equipment_loans WHERE id IN ('ln-off', 'ln-off-old', 'ln-off-2')")
await sql("DELETE FROM inventory_items WHERE id = 'br-off'")
await sql("DELETE FROM chromebooks WHERE device_id = 'cb-off'")
await sql("DELETE FROM shift_people WHERE id = 'sp-off'")
await sql("DELETE FROM users WHERE id = 'u-off'")
// a tentativa do Analista no Cofre avisou o Super Admin (1 por pessoa/hora) — a suíte audit conta esses avisos
await sql("DELETE FROM notifications WHERE title LIKE '%Tentativa de acesso ao Cofre%'")

console.log(ok ? '\nTUDO OK' : '\nHOUVE FALHA')
process.exit(ok ? 0 : 1)
