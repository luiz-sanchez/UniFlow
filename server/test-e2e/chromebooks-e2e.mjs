// E2E: Inventário → Chromebooks (/api/chromebooks), cópia do Google Admin.
// Precisa do Google de mentira:
//   cd server && MOCK_GMAIL=1 node test-e2e/node-server.mjs
//   node test-e2e/chromebooks-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = id => new SignJWT({ id, name: id, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), colab: await tok('u-col'), aud: await tok('u-aud') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
const mock = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
const sql = (q, args = []) => mock('/__mock/sql', { sql: q, args })
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }

const dev = (n, extra = {}) => ({
  deviceId: `dev-${n}`, serialNumber: `SER${n}`, model: 'Acer Chromebook 311', status: 'ACTIVE',
  supportEndDate: '2027-06-01T00:00:00.000Z', orgUnitPath: '/Alunos/SEDE', annotatedAssetId: `PAT${n}`,
  recentUsers: [{ type: 'USER_TYPE_MANAGED', email: `aluno${n}@colegioser.com` }, { type: 'USER_TYPE_MANAGED', email: 'outro@colegioser.com' }],
  lastSync: '2026-12-01T10:00:00.000Z', osVersion: '130.0', macAddress: 'aabbcc', ...extra,
})

// começa limpo
await sql('DELETE FROM chromebooks'); await sql("DELETE FROM app_settings WHERE key = 'chromebooks_sync_status'")

// 1) escopo ainda não autorizado no Google Admin
await mock('/__mock/chromeos', { devices: [dev(1)], chromeosDenied: true })
let r = await call('admin', 'POST', '/api/chromebooks/sync')
expect('sem o escopo autorizado = 502', r.s, 502)
expect('código "not_authorized"', r.j?.status?.code, 'not_authorized')
r = await call('admin', 'GET', '/api/chromebooks')
expect('lista vazia e situação com o erro', [r.s, r.j?.devices?.length, r.j?.status?.ok], [200, 0, false])

// 2) conta sem permissão de admin de dispositivos
await mock('/__mock/chromeos', { chromeosForbidden: true })
r = await call('admin', 'POST', '/api/chromebooks/sync')
expect('Google 403 = código "forbidden"', r.j?.status?.code, 'forbidden')
expect('mostra o motivo do Google', /Not Authorized/.test(r.j?.status?.error || ''), true)

// 2b) Admin SDK API desligada no projeto do Google Cloud
await mock('/__mock/chromeos', { chromeosApiOff: true })
r = await call('admin', 'POST', '/api/chromebooks/sync')
expect('API desligada = código "api_disabled"', r.j?.status?.code, 'api_disabled')

// 3) funciona: 5 aparelhos, 3 páginas
await mock('/__mock/chromeos', { devices: [
  dev(1), dev(2, { supportEndDate: '2025-06-01T00:00:00.000Z' }), dev(3, { annotatedAssetId: undefined }),
  dev(4, { status: 'DEPROVISIONED', recentUsers: [] }), dev(5, { supportEndDate: undefined }),
] })
r = await call('admin', 'POST', '/api/chromebooks/sync')
expect('Atualizar agora lê as 3 páginas', [r.s, r.j?.status?.count, r.j?.status?.complete], [200, 5, true])
r = await call('admin', 'GET', '/api/chromebooks')
const list = r.j?.devices || []
expect('5 aparelhos na lista', list.length, 5)
expect('ordem: fim de suporte mais cedo primeiro, sem data no fim', [list[0].serial, list[4].serial], ['SER2', 'SER5'])
const d1 = list.find(d => d.serial === 'SER1')
expect('campos copiados', [d1.aue, d1.org_unit, d1.asset_id, d1.last_user, d1.os_version], ['2027-06-01', '/Alunos/SEDE', 'PAT1', 'aluno1@colegioser.com', '130.0'])
expect('últimos usuários viram lista', d1.recent_users, ['aluno1@colegioser.com', 'outro@colegioser.com'])
expect('não puxa de novo logo depois (cópia recente)', r.j?.refreshing, false)

// 4) ligação com Empréstimos: patrimônio (e nº de série quando não tem patrimônio)
await sql(`INSERT INTO equipment_loans (id, requester_name, equipment_model, patrimony, status, created_by) VALUES
  ('cb-e2e-1', 'Prof. Teste', 'Chromebook', 'pat1', 'aguardando_devolucao', 'u-test'),
  ('cb-e2e-2', 'Prof. Serie', 'Chromebook', 'SER3', 'uso_permanente', 'u-test'),
  ('cb-e2e-3', 'Prof. Antigo', 'Chromebook', 'PAT2', 'devolvido', 'u-test')`)
r = await call('admin', 'GET', '/api/chromebooks')
const by = Object.fromEntries((r.j?.devices || []).map(d => [d.serial, d.loan?.requester_name || null]))
expect('emprestado pelo patrimônio (sem diferenciar maiúscula)', by.SER1, 'Prof. Teste')
expect('emprestado pelo nº de série', by.SER3, 'Prof. Serie')
expect('devolvido não aparece', by.SER2, null)

// 5) permissões: Auditor vê (sem Atualizar), Colaborador não vê
r = await call('aud', 'GET', '/api/chromebooks')
expect('Auditor vê', [r.s, r.j?.devices?.length], [200, 5])
expect('Auditor não atualiza', (await call('aud', 'POST', '/api/chromebooks/sync')).s, 403)
expect('Colaborador não vê', (await call('colab', 'GET', '/api/chromebooks')).s, 403)

// 6) aparelho que saiu do Google some na próxima cópia completa
await mock('/__mock/chromeos', { devices: [dev(1), dev(2)] })
r = await call('admin', 'POST', '/api/chromebooks/sync')
expect('nova cópia com 2', r.j?.status?.count, 2)
expect('os que saíram do Google foram apagados', (await call('admin', 'GET', '/api/chromebooks')).j?.devices?.length, 2)

// 7) cópia velha (> 12 h) refaz sozinha ao abrir a tela
await mock('/__mock/chromeos', { devices: [dev(1), dev(2), dev(6)] })
const old = new Date(Date.now() - 13 * 3600 * 1000).toISOString()
await sql("UPDATE app_settings SET value = ? WHERE key = 'chromebooks_sync_status'", [JSON.stringify({ at: old, ok: true, count: 2 })])
r = await call('admin', 'GET', '/api/chromebooks')
expect('cópia velha: avisa que está atualizando', r.j?.refreshing, true)
await new Promise(res => setTimeout(res, 800))
expect('depois de atualizar em segundo plano tem 3', (await call('admin', 'GET', '/api/chromebooks')).j?.devices?.length, 3)

// 8) data do Google de verdade (autoUpdateThrough / autoUpdateExpiration) e "Patrimônio 05288" digitado no campo
await mock('/__mock/chromeos', { devices: [
  dev(7, { supportEndDate: undefined, autoUpdateThrough: '2026-06-30', annotatedAssetId: 'Patrimônio 05288' }),
  dev(8, { supportEndDate: undefined, autoUpdateExpiration: String(Date.UTC(2029, 5, 1)) }),
] })
await sql("INSERT INTO equipment_loans (id, requester_name, equipment_model, patrimony, status, created_by) VALUES ('cb-e2e-4', 'Prof. Prefixo', 'Chromebook', '05288', 'aguardando_devolucao', 'u-test')")
await call('admin', 'POST', '/api/chromebooks/sync')
r = await call('admin', 'GET', '/api/chromebooks')
const b = Object.fromEntries((r.j?.devices || []).map(d => [d.serial, d]))
expect('fim do suporte vem do autoUpdateThrough', b.SER7?.aue, '2026-06-30')
expect('ou do autoUpdateExpiration (milissegundos)', b.SER8?.aue, '2029-06-01')
expect('"Patrimônio 05288" vira 05288 e casa com o empréstimo', [b.SER7?.asset_id, b.SER7?.loan?.requester_name], ['05288', 'Prof. Prefixo'])

await sql("DELETE FROM equipment_loans WHERE id LIKE 'cb-e2e-%'")
console.log(ok ? '\nTUDO OK' : '\nHOUVE FALHA')
process.exit(ok ? 0 : 1)
