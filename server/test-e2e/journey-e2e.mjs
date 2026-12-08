// E2E: Time → Jornada. Cada pessoa edita a PRÓPRIA jornada (marcos e história),
// mesmo com o Time só em "ver" (Colaborador); a de outra pessoa, não. A lista de
// quem aparece continua só com o Super Admin.
//   cd server && node test-e2e/node-server.mjs   ·   node test-e2e/journey-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = id => new SignJWT({ id, name: id, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), col: await tok('u-col'), ana: await tok('u-ana') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }
const marco = { event_date: '2024-03-01', title: 'Entrei na equipe' }

// fora da Jornada: nem a própria
expect('fora da Jornada não cria marco nem na própria', (await call('col', 'POST', '/api/journey/u-col/events', marco)).s, 403)
expect('Colaborador não põe ninguém na Jornada', (await call('col', 'POST', '/api/journey/members', { user_id: 'u-col' })).s, 403)

await call('admin', 'POST', '/api/journey/members', { user_id: 'u-col' })
await call('admin', 'POST', '/api/journey/members', { user_id: 'u-ana' })

// a própria jornada (Colaborador = Time só "ver")
let r = await call('col', 'POST', '/api/journey/u-col/events', marco)
expect('Colaborador cria marco na PRÓPRIA jornada', [r.s, r.j?.title], [200, 'Entrei na equipe'])
const mine = r.j?.id
r = await call('col', 'PUT', `/api/journey/events/${mine}`, { ...marco, title: 'Cheguei na TI' })
expect('edita o próprio marco', [r.s, r.j?.title], [200, 'Cheguei na TI'])
expect('escreve a própria história', (await call('col', 'PUT', '/api/journey/u-col/story', { story: 'Minha história' })).s, 200)
expect('história gravada', (await call('col', 'GET', '/api/journey/u-col')).j?.story, 'Minha história')

// a jornada dos outros
r = await call('ana', 'POST', '/api/journey/u-ana/events', marco)
const other = r.j?.id
expect('Analista cria na dela', r.s, 200)
expect('Colaborador NÃO cria marco na jornada de outra pessoa', (await call('col', 'POST', '/api/journey/u-ana/events', marco)).s, 403)
expect('NÃO edita marco de outra pessoa', (await call('col', 'PUT', `/api/journey/events/${other}`, { ...marco, title: 'x' })).s, 403)
expect('NÃO apaga marco de outra pessoa', (await call('col', 'DELETE', `/api/journey/events/${other}`)).s, 403)
expect('NÃO escreve a história de outra pessoa', (await call('col', 'PUT', '/api/journey/u-ana/story', { story: 'x' })).s, 403)
expect('Analista (Time "editar") também não mexe na de outra pessoa', (await call('ana', 'PUT', `/api/journey/events/${mine}`, { ...marco, title: 'x' })).s, 403)
expect('Colaborador não tira ninguém da Jornada', (await call('col', 'DELETE', '/api/journey/members/u-ana')).s, 403)

// Super Admin continua editando todas
expect('Super Admin edita a jornada de qualquer pessoa', (await call('admin', 'PUT', `/api/journey/events/${mine}`, { ...marco, title: 'Ajustado' })).s, 200)

// apagar o próprio + limpeza
expect('apaga o próprio marco', (await call('col', 'DELETE', `/api/journey/events/${mine}`)).s, 200)
await call('admin', 'DELETE', `/api/journey/events/${other}`)
await call('admin', 'PUT', '/api/journey/u-col/story', { story: '' })
await call('admin', 'DELETE', '/api/journey/members/u-col')
await call('admin', 'DELETE', '/api/journey/members/u-ana')

console.log(ok ? '\nTUDO OK' : '\nHOUVE FALHA')
process.exit(ok ? 0 : 1)
