import { useState, useEffect, useMemo, useCallback } from 'react'
import api from '../services/api'
import { useAuthStore } from '../store/authStore'
import { canEdit as canEditModule } from '../utils/permissions'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useUrlState } from '../hooks/useUrlState'
import { todayLocalISO } from '../utils/formatDuration'
import { pressable } from '../utils/pressable'
import Modal from '../components/common/Modal'
import LineIcon from '../components/common/LineIcon'
import s from './ChromebooksPage.module.css'

// Inventário → Chromebooks: cópia SÓ DE LEITURA da lista do Google Admin. O que
// importa para a TI: quais param de receber atualização (fim do suporte), onde está
// cada um, quem usou por último e se está emprestado no UniFlow.
const STATUS = {
  ACTIVE: 'Ativo', DEPROVISIONED: 'Desprovisionado', DISABLED: 'Desativado', INACTIVE: 'Inativo',
  PRE_PROVISIONED: 'Pré-provisionado', RETURN_ARRIVED: 'Devolvido', RETURN_REQUESTED: 'Devolução pedida', SHIPPED: 'Enviado',
}
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const norm = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const monthYear = iso => iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}` : '—'
const dateTime = iso => {
  if (!iso) return '—'
  const d = new Date(iso)
  return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
function ago(iso) {
  if (!iso) return null
  const min = Math.round((Date.now() - new Date(iso)) / 60000)
  if (min < 1) return 'há pouco'
  if (min < 60) return `há ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `há ${h} h`
  const d = Math.round(h / 24)
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`
}
const plus12 = today => `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`

// 'vencido' | 'perto' (até 12 meses) | 'ok' | 'sem'
function aueState(aue, today) {
  if (!aue) return 'sem'
  if (aue < today) return 'vencido'
  if (aue <= plus12(today)) return 'perto'
  return 'ok'
}

const SUPPORT_FILTERS = { '': 'Todos', vencido: 'Sem suporte', perto: 'Perdem em até 12 meses', ok: 'Com suporte', sem: 'Sem data' }

function SyncNotice({ status, editable }) {
  if (!status || status.ok !== false) return null
  const scope = status.code === 'not_authorized' || status.code === 'token'
  return (
    <div className={s.notice} role="alert">
      <LineIcon name="alert" />
      <div>
        <strong>{scope ? 'O Google ainda não liberou a leitura dos Chromebooks.' : 'Não foi possível atualizar a lista.'}</strong>
        <p>{status.error}</p>
        {scope && editable && (
          <ol>
            <li>No admin.google.com, abra <b>Segurança → Controles de API → Delegação em todo o domínio</b>.</li>
            <li>Edite o Client ID já usado pelo Chat e pelo Drive e acrescente o escopo <code>https://www.googleapis.com/auth/admin.directory.device.chromeos.readonly</code> (sem apagar os outros).</li>
            <li>Volte aqui e clique em "Atualizar agora".</li>
          </ol>
        )}
        {status.last_ok_at && <p className={s.muted}>A lista abaixo é da última cópia que deu certo ({dateTime(status.last_ok_at)}).</p>}
      </div>
    </div>
  )
}

function DeviceModal({ d, today, onClose }) {
  const st = aueState(d.aue, today)
  const rows = [
    ['Nº de série', d.serial], ['Patrimônio (ID do recurso)', d.asset_id], ['Modelo', d.model],
    ['Situação no Google', STATUS[d.status] || d.status], ['Fim do suporte', d.aue ? `${d.aue.split('-').reverse().join('/')}` : 'Sem data'],
    ['Unidade organizacional', d.org_unit], ['Local (Admin)', d.location], ['Usuário anotado', d.annotated_user],
    ['Último contato com o Google', dateTime(d.last_sync)], ['Versão do ChromeOS', d.os_version], ['MAC', d.mac],
  ]
  return (
    <Modal title={d.serial || 'Chromebook'} onClose={onClose} width={560}>
      <div className={s.detail}>
        {st === 'vencido' && <p className={`${s.pill} ${s.pill_vencido}`}>Não recebe mais atualizações do Google</p>}
        {st === 'perto' && <p className={`${s.pill} ${s.pill_perto}`}>Perde o suporte em {monthYear(d.aue)}</p>}
        <dl className={s.dl}>
          {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}
        </dl>
        <h3 className={s.h3}>Últimos usuários</h3>
        {d.recent_users?.length ? <ul className={s.users}>{d.recent_users.map(u => <li key={u}>{u}</li>)}</ul> : <p className={s.muted}>Nenhum registrado.</p>}
        {d.loan && (
          <>
            <h3 className={s.h3}>Empréstimo no UniFlow</h3>
            <p>{d.loan.status === 'uso_permanente' ? 'Uso permanente' : 'Emprestado'} para <b>{d.loan.requester_name}</b>
              {d.loan.building ? ` (${d.loan.building.toUpperCase()}${d.loan.location ? `, ${d.loan.location}` : ''})` : d.loan.location ? ` (${d.loan.location})` : ''}
              {d.loan.loan_date ? ` desde ${d.loan.loan_date.split('-').reverse().join('/')}` : ''}.</p>
          </>
        )}
        {d.notes && <><h3 className={s.h3}>Observações do Admin</h3><p className={s.notes}>{d.notes}</p></>}
      </div>
    </Modal>
  )
}

export default function ChromebooksPage() {
  const { user } = useAuthStore()
  const editable = canEditModule(user, 'inventory')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [q, setQ] = useState('')
  const [support, setSupport] = useUrlState('suporte', '')
  const [ou, setOu] = useUrlState('unidade', '')
  const [stFilter, setStFilter] = useUrlState('situacao', '')
  const [open, setOpen] = useState(null)
  const today = todayLocalISO()

  const load = useCallback(async () => {
    try { setData((await api.get('/chromebooks')).data); setError('') }
    catch (e) { setError(e.response?.data?.error || 'Não foi possível carregar os Chromebooks.') }
  }, [])
  useEffect(() => { load() }, [load])
  useLiveRefresh(['chromebooks'], load)

  const devices = data?.devices || []
  const ous = useMemo(() => [...new Set(devices.map(d => d.org_unit).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [devices])
  const statuses = useMemo(() => [...new Set(devices.map(d => d.status).filter(Boolean))], [devices])
  const counts = useMemo(() => {
    const c = { total: devices.length, ativos: 0, vencido: 0, perto: 0 }
    for (const d of devices) {
      if (d.status === 'ACTIVE') c.ativos++
      const st = aueState(d.aue, today)
      if (st === 'vencido') c.vencido++
      if (st === 'perto') c.perto++
    }
    return c
  }, [devices, today])
  const shown = useMemo(() => devices.filter(d =>
    (!support || aueState(d.aue, today) === support) &&
    (!ou || d.org_unit === ou) &&
    (!stFilter || d.status === stFilter) &&
    (!q || norm(`${d.serial} ${d.asset_id} ${d.model} ${d.last_user} ${d.annotated_user} ${d.location} ${d.loan?.requester_name || ''}`).includes(norm(q)))
  ), [devices, support, ou, stFilter, q, today])

  const syncNow = async () => {
    setSyncing(true)
    try { await api.post('/chromebooks/sync') } catch { /* a situação (erro) volta no load */ }
    await load()
    setSyncing(false)
  }
  const exportXlsx = async () => {
    const { downloadXlsx } = await import('../utils/xlsxExport')
    await downloadXlsx({
      fileName: 'Chromebooks', title: 'Chromebooks (Google Admin)', subtitle: `${shown.length} aparelhos`, author: user?.name,
      sheets: [{ name: 'Chromebooks', columns: [
        { header: 'Nº de série', key: 'serial', width: 18 }, { header: 'Patrimônio', key: 'asset_id', width: 14 },
        { header: 'Modelo', key: 'model', width: 30 }, { header: 'Situação', key: 'status', width: 16 },
        { header: 'Fim do suporte', key: 'aue', width: 14 }, { header: 'Unidade (OU)', key: 'org_unit', width: 28 },
        { header: 'Local', key: 'location', width: 20 }, { header: 'Último usuário', key: 'last_user', width: 32 },
        { header: 'Empréstimo', key: 'loan', width: 30 }, { header: 'Último contato', key: 'last_sync', width: 18 },
      ], rows: shown.map(d => ({
        serial: d.serial || '', asset_id: d.asset_id || '', model: d.model || '', status: STATUS[d.status] || d.status || '',
        aue: d.aue ? d.aue.split('-').reverse().join('/') : '', org_unit: d.org_unit || '', location: d.location || '',
        last_user: d.last_user || '', loan: d.loan ? d.loan.requester_name : '', last_sync: dateTime(d.last_sync),
      })) }],
    })
  }

  const status = data?.status
  const running = syncing || data?.refreshing || status?.running
  const filtered = support || ou || stFilter || q
  const kpi = (key, label, value, warn) => (
    <button type="button" className={`${s.stat} ${warn && value ? s[warn] : ''} ${support === key ? s.statOn : ''}`}
      aria-pressed={support === key} onClick={() => setSupport(support === key ? '' : key)}>
      <strong>{value}</strong><span>{label}</span>
    </button>
  )

  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>Chromebooks</h1>
          <p className={s.sub} role="status">
            {running ? 'Atualizando com o Google Admin…'
              : status?.last_ok_at || (status?.ok && status?.at) ? `Cópia do Google Admin, atualizada ${ago(status.last_ok_at || status.at)}.`
              : 'Cópia do Google Admin (só leitura).'}
          </p>
        </div>
        <div className={s.actions}>
          <button type="button" className="btn btn-ghost" onClick={exportXlsx} disabled={!shown.length}><LineIcon name="sheet" /> Excel</button>
          {editable && <button type="button" className="btn btn-primary" onClick={syncNow} disabled={running}><LineIcon name="refresh" /> {running ? 'Atualizando…' : 'Atualizar agora'}</button>}
        </div>
      </header>

      <SyncNotice status={status} editable={editable} />
      {error && <p role="alert" className={s.error}>{error}</p>}
      {!data && !error && <p className={s.muted}>Carregando…</p>}

      {data && devices.length === 0 && status?.ok !== false && (
        <div className={s.emptyBox}>
          <LineIcon name="laptop" size={26} />
          <p>{running ? 'Buscando os aparelhos no Google Admin…' : editable ? 'Nenhum Chromebook copiado ainda. Clique em "Atualizar agora".' : 'Nenhum Chromebook copiado ainda.'}</p>
        </div>
      )}

      {devices.length > 0 && (
        <>
          <div className={s.stats}>
            <button type="button" className={s.stat} onClick={() => setSupport('')}>
              <strong>{counts.total}</strong><span>Chromebooks ({counts.ativos} ativos)</span>
            </button>
            {kpi('vencido', 'Sem suporte (já venceu)', counts.vencido, 'statWarn')}
            {kpi('perto', 'Perdem o suporte em até 12 meses', counts.perto, 'statSoon')}
            {kpi('ok', 'Com suporte', devices.filter(d => aueState(d.aue, today) === 'ok').length)}
          </div>

          <div className={s.toolbar}>
            <label className={s.search}>
              <LineIcon name="search" />
              <span className="sr-only">Buscar</span>
              <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por série, patrimônio, modelo ou usuário" />
            </label>
            <label className={s.filter}>
              <span>Suporte</span>
              <select value={support} onChange={e => setSupport(e.target.value)}>
                {Object.entries(SUPPORT_FILTERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {ous.length > 1 && (
              <label className={s.filter}>
                <span>Unidade</span>
                <select value={ou} onChange={e => setOu(e.target.value)}>
                  <option value="">Todas</option>
                  {ous.map(x => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
            )}
            {statuses.length > 1 && (
              <label className={s.filter}>
                <span>Situação</span>
                <select value={stFilter} onChange={e => setStFilter(e.target.value)}>
                  <option value="">Todas</option>
                  {statuses.map(x => <option key={x} value={x}>{STATUS[x] || x}</option>)}
                </select>
              </label>
            )}
            {filtered && <span className={s.count} role="status">{shown.length} de {devices.length}</span>}
          </div>

          {shown.length === 0 ? <p className={s.muted}>Nada encontrado com esse filtro.</p> : (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th scope="col">Série / patrimônio</th>
                    <th scope="col">Modelo</th>
                    <th scope="col">Fim do suporte</th>
                    <th scope="col">Unidade / local</th>
                    <th scope="col">Último usuário</th>
                    <th scope="col">Empréstimo</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(d => {
                    const st = aueState(d.aue, today)
                    return (
                      <tr key={d.device_id} className={s.row} {...pressable(() => setOpen(d))} aria-label={`Ver detalhes do Chromebook ${d.serial || ''}`}>
                        <td className={s.main}>
                          <span className={s.serial}>{d.serial || '—'}</span>
                          <span className={s.tag}>{d.asset_id ? `Patrimônio ${d.asset_id}` : 'Sem patrimônio'}</span>
                        </td>
                        <td data-label="Modelo">
                          {d.model || '—'}
                          {d.status && d.status !== 'ACTIVE' && <span className={s.state}>{STATUS[d.status] || d.status}</span>}
                        </td>
                        <td data-label="Fim do suporte">
                          <span className={`${s.aue} ${s[`aue_${st}`]}`}>
                            {st !== 'ok' && st !== 'sem' && <span className={s.dot} aria-hidden="true" />}
                            {st === 'sem' ? 'Sem data' : monthYear(d.aue)}
                            {st === 'vencido' && <span className="sr-only"> (já venceu)</span>}
                          </span>
                        </td>
                        <td data-label="Unidade" className={s.ou}>
                          {d.org_unit || '—'}
                          {d.location && <span className={s.tag}>{d.location}</span>}
                        </td>
                        <td data-label="Último usuário" className={s.user}>{d.last_user || <span className={s.muted}>—</span>}</td>
                        <td data-label="Empréstimo">
                          {d.loan ? <span className={s.loan}>{d.loan.requester_name}</span> : <span className={s.muted}>—</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {open && <DeviceModal d={open} today={today} onClose={() => setOpen(null)} />}
    </div>
  )
}
