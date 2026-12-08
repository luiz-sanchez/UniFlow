// E2E: Segurança → Alertas do Google (Central de alertas, lib/googleAlerts.js).
// Precisa do Google de mentira:
//   cd server && MOCK_GMAIL=1 node test-e2e/node-server.mjs
//   node test-e2e/google-alerts-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = id => new SignJWT({ id, name: id, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), ana: await tok('u-ana'), colab: await tok('u-col') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
const mock = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
const calls = async () => (await fetch(BASE + '/__mock/alerts').then(r => r.json())).calls
const sql = (q, args = []) => mock('/__mock/sql', { sql: q, args })
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }
const ago = min => new Date(Date.now() - min * 60000).toISOString()
const alert = (id, type, min, data = {}, severity) => ({ alertId: id, type, source: 'Google identity', createTime: ago(min), data, ...(severity ? { metadata: { severity } } : {}) })
const alertNotifs = async () => ((await call('admin', 'GET', '/api/notifications')).j?.notifications || []).filter(n => n.title.startsWith('Alerta do Google') || n.title.includes('alertas graves'))

await sql('DELETE FROM google_alerts'); await sql("DELETE FROM app_settings WHERE key = 'google_alerts_status'")

// 1) escopo ainda não autorizado
await mock('/__mock/alerts', { alerts: [], alertsDenied: true })
let r = await call('admin', 'POST', '/api/security/alerts/sync')
expect('sem o escopo = 502 com código "not_authorized"', [r.s, r.j?.status?.code], [502, 'not_authorized'])
r = await call('admin', 'GET', '/api/security')
expect('a tela recebe a situação com o erro', [r.j?.alertsStatus?.ok, r.j?.alertsStatus?.code], [false, 'not_authorized'])

// 2) conta sem permissão
await mock('/__mock/alerts', { alertsForbidden: true })
r = await call('admin', 'POST', '/api/security/alerts/sync')
expect('Google 403 = "forbidden" com o motivo', [r.j?.status?.code, /permission/.test(r.j?.status?.error || '')], ['forbidden', true])

// 3) funciona: 1ª leitura guarda o passado SEM avisar
await mock('/__mock/alerts', { alerts: [
  alert('a1', 'Suspicious login', 60 * 24 * 3, { email: 'prof.x@colegioser.com' }),
  alert('a2', 'User reported phishing', 60 * 24, { messages: [{ recipient: 'aluno@colegioser.com' }] }),
] })
r = await call('admin', 'POST', '/api/security/alerts/sync')
expect('lê os 2 alertas', [r.s, r.j?.status?.ok, r.j?.status?.fresh], [200, true, 2])
expect('1ª leitura não enche o sininho com o passado', (await alertNotifs()).length, 0)
r = await call('admin', 'GET', '/api/security')
expect('alertas na tela, mais novo primeiro, com o e-mail', r.j?.alerts?.map(a => [a.alert_id, a.email]), [['a2', 'aluno@colegioser.com'], ['a1', 'prof.x@colegioser.com']])

// 4) alerta novo e grave → sininho dos Super Admins; não grave → só na lista
await mock('/__mock/alerts', { alerts: [
  alert('a1', 'Suspicious login', 60 * 24 * 3, { email: 'prof.x@colegioser.com' }),
  alert('a3', 'Leaked password', 5, { email: 'secretaria@colegioser.com' }),
  alert('a4', 'User reported phishing', 4, {}),
  alert('a5', 'Configuration problem', 3, {}, 'HIGH'),
] })
await sql("UPDATE app_settings SET value = json_set(value, '$.last_ok_at', ?) WHERE key = 'google_alerts_status'", [ago(30)])
r = await call('admin', 'POST', '/api/security/alerts/sync')
expect('só os 3 novos contam', r.j?.status?.fresh, 3)
let n = await alertNotifs()
expect('avisa os graves (senha vazada + severidade alta)', n.map(x => x.title).sort(), ['Alerta do Google: Problema de configuração', 'Alerta do Google: Senha vazada'])
expect('o aviso leva para a aba de alertas', n[0]?.link, '/gestao/seguranca?aba=alertas')
r = await call('admin', 'POST', '/api/security/alerts/sync')
expect('ler de novo não repete', [r.j?.status?.fresh, (await alertNotifs()).length], [0, 2])

// 5) marcar como visto
expect('Analista (só ver) não marca', (await call('ana', 'PUT', '/api/security/alerts/a3/seen')).s, 403)
expect('marca como visto', (await call('admin', 'PUT', '/api/security/alerts/a3/seen')).s, 200)
r = await call('admin', 'GET', '/api/security')
expect('visto por quem', r.j?.alerts?.find(a => a.alert_id === 'a3')?.seen_by_name, 'Teste Live')
await call('admin', 'PUT', '/api/security/alerts/a3/seen', { seen: false })
r = await call('admin', 'GET', '/api/security')
expect('desmarcar', r.j?.alerts?.find(a => a.alert_id === 'a3')?.seen_at, null)
expect('alerta que não existe = 404', (await call('admin', 'PUT', '/api/security/alerts/nada/seen')).s, 404)

// 6) permissões
expect('Colaborador não lê', (await call('colab', 'POST', '/api/security/alerts/sync')).s, 403)
expect('Analista (só ver) não força leitura', (await call('ana', 'POST', '/api/security/alerts/sync')).s, 403)

// 7) cron de 1 min: lê nos minutos 1/16/31/46, não nos outros (e-mails lidos agora há
// pouco, senão o minuto vira de leitura do Gmail e os alertas esperam a próxima vez)
await sql("INSERT INTO app_settings (key, value) VALUES ('gmail_inbox_status', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify({ at: new Date().toISOString(), ok: true })])
let before = await calls()
await mock('/__mock/cron', { cron: '* * * * *', minute: 2 })
expect('minuto 2: não lê', (await calls()) - before, 0)
await mock('/__mock/cron', { cron: '* * * * *', minute: 16 })
expect('minuto 16: lê', (await calls()) - before, 1)

// 8) abrir a tela com a leitura velha (+15 min) lê de novo em segundo plano
await sql("UPDATE app_settings SET value = json_set(value, '$.at', ?) WHERE key = 'google_alerts_status'", [ago(20)])
before = await calls()
await call('ana', 'GET', '/api/security')
await new Promise(res => setTimeout(res, 500))
expect('leitura velha: abrir a tela lê de novo', (await calls()) - before, 1)
before = await calls()
await call('ana', 'GET', '/api/security')
await new Promise(res => setTimeout(res, 300))
expect('leitura recente: não lê de novo', (await calls()) - before, 0)

await sql("DELETE FROM notifications WHERE link LIKE '/gestao/seguranca%'")
process.exit(ok ? 0 : 1)
