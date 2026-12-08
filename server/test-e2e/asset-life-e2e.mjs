// E2E: Inventário → Vida útil. Agrupa por modelo (impressoras, empréstimo, Brain,
// Chromebooks do Google), não conta duas vezes o Chromebook de empréstimo que já está
// no Google, calcula a troca (ano de compra + vida útil; Google = fim do suporte) e
// só quem EDITA o Inventário grava. Rode em banco recém-subido ou depois das outras suítes.
//   cd server && node test-e2e/node-server.mjs   ·   node test-e2e/asset-life-e2e.mjs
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

// dados próprios do teste (modelos com nomes únicos)
await sql("INSERT INTO printers (id, location, model, created_by) VALUES ('pr-al1', 'sede', 'Teste  Laser X1', 'u-test'), ('pr-al2', 'adm', 'Teste Laser X1', 'u-test')")
await sql("INSERT INTO chromebooks (device_id, serial, asset_id, model, status, aue) VALUES ('cb-al1', 'S1', 'AL-001', 'Teste Chromebook Z', 'ACTIVE', '2020-06-01'), ('cb-al2', 'S2', 'AL-002', 'Teste Chromebook Z', 'ACTIVE', '2020-06-01'), ('cb-al3', 'S3', 'AL-003', 'Teste Chromebook Z', 'DEPROVISIONED', '2020-06-01')")
await sql("INSERT INTO equipment_inventory (id, building, equipment_model, variant, patrimony, created_by) VALUES ('ei-al1', 'sede', 'Chromebook', 'Teste azul', 'AL-001', 'u-test'), ('ei-al2', 'sede', 'Chromebook', 'Teste azul', 'AL-999', 'u-test')")

const find = (items, k) => items.find(i => i.key === k)
expect('Colaborador (sem Inventário) não vê', (await call('col', 'GET', '/api/asset-life')).s, 403)
let r = await call('aud', 'GET', '/api/asset-life')
expect('Auditor consulta', r.s, 200)
let pr = find(r.j.items, 'printer|Teste Laser X1')
expect('impressoras do mesmo modelo agrupadas (espaços normalizados)', [pr?.count, pr?.places], [2, ['ADM', 'SEDE']])
expect('tipo adivinhado + vida padrão', [pr?.type, pr?.life_default, pr?.ends], ['impressora', 5, [{ date: null, n: 2 }]])
const cb = find(r.j.items, 'google|Teste Chromebook Z')
expect('Google: desativados (DEPROVISIONED) fora; data = fim do suporte', [cb?.count, cb?.automatic, cb?.ends], [2, true, [{ date: '2020-06-01', n: 2 }]])
const loan = find(r.j.items, 'loan|Chromebook Teste azul')
expect('empréstimo que já está no Google não conta duas vezes', loan?.count, 1)

expect('Auditor NÃO grava', (await call('aud', 'PUT', '/api/asset-life/model', { key: 'printer|Teste Laser X1', acquired_year: 2018 })).s, 403)
expect('ano no futuro = 400', (await call('ana', 'PUT', '/api/asset-life/model', { key: 'printer|Teste Laser X1', acquired_year: 2999 })).s, 400)
expect('origem inválida = 400', (await call('ana', 'PUT', '/api/asset-life/model', { key: 'xyz|A', acquired_year: 2018 })).s, 400)
expect('tipo inválido = 400', (await call('ana', 'PUT', '/api/asset-life/model', { key: 'printer|Teste Laser X1', type: 'foguete' })).s, 400)
expect('Analista grava ano de compra + custo', (await call('ana', 'PUT', '/api/asset-life/model', { key: 'printer|Teste Laser X1', type: 'impressora', acquired_year: 2018, life_years: '', unit_cost: '2500.5' })).s, 200)
pr = find((await call('ana', 'GET', '/api/asset-life')).j.items, 'printer|Teste Laser X1')
expect('troca = compra + vida padrão (fim do ano)', [pr.acquired_year, pr.unit_cost, pr.ends], [2018, 2500.5, [{ date: '2023-12-31', n: 2 }]])
await call('ana', 'PUT', '/api/asset-life/model', { key: 'printer|Teste Laser X1', type: 'impressora', acquired_year: 2018, life_years: 10, unit_cost: 2500.5 })
pr = find((await call('ana', 'GET', '/api/asset-life')).j.items, 'printer|Teste Laser X1')
expect('vida útil própria muda a data', [pr.life_years, pr.ends[0].date], [10, '2028-12-31'])
await call('ana', 'PUT', '/api/asset-life/model', { key: 'google|Teste Chromebook Z', type: 'chromebook', acquired_year: 2015, unit_cost: 1800 })
const cb2 = find((await call('ana', 'GET', '/api/asset-life')).j.items, 'google|Teste Chromebook Z')
expect('Google: guarda o custo, ignora ano de compra', [cb2.unit_cost, cb2.acquired_year, cb2.ends[0].date], [1800, null, '2020-06-01'])

// limpeza
await sql("DELETE FROM printers WHERE id IN ('pr-al1', 'pr-al2')")
await sql("DELETE FROM chromebooks WHERE device_id IN ('cb-al1', 'cb-al2', 'cb-al3')")
await sql("DELETE FROM equipment_inventory WHERE id IN ('ei-al1', 'ei-al2')")
await sql("DELETE FROM asset_life_models WHERE key LIKE '%Teste%'")

console.log(ok ? '\nTUDO OK' : '\nHOUVE FALHA')
process.exit(ok ? 0 : 1)
