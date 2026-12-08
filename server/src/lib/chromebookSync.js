// Inventário → Chromebooks: copia a lista de aparelhos do Google Admin para o D1
// (tabela `chromebooks`). SÓ LEITURA no Google.
//
// Autenticação: a mesma conta de serviço com delegação do Chat/Drive/Gmail (sub =
// GOOGLE_IMPERSONATE_EMAIL, que precisa ser admin com acesso a dispositivos Chrome),
// com o escopo abaixo autorizado em Admin → Segurança → Controles de API →
// Delegação em todo o domínio (mesmo Client ID).
//
// Plano Free: cada página do Google (até 300 aparelhos) = 1 subrequest e a gravação
// de cada página = 1 db.batch. Teto de 15 páginas (4.500 aparelhos) por rodada.
import { SignJWT, importPKCS8 } from 'jose'

export const CHROMEOS_SCOPE = 'https://www.googleapis.com/auth/admin.directory.device.chromeos.readonly'
const STATUS_KEY = 'chromebooks_sync_status'
const MAX_PAGES = 15
const FIELDS = 'nextPageToken,chromeosdevices(deviceId,serialNumber,model,status,autoUpdateThrough,autoUpdateExpiration,supportEndDate,orgUnitPath,' +
  'annotatedAssetId,annotatedLocation,annotatedUser,notes,recentUsers,lastSync,osVersion,macAddress)'

export const chromebooksConfigured = env => !!(env.GOOGLE_SA_EMAIL && env.GOOGLE_SA_PRIVATE_KEY && env.GOOGLE_IMPERSONATE_EMAIL)

const normalizeKey = k => (k.includes('\\n') ? k.replace(/\\n/g, '\n') : k)

async function getToken(env) {
  const key = await importPKCS8(normalizeKey(env.GOOGLE_SA_PRIVATE_KEY), 'RS256')
  const now = Math.floor(Date.now() / 1000)
  const assertion = await new SignJWT({ scope: CHROMEOS_SCOPE })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(env.GOOGLE_SA_EMAIL)
    .setSubject(env.GOOGLE_IMPERSONATE_EMAIL)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key)
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    if (/unauthorized_client|access_denied/.test(body)) throw new SyncError('not_authorized', 'O escopo de dispositivos Chrome ainda não foi autorizado no Google Admin.')
    throw new SyncError('token', `O Google recusou o acesso (${res.status}).`)
  }
  return (await res.json()).access_token
}

class SyncError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

const s = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

// Fim do suporte (AUE): o Google põe em autoUpdateThrough ("AAAA-MM-DD"); o antigo
// autoUpdateExpiration vem em milissegundos; supportEndDate quase sempre vem vazio.
function aueOf(d) {
  const through = s(d.autoUpdateThrough, 40)
  if (through) return through.slice(0, 10)
  const ms = Number(d.autoUpdateExpiration)
  if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString().slice(0, 10)
  return s(d.supportEndDate, 40)?.slice(0, 10) || null
}

// Tem quem digitou "Patrimônio 05288" no campo do Google: fica só o número (é o que casa com Empréstimos).
const assetOf = v => s(String(s(v, 80) || '').replace(/^patrim[oô]nio\s*(n[ºo°.]*\s*)?[:#-]?\s*/i, ''), 60)

export function mapDevice(d) {
  const recent = (Array.isArray(d.recentUsers) ? d.recentUsers : []).map(u => s(u.email, 120)).filter(Boolean)
  return {
    device_id: s(d.deviceId, 80),
    serial: s(d.serialNumber, 60),
    model: s(d.model, 120),
    status: s(d.status, 30),
    aue: aueOf(d),
    org_unit: s(d.orgUnitPath, 200),
    asset_id: assetOf(d.annotatedAssetId),
    location: s(d.annotatedLocation, 120),
    annotated_user: s(d.annotatedUser, 120),
    notes: s(d.notes, 500),
    last_user: recent[0] || null,
    recent_users: recent.length ? JSON.stringify([...new Set(recent)].slice(0, 5)) : null,
    last_sync: s(d.lastSync, 40),
    os_version: s(d.osVersion, 40),
    mac: s(d.macAddress, 40),
  }
}

export async function readSyncStatus(db) {
  const row = await db.prepare('SELECT value FROM app_settings WHERE key = ?').get(STATUS_KEY)
  try { return row?.value ? JSON.parse(row.value) : null } catch { return null }
}

async function saveStatus(db, status) {
  await db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(STATUS_KEY, JSON.stringify(status))
}

// Marca "começou agora" (trava de 3 min contra duas rodadas ao mesmo tempo).
// Devolve false se outra rodada começou há pouco.
export async function claimSync(db) {
  const now = new Date()
  const prev = await readSyncStatus(db)
  if (prev?.running_since && now - new Date(prev.running_since) < 3 * 60 * 1000) return false
  await saveStatus(db, { ...(prev || {}), running_since: now.toISOString() })
  return true
}

// Rodada completa. Sempre grava a situação (ok ou erro) em app_settings.
export async function syncChromebooks(env, db) {
  const started = new Date().toISOString()
  const prev = await readSyncStatus(db)
  if (!chromebooksConfigured(env)) {
    const st = { ...(prev || {}), running_since: null, at: started, ok: false, code: 'no_account', error: 'A conta de serviço do Google não está configurada no servidor.' }
    await saveStatus(db, st)
    return st
  }
  const run = `run-${Date.now()}`
  let count = 0
  try {
    const token = await getToken(env)
    let pageToken = ''
    let pages = 0
    do {
      const url = new URL('https://admin.googleapis.com/admin/directory/v1/customer/my_customer/devices/chromeos')
      url.searchParams.set('maxResults', '300')
      url.searchParams.set('projection', 'FULL')
      url.searchParams.set('fields', FIELDS)
      if (pageToken) url.searchParams.set('pageToken', pageToken)
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        // Motivo dado pelo Google (sem ele o erro vira adivinhação): API desligada no projeto ≠ conta sem permissão.
        let reason = ''
        try { reason = JSON.parse(body)?.error?.message || '' } catch { reason = body }
        reason = String(reason).replace(/\s+/g, ' ').slice(0, 200)
        if (res.status === 403 && /SERVICE_DISABLED|accessNotConfigured|has not been used|is disabled/i.test(body)) {
          throw new SyncError('api_disabled', `A "Admin SDK API" está desligada no projeto do Google Cloud. Ative em console.cloud.google.com → APIs e serviços → Biblioteca → Admin SDK API. (Google: ${reason})`)
        }
        if (res.status === 403 || res.status === 401) throw new SyncError('forbidden', `O Google não deixou ler os Chromebooks: a conta do helpdesk precisa ser administradora com acesso a dispositivos Chrome. (Google: ${reason})`)
        throw new SyncError('api', `O Google respondeu ${res.status} ao listar os Chromebooks. ${body.slice(0, 120)}`)
      }
      const data = await res.json()
      const devices = (data.chromeosdevices || []).map(mapDevice).filter(d => d.device_id)
      if (devices.length) {
        await db.batch(devices.map(d => ({ sql: `
          INSERT INTO chromebooks (device_id, serial, model, status, aue, org_unit, asset_id, location, annotated_user, notes,
            last_user, recent_users, last_sync, os_version, mac, sync_run, synced_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(device_id) DO UPDATE SET serial = excluded.serial, model = excluded.model, status = excluded.status,
            aue = excluded.aue, org_unit = excluded.org_unit, asset_id = excluded.asset_id, location = excluded.location,
            annotated_user = excluded.annotated_user, notes = excluded.notes, last_user = excluded.last_user,
            recent_users = excluded.recent_users, last_sync = excluded.last_sync, os_version = excluded.os_version,
            mac = excluded.mac, sync_run = excluded.sync_run, synced_at = excluded.synced_at
        `, args: [d.device_id, d.serial, d.model, d.status, d.aue, d.org_unit, d.asset_id, d.location, d.annotated_user, d.notes,
          d.last_user, d.recent_users, d.last_sync, d.os_version, d.mac, run] })))
      }
      count += devices.length
      pageToken = data.nextPageToken || ''
      pages++
    } while (pageToken && pages < MAX_PAGES)

    const complete = !pageToken
    // Só apaga os que sumiram do Google quando a lista veio INTEIRA.
    if (complete) await db.prepare('DELETE FROM chromebooks WHERE sync_run IS NULL OR sync_run != ?').run(run)
    const at = new Date().toISOString()
    const st = { running_since: null, at, last_ok_at: at, ok: true, count, complete, error: complete ? null : `Lista muito grande: lidos ${count} aparelhos (limite por rodada).` }
    await saveStatus(db, st)
    return st
  } catch (e) {
    console.error('[chromebooks] sync falhou', e.message)
    const st = { ...(prev || {}), running_since: null, at: new Date().toISOString(), ok: false, code: e.code || 'error', error: e.message }
    await saveStatus(db, st)
    return st
  }
}
