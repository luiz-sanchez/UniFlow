// E2E: Gestão → Apps aprovados (/api/app-catalog) — catálogo, análise de privacidade,
// pedido de análise por qualquer pessoa (inclusive o Professor) e o aviso da decisão.
//   cd server && node test-e2e/node-server.mjs
//   node test-e2e/app-catalog-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const sql = async (q, args = []) => (await fetch(`${BASE}/__mock/sql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: q, args }) })).json()
await sql(`INSERT OR IGNORE INTO users (id, name, email, password, system_role, role_id) VALUES ('u-prof-apps', 'Prof Apps', 'apps@pro.fecaf.com.br', 'x', 'user', 'role-professor')`)
const tok = (id, name = id) => new SignJWT({ id, name, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), ana: await tok('u-ana', 'Analista'), colab: await tok('u-col', 'Colab'), aud: await tok('u-aud'), prof: await tok('u-prof-apps', 'Prof Apps') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }
const notifsOf = async who => (await call(who, 'GET', '/api/notifications')).j?.notifications || []
const plusYear = d => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`

// ── Acesso ──────────────────────────────────────────────────────────────────
let r = await call('admin', 'GET', '/api/app-catalog')
expect('Super Admin abre o catálogo e pode editar', [r.s, r.j?.canEdit], [200, true])
expect('vem com os 5 apps do Google aprovados', r.j?.items?.filter(a => a.id.startsWith('app-') && a.status === 'aprovado').length, 5)
expect('privacidade vem como objeto', r.j?.items?.find(a => a.id === 'app-classroom')?.privacy?.ads, 'nao')
const today = r.j?.today
for (const who of ['ana', 'colab', 'aud', 'prof']) {
  r = await call(who, 'GET', '/api/app-catalog')
  expect(`${who} consulta o catálogo`, r.s, 200)
}
expect('Analista edita (cargo)', (await call('ana', 'GET', '/api/app-catalog')).j?.canEdit, true)
expect('Colaborador só consulta', (await call('colab', 'GET', '/api/app-catalog')).j?.canEdit, false)
expect('Professor só consulta', (await call('prof', 'GET', '/api/app-catalog')).j?.canEdit, false)
expect('Colaborador não cadastra', (await call('colab', 'POST', '/api/app-catalog', { name: 'X' })).s, 403)
expect('Professor não cadastra', (await call('prof', 'POST', '/api/app-catalog', { name: 'X' })).s, 403)
expect('Auditor não cadastra (só leitura)', (await call('aud', 'POST', '/api/app-catalog', { name: 'X' })).s, 403)
expect('módulo "apps" aparece nos cargos', (await call('admin', 'GET', '/api/admin/roles')).j?.modules?.some(m => m.key === 'apps'), true)

// ── Cadastro pela TI ────────────────────────────────────────────────────────
expect('sem nome = 400', (await call('admin', 'POST', '/api/app-catalog', { name: ' ' })).s, 400)
expect('link perigoso = 400', (await call('admin', 'POST', '/api/app-catalog', { name: 'Mal', url: 'javascript:alert(1)' })).s, 400)
expect('com restrições sem dizer qual = 400', (await call('admin', 'POST', '/api/app-catalog', { name: 'Kahoot', status: 'restricoes' })).s, 400)
expect('idade inválida = 400', (await call('admin', 'POST', '/api/app-catalog', { name: 'Kahoot', min_age: 99 })).s, 400)
expect('nome repetido (sem acento/maiúscula) = 409', (await call('admin', 'POST', '/api/app-catalog', { name: 'google  MÉET' })).s, 409)
r = await call('ana', 'POST', '/api/app-catalog', {
  name: 'Kahoot!', url: 'kahoot.com', category: 'avaliacao', audience: ['alunos', 'professores', 'xx'], min_age: 13, cost: 'freemium',
  status: 'restricoes', restrictions: 'Alunos entram com apelido, sem nome completo.',
  privacy: { students_data: 'sim', ads: 'nao', delete_data: 'nao_sei', inventado: 'sim', minors: 'talvez' },
})
expect('Analista cadastra com restrições', r.s, 201)
const kahoot = r.j?.id
let item = (await call('admin', 'GET', '/api/app-catalog')).j.items.find(a => a.id === kahoot)
expect('link ganha https e público só os válidos', [item.url, item.audience], ['https://kahoot.com', 'alunos,professores'])
expect('privacidade só guarda respostas válidas', item.privacy, { students_data: 'sim', ads: 'nao', delete_data: 'nao_sei' })
expect('decisão guarda quem/quando e revisão em 1 ano', [item.reviewed_by, !!item.reviewed_at, item.review_due], ['u-ana', true, plusYear(today)])

r = await call('admin', 'PUT', `/api/app-catalog/${kahoot}`, { status: 'nao_aprovado', restrictions: 'Mudou os termos: agora mostra propaganda.', review_due: '2027-03-01' })
item = (await call('admin', 'GET', '/api/app-catalog')).j.items.find(a => a.id === kahoot)
expect('TI muda a decisão (quem decidiu muda junto)', [r.s, item.status, item.reviewed_by, item.review_due, item.min_age], [200, 'nao_aprovado', 'u-test', '2027-03-01', 13])
expect('não aprovado sem motivo = 400', (await call('admin', 'PUT', `/api/app-catalog/${kahoot}`, { status: 'nao_aprovado', restrictions: '' })).s, 400)
expect('renomear para um nome que já existe = 409', (await call('admin', 'PUT', `/api/app-catalog/${kahoot}`, { name: 'Google Meet' })).s, 409)
expect('Colaborador não altera', (await call('colab', 'PUT', `/api/app-catalog/${kahoot}`, { status: 'aprovado' })).s, 403)

// ── Pedido de análise (qualquer pessoa) ─────────────────────────────────────
await sql("DELETE FROM notifications WHERE type = 'apps'")
expect('pedido sem "para que" = 400', (await call('prof', 'POST', '/api/app-catalog/requests', { name: 'Canva' })).s, 400)
r = await call('prof', 'POST', '/api/app-catalog/requests', { name: 'kahoot', purpose: 'Quiz' })
expect('pedir app que já está no catálogo = 409 com o id', [r.s, r.j?.id], [409, kahoot])
r = await call('prof', 'POST', '/api/app-catalog/requests', { name: 'Canva para Educação', url: 'https://www.canva.com/education/', purpose: 'Cartazes na aula de Artes', audience: '8º ano' })
expect('Professor pede análise', r.s, 201)
const canva = r.j?.id
let n = (await notifsOf('admin')).find(x => x.link === `/gestao/apps?app=${canva}`)
expect('Super Admin recebe o pedido no sininho', n?.title, 'Pedido de análise: Canva para Educação')
expect('Analista (Apps editar) também recebe', (await notifsOf('ana')).some(x => x.link === `/gestao/apps?app=${canva}`), true)
expect('Colaborador não recebe', (await notifsOf('colab')).some(x => x.link === `/gestao/apps?app=${canva}`), false)

r = await call('prof', 'GET', '/api/app-catalog')
item = r.j.items.find(a => a.id === canva)
expect('Professor vê o próprio pedido (em análise, com o "para que")', [item?.status, item?.mine, item?.request_purpose], ['analise', true, 'Cartazes na aula de Artes'])
item = (await call('colab', 'GET', '/api/app-catalog')).j.items.find(a => a.id === canva)
expect('outra pessoa não vê quem pediu nem o "para que"', [item?.mine, item?.requested_by_name, item?.request_purpose], [false, undefined, undefined])
item = (await call('ana', 'GET', '/api/app-catalog')).j.items.find(a => a.id === canva)
expect('quem analisa vê quem pediu', item?.requested_by_name, 'Prof Apps')

r = await call('ana', 'PUT', `/api/app-catalog/${canva}`, { category: 'ensino', privacy: { ads: 'nao' } })
expect('editar sem decidir não avisa ninguém', [r.s, (await notifsOf('prof')).filter(x => x.type === 'apps').length], [200, 0])
r = await call('ana', 'PUT', `/api/app-catalog/${canva}`, { status: 'restricoes', restrictions: 'Só com a conta da escola.' })
n = (await notifsOf('prof')).filter(x => x.type === 'apps')
expect('decidiu → Professor recebe a resposta', [r.s, n.length, n[0]?.title, n[0]?.content], [200, 1, 'Canva para Educação foi aprovado com restrições', 'Só com a conta da escola.'])
await call('ana', 'PUT', `/api/app-catalog/${canva}`, { restrictions: 'Só com a conta da escola (atualizado).' })
expect('mexer de novo sem mudar a decisão não repete o aviso', (await notifsOf('prof')).filter(x => x.type === 'apps').length, 1)

// limite de pedidos por dia
await sql("UPDATE app_catalog SET created_at = datetime('now') WHERE requested_by = 'u-prof-apps'")
for (let i = 0; i < 9; i++) await call('prof', 'POST', '/api/app-catalog/requests', { name: `App teste ${i}`, purpose: 'teste' })
expect('11º pedido em 24 h = 429', (await call('prof', 'POST', '/api/app-catalog/requests', { name: 'App demais', purpose: 'teste' })).s, 429)

// ── Excluir ─────────────────────────────────────────────────────────────────
expect('Colaborador não exclui', (await call('colab', 'DELETE', `/api/app-catalog/${kahoot}`)).s, 403)
expect('TI exclui', (await call('admin', 'DELETE', `/api/app-catalog/${kahoot}`)).s, 200)
expect('excluir de novo = 404', (await call('admin', 'DELETE', `/api/app-catalog/${kahoot}`)).s, 404)

// ── Limpa (as próximas suítes contam avisos do sininho) ─────────────────────
await sql("DELETE FROM notifications WHERE type = 'apps'")
await sql("DELETE FROM app_catalog WHERE id NOT LIKE 'app-%'")
await sql("DELETE FROM users WHERE id = 'u-prof-apps'")

process.exit(ok ? 0 : 1)
