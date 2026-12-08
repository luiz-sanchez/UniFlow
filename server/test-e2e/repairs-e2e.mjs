// E2E: Inventário → Consertos e garantia. Registrar/editar/excluir, ficha do aparelho
// (controles + garantia + incidentes pelo patrimônio), garantia em lote, "problemático"
// (3+ consertos/incidentes em 12 meses) e quem pode o quê.
//   cd server && node test-e2e/node-server.mjs   ·   node test-e2e/repairs-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = id => new SignJWT({ id, name: id, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), ana: await tok('u-ana'), aud: await tok('u-aud'), col: await tok('u-col') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
const sql = (q, args = []) => fetch(BASE + '/__mock/sql', { method: 'POST', body: JSON.stringify({ sql: q, args }) }).then(x => x.json())
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }
const today = new Date().toISOString().slice(0, 10)
const nextYear = `${+today.slice(0, 4) + 1}${today.slice(4)}`

await sql("INSERT INTO chromebooks (device_id, serial, asset_id, model, status) VALUES ('cb-rp', 'SER-RP', 'RP-100', 'Samsung Chromebook 4', 'ACTIVE')")
await sql("INSERT INTO lab_incidents (id, building, lab, category, title, patrimony, occurred_at, created_by) VALUES ('li-rp', 'sede', 'Laboratório 05', 'maquina', 'Não liga', ' RP-100 ', ?, 'u-test')", [`${today}T09:00`])

// permissões
expect('Colaborador (sem Inventário) não vê', (await call('col', 'GET', '/api/repairs')).s, 403)
expect('Auditor consulta', (await call('aud', 'GET', '/api/repairs')).s, 200)
expect('Auditor NÃO registra', (await call('aud', 'POST', '/api/repairs', { patrimony: 'RP-100', problem: 'x' })).s, 403)
expect('sem defeito = 400', (await call('ana', 'POST', '/api/repairs', { patrimony: 'RP-100' })).s, 400)

// ficha antes do conserto
let r = await call('ana', 'GET', '/api/repairs/device/' + encodeURIComponent('Patrimônio RP-100'))
expect('ficha acha o Chromebook pelo patrimônio (prefixo "Patrimônio" sai)', [r.s, r.j?.patrimony, r.j?.found?.[0]?.label], [200, 'RP-100', 'Samsung Chromebook 4'])
expect('ficha traz o incidente do mesmo patrimônio', r.j?.incidents?.map(i => i.id), ['li-rp'])

// garantia em lote
r = await call('ana', 'PUT', '/api/repairs/warranty', { patrimonies: 'RP-100\nRP-101, RP-102 RP-100', warranty_until: nextYear, vendor: 'Samsung' })
expect('garantia lançada em lote (repetido conta 1)', [r.s, r.j?.count], [200, 3])
expect('garantia sem data = 400', (await call('ana', 'PUT', '/api/repairs/warranty', { patrimonies: 'RP-1' })).s, 400)
expect('ficha mostra a garantia', (await call('ana', 'GET', '/api/repairs/device/RP-100')).j?.warranty?.vendor, 'Samsung')

// consertos
r = await call('ana', 'POST', '/api/repairs', { patrimony: 'RP-100', device_label: 'Samsung Chromebook 4', problem: 'Tela quebrada', vendor: 'Assistência X', cost: '350,50', incident_id: 'li-rp' })
expect('registra conserto (custo com vírgula)', [r.s, r.j?.cost, r.j?.status, r.j?.incident_id], [200, 350.5, 'na_assistencia', 'li-rp'])
const rep1 = r.j
expect('1 conserto + 1 incidente ainda NÃO é problemático', (await call('ana', 'GET', '/api/repairs')).j.problematic.some(p => p.patrimony === 'RP-100'), false)
r = await call('ana', 'POST', '/api/repairs', { patrimony: 'RP-100', problem: 'Teclado', internal: true, vendor: 'ignorado' })
expect('conserto interno não guarda assistência', [r.j?.internal, r.j?.vendor], [1, null])
const rep2 = r.j
expect('2 consertos + 1 incidente = 3 ocorrências = problemático', (await call('ana', 'GET', '/api/repairs')).j.problematic.some(p => p.patrimony === 'RP-100'), true)
await call('ana', 'POST', '/api/repairs', { patrimony: 'RP-100', problem: 'Bateria', vendor: 'Assistência X', cost: 100 })
r = await call('ana', 'GET', '/api/repairs')
const prob = r.j.problematic.find(p => p.patrimony === 'RP-100')
expect('3 consertos + 1 incidente = problemático, com o gasto somado', [prob?.repairs, prob?.incidents, prob?.cost], [3, 1, 450.5])
expect('assistências sugeridas', (await call('ana', 'GET', '/api/repairs/vendors')).j.includes('Assistência X'), true)

// situação
r = await call('ana', 'PUT', `/api/repairs/${rep1.id}`, { status: 'pronto' })
expect('"Pronto" sem data de volta = hoje', [r.s, r.j?.status, r.j?.returned_on], [200, 'pronto', today])
r = await call('ana', 'PUT', `/api/repairs/${rep1.id}`, { status: 'na_assistencia' })
expect('voltou para a assistência limpa a volta', [r.j?.status, r.j?.returned_on], ['na_assistencia', null])
expect('volta antes do envio = 400', (await call('ana', 'PUT', `/api/repairs/${rep1.id}`, { status: 'pronto', sent_on: '2026-05-10', returned_on: '2026-05-01' })).s, 400)
expect('rota de garantia não é confundida com id', (await call('ana', 'PUT', '/api/repairs/warranty', { patrimonies: 'RP-103', warranty_until: nextYear })).j?.count, 1)

// excluir
expect('Analista (que registrou) exclui o próprio', (await call('ana', 'DELETE', `/api/repairs/${rep2.id}`)).s, 200)
const other = (await call('admin', 'POST', '/api/repairs', { patrimony: 'RP-200', problem: 'x' })).j
expect('Analista NÃO exclui o de outra pessoa', (await call('ana', 'DELETE', `/api/repairs/${other.id}`)).s, 403)
expect('Super Admin exclui', (await call('admin', 'DELETE', `/api/repairs/${other.id}`)).s, 200)
expect('tira a garantia', (await call('ana', 'DELETE', '/api/repairs/warranty/RP-101')).s, 200)

// limpeza
await sql("DELETE FROM asset_repairs WHERE patrimony LIKE 'RP-%'")
await sql("DELETE FROM asset_warranties WHERE patrimony LIKE 'RP-%'")
await sql("DELETE FROM lab_incidents WHERE id = 'li-rp'")
await sql("DELETE FROM chromebooks WHERE device_id = 'cb-rp'")

console.log(ok ? '\nTUDO OK' : '\nHOUVE FALHA')
process.exit(ok ? 0 : 1)
