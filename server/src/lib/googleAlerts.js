// Gestão → Segurança → Alertas do Google: cópia da Central de alertas do Google
// Workspace (Alert Center API) no D1 (tabela `google_alerts`). SÓ LEITURA no Google.
//
// Autenticação: a mesma conta de serviço com delegação dos Chromebooks/Chat (sub =
// GOOGLE_IMPERSONATE_EMAIL, que precisa ser administradora com acesso à Central de
// alertas), com o escopo abaixo autorizado em Admin → Segurança → Controles de API →
// Delegação em todo o domínio (mesmo Client ID). A "Google Workspace Alert Center API"
// precisa estar ativa no projeto do Google Cloud.
//
// Plano Free: 1 token + 1 página (100 alertas) + 2 consultas ao D1 + avisos. Roda no
// cron de 1 min nos minutos 1/16/31/46 (pulando as filas do GLPI nesse minuto) e ao
// abrir a tela se a última leitura tiver mais de 15 min.
import { SignJWT, importPKCS8 } from 'jose'
import { v4 as uuid } from 'uuid'
import { sendChatToEmail } from './googleChat.js'

export const ALERTS_SCOPE = 'https://www.googleapis.com/auth/apps.alerts'
const STATUS_KEY = 'google_alerts_status'
const FIRST_DAYS = 30           // 1ª leitura: últimos 30 dias
const MAX_NOTIFY = 6            // avisos no sininho por rodada (o resto vira 1 resumo)
const MAX_CHAT = 2              // mensagens no Chat por rodada

export const alertsConfigured = env => !!(env.GOOGLE_SA_EMAIL && env.GOOGLE_SA_PRIVATE_KEY && env.GOOGLE_IMPERSONATE_EMAIL)

// Nomes em português dos tipos mais comuns (o resto aparece como o Google manda).
export const ALERT_TYPES = {
  'Suspicious login': 'Login suspeito',
  'Suspicious programmatic login': 'Login suspeito por programa',
  'Suspicious login (less secure app)': 'Login suspeito (app menos seguro)',
  'Leaked password': 'Senha vazada',
  'Government attack warning': 'Ataque apoiado por governo',
  'User granted Admin privilege': 'Alguém virou administrador',
  'Suspended user made active': 'Conta suspensa foi reativada',
  'User suspended (spam)': 'Conta suspensa por spam',
  'User suspended': 'Conta suspensa',
  'User reported phishing': 'Phishing reportado no Gmail',
  'User reported spam spike': 'Muitos spams reportados',
  'Phishing reclassification': 'E-mails reclassificados como phishing',
  'Malware reclassification': 'E-mails reclassificados como vírus',
  'Gmail potential employee spoofing': 'E-mail fingindo ser de alguém da escola',
  'Suspicious message reported': 'Mensagem suspeita reportada',
  'Device compromised': 'Aparelho comprometido',
  'Suspicious activity': 'Atividade suspeita em aparelho',
  'Domain wide takeout': 'Exportação de dados do domínio',
  'Account suspension warning': 'Aviso de suspensão da conta',
  'Configuration problem': 'Problema de configuração',
  'Customer takeout initiated': 'Exportação de dados iniciada',
  'Admin settings changed': 'Configuração de administrador alterada',
}
// Graves = sininho dos Super Admins (+ Chat, se ligado).
const GRAVE = new Set(['Suspicious login', 'Suspicious programmatic login', 'Suspicious login (less secure app)', 'Leaked password',
  'Government attack warning', 'User granted Admin privilege', 'Suspended user made active', 'Device compromised',
  'Domain wide takeout', 'Customer takeout initiated', 'Gmail potential employee spoofing'])
export const alertLabel = type => ALERT_TYPES[type] || type || 'Alerta'
export const isGrave = a => GRAVE.has(a.type) || a.severity === 'HIGH'

const normalizeKey = k => (k.includes('\\n') ? k.replace(/\\n/g, '\n') : k)
class SyncError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

async function getToken(env) {
  const key = await importPKCS8(normalizeKey(env.GOOGLE_SA_PRIVATE_KEY), 'RS256')
  const now = Math.floor(Date.now() / 1000)
  const assertion = await new SignJWT({ scope: ALERTS_SCOPE })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(env.GOOGLE_SA_EMAIL)
    .setSubject(env.GOOGLE_IMPERSONATE_EMAIL)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now).setExpirationTime(now + 3600)
    .sign(key)
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    if (/unauthorized_client|access_denied/.test(body)) throw new SyncError('not_authorized', 'O escopo da Central de alertas ainda não foi autorizado no Google Admin.')
    throw new SyncError('token', `O Google recusou o acesso (${res.status}).`)
  }
  return (await res.json()).access_token
}

const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

// E-mail de quem o alerta fala (cada tipo põe num lugar).
function emailOf(d = {}) {
  return str(d.email, 160) || str(d.user?.emailAddress, 160) || str(d.user?.email, 160) || str(d.actor?.email, 160)
    || str(d.messages?.[0]?.recipient, 160) || str(d.loginDetails?.email, 160) || str(d.affectedUserEmails?.[0], 160) || null
}

export function mapAlert(a) {
  let details = null
  try { details = a.data ? JSON.stringify(a.data).slice(0, 4000) : null } catch { /* ignora */ }
  return {
    alert_id: str(a.alertId, 120),
    type: str(a.type, 120),
    source: str(a.source, 120),
    severity: str(a.metadata?.severity, 20),
    email: emailOf(a.data),
    create_time: str(a.createTime, 40),
    details,
  }
}

export async function readAlertsStatus(db) {
  const row = await db.prepare('SELECT value FROM app_settings WHERE key = ?').get(STATUS_KEY)
  try { return row?.value ? JSON.parse(row.value) : null } catch { return null }
}
async function saveStatus(db, status) {
  await db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(STATUS_KEY, JSON.stringify(status))
}

// Trava de 3 min contra duas leituras ao mesmo tempo. false = outra começou há pouco.
export async function claimAlertsSync(db) {
  const prev = await readAlertsStatus(db)
  if (prev?.running_since && Date.now() - new Date(prev.running_since) < 3 * 60 * 1000) return false
  await saveStatus(db, { ...(prev || {}), running_since: new Date().toISOString() })
  return true
}
// Leitura velha (> 15 min) — a tela pede uma nova ao abrir.
export const alertsStale = st => !st?.at || Date.now() - new Date(st.at) > 15 * 60 * 1000

async function superAdmins(db) {
  return db.prepare("SELECT id, email FROM users WHERE system_role = 'super_admin' AND blocked_at IS NULL").all()
}

// Uma rodada. Sempre grava a situação (ok ou erro). Nunca lança.
export async function syncGoogleAlerts(env, db) {
  const prev = await readAlertsStatus(db)
  const started = new Date().toISOString()
  if (!alertsConfigured(env)) {
    const st = { ...(prev || {}), running_since: null, at: started, ok: false, code: 'no_account', error: 'A conta de serviço do Google não está configurada no servidor.' }
    await saveStatus(db, st)
    return st
  }
  try {
    const token = await getToken(env)
    // Desde a última leitura boa (com 1 h de folga: o Google às vezes publica atrasado).
    const since = prev?.last_ok_at
      ? new Date(new Date(prev.last_ok_at).getTime() - 3600 * 1000)
      : new Date(Date.now() - FIRST_DAYS * 86400 * 1000)
    const url = new URL('https://alertcenter.googleapis.com/v1beta1/alerts')
    url.searchParams.set('pageSize', '100')
    url.searchParams.set('orderBy', 'createTime desc')
    url.searchParams.set('filter', `createTime >= "${since.toISOString()}"`)
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      let reason = ''
      try { reason = JSON.parse(body)?.error?.message || '' } catch { reason = body }
      reason = String(reason).replace(/\s+/g, ' ').slice(0, 200)
      if (res.status === 403 && /SERVICE_DISABLED|accessNotConfigured|has not been used|is disabled/i.test(body)) {
        throw new SyncError('api_disabled', `A "Google Workspace Alert Center API" está desligada no projeto do Google Cloud. Ative em console.cloud.google.com → APIs e serviços → Biblioteca. (Google: ${reason})`)
      }
      if (res.status === 403 || res.status === 401) throw new SyncError('forbidden', `O Google não deixou ler a Central de alertas: a conta do helpdesk precisa ser administradora com acesso à Central de alertas. (Google: ${reason})`)
      throw new SyncError('api', `O Google respondeu ${res.status} ao listar os alertas. ${reason}`)
    }
    const data = await res.json()
    const alerts = (data.alerts || []).map(mapAlert).filter(a => a.alert_id)

    let fresh = []
    if (alerts.length) {
      const ids = alerts.map(a => a.alert_id)
      const known = new Set((await db.prepare(`SELECT alert_id FROM google_alerts WHERE alert_id IN (${ids.map(() => '?').join(',')})`).all(...ids)).map(r => r.alert_id))
      fresh = alerts.filter(a => !known.has(a.alert_id))
      if (fresh.length) {
        await db.batch(fresh.map(a => ({
          sql: `INSERT OR IGNORE INTO google_alerts (alert_id, type, source, severity, email, create_time, details) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [a.alert_id, a.type, a.source, a.severity, a.email, a.create_time, a.details],
        })))
      }
    }

    // Avisa só o que é novo E grave. Na 1ª leitura (sem last_ok_at) não avisa o passado.
    const grave = prev?.last_ok_at ? fresh.filter(isGrave) : []
    if (grave.length) await notifyGrave(env, db, grave)

    const at = new Date().toISOString()
    const st = { running_since: null, at, last_ok_at: at, ok: true, code: null, error: null, read: alerts.length, fresh: fresh.length, more: !!data.nextPageToken }
    await saveStatus(db, st)
    return st
  } catch (e) {
    console.error('[google-alerts] leitura falhou', e.message)
    const st = { ...(prev || {}), running_since: null, at: new Date().toISOString(), ok: false, code: e.code || 'error', error: e.message }
    await saveStatus(db, st)
    return st
  }
}

async function notifyGrave(env, db, grave) {
  const admins = await superAdmins(db)
  if (!admins.length) return
  // e-mail entre crases: senão o Chat transforma em menção
  const line = a => `${alertLabel(a.type)}${a.email ? ` — \`${a.email}\`` : ''}`
  const shown = grave.slice(0, MAX_NOTIFY)
  const rows = []
  for (const a of shown) {
    for (const ad of admins) rows.push([ad.id, `Alerta do Google: ${alertLabel(a.type)}`, a.email ? `Conta: ${a.email}. Veja em Segurança → Alertas do Google.` : 'Veja em Segurança → Alertas do Google.'])
  }
  if (grave.length > shown.length) {
    for (const ad of admins) rows.push([ad.id, `Mais ${grave.length - shown.length} alertas graves do Google`, 'Veja a lista em Segurança → Alertas do Google.'])
  }
  await db.batch(rows.map(([uid, title, content]) => ({
    sql: 'INSERT INTO notifications (id, user_id, type, title, content, link) VALUES (?, ?, ?, ?, ?, ?)',
    args: [uuid(), uid, 'security', title, content, '/gestao/seguranca?aba=alertas'],
  })))
  // Google Chat (se ligado em Admin → Notificações): 1 mensagem por Super Admin, no máx. MAX_CHAT.
  const text = `**Alerta de segurança do Google** (${grave.length})\n${grave.slice(0, 5).map(a => `- ${line(a)}`).join('\n')}\nVeja no UniFlow: Gestão → Segurança → Alertas do Google.`
  for (const ad of admins.slice(0, MAX_CHAT)) await sendChatToEmail(env, db, ad.email, text)
}
