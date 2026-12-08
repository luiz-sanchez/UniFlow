// E2E: Gestão → Ativos e riscos (/api/it-assets) — módulo Segurança: editar mexe,
// ver consulta, sem o módulo = 403. Risco vira item do checklist da Segurança.
//   cd server && node test-e2e/node-server.mjs
//   node test-e2e/it-assets-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = (id, name = id) => new SignJWT({ id, name, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), ana: await tok('u-ana', 'Analista'), colab: await tok('u-col', 'Colab'), aud: await tok('u-aud') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
const sql = async (q, args = []) => (await fetch(`${BASE}/__mock/sql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: q, args }) })).json()
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }

// ── Acesso ──────────────────────────────────────────────────────────────────
let r = await call('admin', 'GET', '/api/it-assets')
expect('Super Admin abre', r.s, 200)
expect('vem com os 4 ativos iniciais', r.j?.assets?.filter(a => a.id.startsWith('ita-')).length, 4)
expect('e os 2 riscos iniciais (com o nome do ativo)', r.j?.risks?.filter(x => x.id.startsWith('itr-')).map(x => x.asset_name).sort(),
  ['Firewall e link de internet', 'Google Workspace (e-mail, Drive, Sala de Aula)'])
const today = r.j?.today
expect('Analista consulta (Segurança = ver)', (await call('ana', 'GET', '/api/it-assets')).s, 200)
expect('Auditor consulta', (await call('aud', 'GET', '/api/it-assets')).s, 200)
expect('Colaborador não vê (sem Segurança)', (await call('colab', 'GET', '/api/it-assets')).s, 403)
expect('Analista (só ver) não cadastra', (await call('ana', 'POST', '/api/it-assets', { name: 'X' })).s, 403)
expect('Analista (só ver) não cria risco', (await call('ana', 'POST', '/api/it-assets/risks', { asset_id: 'ita-glpi', title: 'X' })).s, 403)
expect('Auditor não exclui', (await call('aud', 'DELETE', '/api/it-assets/ita-glpi')).s, 403)

// ── Ativos ──────────────────────────────────────────────────────────────────
expect('sem nome = 400', (await call('admin', 'POST', '/api/it-assets', { name: '  ' })).s, 400)
expect('tipo inválido = 400', (await call('admin', 'POST', '/api/it-assets', { name: 'X', kind: 'nave' })).s, 400)
expect('criticidade 5 = 400', (await call('admin', 'POST', '/api/it-assets', { name: 'X', criticality: 5 })).s, 400)
expect('link perigoso = 400', (await call('admin', 'POST', '/api/it-assets', { name: 'X', link: 'javascript:alert(1)' })).s, 400)
expect('responsável que não existe = 400', (await call('admin', 'POST', '/api/it-assets', { name: 'X', owner_id: 'u-nao-existe' })).s, 400)
r = await call('admin', 'POST', '/api/it-assets', {
  name: 'Servidor de arquivos', kind: 'servidor', location: 'SEDE, rack', owner_id: 'u-ana', criticality: 3, personal_data: 'sim', backup: 'nao', link: 'nas.local/painel',
})
expect('cadastra ativo', r.s, 201)
const nas = r.j?.id
let a = (await call('admin', 'GET', '/api/it-assets')).j.assets.find(x => x.id === nas)
expect('guarda tudo (link com https, revisado hoje, nome do dono)', [a.kind, a.criticality, a.backup, a.link, a.reviewed_on, a.owner_name], ['servidor', 3, 'nao', 'https://nas.local/painel', today, 'Analista'])
r = await call('admin', 'PUT', `/api/it-assets/${nas}`, { backup: 'sim', criticality: 4 })
a = (await call('admin', 'GET', '/api/it-assets')).j.assets.find(x => x.id === nas)
expect('edita só o que mandou', [r.s, a.backup, a.criticality, a.location], [200, 'sim', 4, 'SEDE, rack'])
expect('revisão no futuro = 400', (await call('admin', 'PUT', `/api/it-assets/${nas}`, { reviewed_on: '2099-01-01' })).s, 400)
await sql("UPDATE it_assets SET reviewed_on = '2024-01-01' WHERE id = ?", [nas])
r = await call('admin', 'POST', `/api/it-assets/${nas}/reviewed`)
expect('"Revisado hoje"', [r.s, r.j?.reviewed_on], [200, today])
expect('ativos vêm do mais crítico para o menos', (await call('admin', 'GET', '/api/it-assets')).j.assets.map(x => x.criticality).every((v, i, l) => !i || l[i - 1] >= v), true)

// ── Riscos ──────────────────────────────────────────────────────────────────
expect('risco sem ativo = 400', (await call('admin', 'POST', '/api/it-assets/risks', { title: 'X' })).s, 400)
expect('ativo que não existe = 404', (await call('admin', 'POST', '/api/it-assets/risks', { asset_id: 'nada', title: 'X' })).s, 404)
expect('chance 4 = 400', (await call('admin', 'POST', '/api/it-assets/risks', { asset_id: nas, title: 'X', likelihood: 4 })).s, 400)
expect('aceitar sem dizer o porquê = 400', (await call('admin', 'POST', '/api/it-assets/risks', { asset_id: nas, title: 'X', status: 'aceito' })).s, 400)
r = await call('admin', 'POST', '/api/it-assets/risks', { asset_id: nas, title: 'Disco queimar', likelihood: 3, impact: 3, treatment: 'Trocar por RAID 1', owner_id: 'u-ana' })
expect('registra risco', r.s, 201)
const disk = r.j?.id
let risks = (await call('admin', 'GET', '/api/it-assets')).j.risks
expect('maior nota vem primeiro', risks[0]?.id, disk)
r = await call('admin', 'POST', `/api/it-assets/risks/${disk}/task`)
expect('vira item do checklist (prazo +1 mês, sem prazo no risco)', r.s, 201)
const taskId = r.j?.task_id
const task = (await call('admin', 'GET', '/api/security')).j.tasks.find(t => t.id === taskId)
expect('item no checklist com o nome do ativo e o responsável', [task?.title, task?.owner_id, task?.status], ['Servidor de arquivos: Disco queimar', 'u-ana', 'pendente'])
risks = (await call('admin', 'GET', '/api/it-assets')).j.risks
const dr = risks.find(x => x.id === disk)
expect('risco passa a "tratando" e mostra a situação do item', [dr.status, dr.task_id, dr.task_status], ['tratando', taskId, 'pendente'])
expect('virar item de novo = 409', (await call('admin', 'POST', `/api/it-assets/risks/${disk}/task`)).s, 409)
await call('admin', 'DELETE', `/api/security/tasks/${taskId}`)
expect('item apagado no checklist → pode virar de novo', (await call('admin', 'POST', `/api/it-assets/risks/${disk}/task`)).s, 201)
r = await call('admin', 'PUT', `/api/it-assets/risks/${disk}`, { status: 'aceito', treatment: 'Custo alto; aceito até 2027' })
expect('aceita com motivo', r.s, 200)
expect('situação inválida = 400', (await call('admin', 'PUT', `/api/it-assets/risks/${disk}`, { status: 'sumiu' })).s, 400)

// ── Exportar e excluir ──────────────────────────────────────────────────────
r = await call('ana', 'GET', '/api/it-assets/export?format=json')
expect('Excel: quem vê exporta (ativos + riscos)', [r.s, r.j?.assets?.some(x => x.id === nas), r.j?.risks?.some(x => x.id === disk)], [200, true, true])
expect('excluir risco', (await call('admin', 'DELETE', `/api/it-assets/risks/${disk}`)).s, 200)
await call('admin', 'POST', '/api/it-assets/risks', { asset_id: nas, title: 'Ransomware', likelihood: 2, impact: 3 })
expect('excluir ativo', (await call('admin', 'DELETE', `/api/it-assets/${nas}`)).s, 200)
expect('os riscos dele saem junto', (await sql('SELECT COUNT(*) AS n FROM it_asset_risks WHERE asset_id = ?', [nas]))[0]?.n, 0)
expect('excluir de novo = 404', (await call('admin', 'DELETE', `/api/it-assets/${nas}`)).s, 404)

// ── Limpa ───────────────────────────────────────────────────────────────────
await sql("DELETE FROM security_tasks WHERE title LIKE 'Servidor de arquivos:%'")
await sql("DELETE FROM it_asset_risks WHERE id NOT LIKE 'itr-%'")
await sql("DELETE FROM it_assets WHERE id NOT LIKE 'ita-%'")

process.exit(ok ? 0 : 1)
