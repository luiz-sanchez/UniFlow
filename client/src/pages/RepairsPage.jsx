import { useState, useEffect, useMemo, useCallback, useId } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import api from '../services/api'
import { useAuthStore } from '../store/authStore'
import { canEdit as canEditModule } from '../utils/permissions'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useUrlState } from '../hooks/useUrlState'
import { todayLocalISO } from '../utils/formatDuration'
import { confirmDialog, alertDialog } from '../store/dialogStore'
import Modal from '../components/common/Modal'
import LineIcon from '../components/common/LineIcon'
import RowMenu from '../components/common/RowMenu'
import s from './RepairsPage.module.css'

// Inventário → Consertos e garantia. Tudo se liga pelo patrimônio: o conserto, a
// garantia do aparelho, os Incidentes Laboratórios e os controles do Inventário.
const STATUS = {
  na_assistencia: { label: 'Na assistência', tone: 'warn' },
  pronto: { label: 'Pronto', tone: 'ok' },
  sem_conserto: { label: 'Sem conserto', tone: 'bad' },
}
const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const brDate = d => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const monthYear = d => (d ? `${MONTHS[+d.slice(5, 7) - 1]}/${d.slice(0, 4)}` : '')
const norm = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const errMsg = (e, fb) => e.response?.data?.error || fb
const statusLabel = r => (r.status === 'na_assistencia' && r.internal ? 'Em conserto (TI)' : STATUS[r.status]?.label || r.status)

function StatusTag({ r }) {
  return <span className={`${s.tag} ${s[STATUS[r.status]?.tone || 'ok']}`}>{statusLabel(r)}</span>
}

// ── Registrar / editar conserto ─────────────────────────────────────────────
function RepairModal({ repair, preset, vendors, onClose, onSaved }) {
  const id = useId()
  const today = todayLocalISO()
  const [f, setF] = useState(() => ({
    patrimony: repair?.patrimony || preset?.patrimony || '', device_label: repair?.device_label || '',
    problem: repair?.problem || preset?.problem || '', internal: !!repair?.internal, vendor: repair?.vendor || '',
    sent_on: repair?.sent_on || today, returned_on: repair?.returned_on || '', cost: repair?.cost ?? '',
    under_warranty: !!repair?.under_warranty, status: repair?.status || 'na_assistencia',
    glpi_ticket: repair?.glpi_ticket || '', notes: repair?.notes || '', incident_id: repair?.incident_id || preset?.incident_id || '',
  }))
  const [device, setDevice] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const lookup = useCallback(async pat => {
    if (!pat.trim()) { setDevice(null); return }
    try {
      const { data } = await api.get(`/repairs/device/${encodeURIComponent(pat.trim())}`)
      setDevice(data)
      if (data.found[0]) setF(p => (p.device_label ? p : { ...p, device_label: data.found[0].label }))
    } catch { setDevice(null) }
  }, [])
  useEffect(() => { if (f.patrimony) lookup(f.patrimony) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const inWarranty = device?.warranty && device.warranty.warranty_until >= today
  const others = device ? device.repairs.filter(r => r.id !== repair?.id).length : 0

  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    try {
      if (repair) await api.put(`/repairs/${repair.id}`, f)
      else await api.post('/repairs', f)
      onSaved()
    } catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }

  return (
    <Modal title={repair ? 'Editar conserto' : 'Registrar conserto'} onClose={onClose} width={560}>
      <form onSubmit={save}>
        {f.incident_id && !repair && <p className={s.fromIncident}><LineIcon name="link" size={14} /> Ligado ao incidente do laboratório.</p>}
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-p`}>Patrimônio (ou nº de série)</label>
            <input id={`${id}-p`} autoFocus={!f.patrimony} value={f.patrimony} onChange={set('patrimony')} onBlur={e => lookup(e.target.value)} maxLength={40} placeholder="Ex: 05288" />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-d`}>Aparelho</label>
            <input id={`${id}-d`} value={f.device_label} onChange={set('device_label')} maxLength={120} placeholder="Ex: Projetor Epson" />
          </div>
        </div>
        {device && (
          <div className={s.lookup} role="status">
            {device.found.length > 0
              ? <span>{device.found.map(x => `${x.label} · ${x.where}`).join(' — ')}</span>
              : <span className={s.mutedText}>Não está em nenhum controle do Inventário.</span>}
            {inWarranty && <strong className={s.warrantyOk}><LineIcon name="shield" size={14} /> Em garantia até {brDate(device.warranty.warranty_until)}{device.warranty.vendor ? ` (${device.warranty.vendor})` : ''} — fale com o fornecedor antes de pagar.</strong>}
            {device.warranty && !inWarranty && <span className={s.mutedText}>Garantia venceu em {brDate(device.warranty.warranty_until)}.</span>}
            {others > 0 && <span className={device.problematic ? s.badText : s.mutedText}>{others === 1 ? 'Já teve 1 conserto' : `Já teve ${others} consertos`}{device.problematic ? ' — aparelho problemático' : ''}.</span>}
          </div>
        )}
        <div className="form-group">
          <label className="label" htmlFor={`${id}-pr`}>Defeito</label>
          <input id={`${id}-pr`} autoFocus={!!f.patrimony && !f.problem} value={f.problem} onChange={set('problem')} maxLength={500} placeholder="Ex: não liga, tela quebrada" />
        </div>
        <label className={s.check}><input type="checkbox" checked={f.internal} onChange={set('internal')} /> Conserto feito pela própria TI</label>
        {!f.internal && (
          <div className="form-group">
            <label className="label" htmlFor={`${id}-v`}>Assistência / fornecedor</label>
            <input id={`${id}-v`} list={`${id}-vl`} value={f.vendor} onChange={set('vendor')} maxLength={120} placeholder="Ex: Assistência Samsung" />
            <datalist id={`${id}-vl`}>{vendors.map(v => <option key={v} value={v} />)}</datalist>
          </div>
        )}
        <div className={s.formRow3}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-s`}>Enviado em</label>
            <input id={`${id}-s`} type="date" value={f.sent_on} onChange={set('sent_on')} />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-c`}>Custo (R$)</label>
            <input id={`${id}-c`} inputMode="decimal" value={f.cost} onChange={set('cost')} placeholder="0,00" />
          </div>
          {repair && (
            <div className="form-group">
              <label className="label" htmlFor={`${id}-st`}>Situação</label>
              <select id={`${id}-st`} value={f.status} onChange={set('status')}>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
          )}
        </div>
        {repair && f.status !== 'na_assistencia' && (
          <div className="form-group">
            <label className="label" htmlFor={`${id}-r`}>Voltou em</label>
            <input id={`${id}-r`} type="date" value={f.returned_on} onChange={set('returned_on')} />
          </div>
        )}
        <label className={s.check}><input type="checkbox" checked={f.under_warranty} onChange={set('under_warranty')} /> Coberto pela garantia</label>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-g`}>Chamado no GLPI (opcional)</label>
            <input id={`${id}-g`} value={f.glpi_ticket} onChange={set('glpi_ticket')} maxLength={20} inputMode="numeric" placeholder="Ex: 48211" />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-o`}>Observação (opcional)</label>
            <input id={`${id}-o`} value={f.notes} onChange={set('notes')} maxLength={500} />
          </div>
        </div>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <button type="submit" className="btn btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={!f.patrimony.trim() || !f.problem.trim() || saving}>
          {saving ? 'Salvando…' : repair ? 'Salvar alterações' : 'Registrar conserto'}
        </button>
      </form>
    </Modal>
  )
}

// ── Lançar garantia ─────────────────────────────────────────────────────────
function WarrantyModal({ initial, vendors, onClose, onSaved }) {
  const id = useId()
  const [f, setF] = useState({ patrimonies: initial?.patrimony || '', warranty_until: initial?.warranty_until || '', vendor: initial?.vendor || '', notes: initial?.notes || '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const count = new Set(f.patrimonies.split(/[\s,;]+/).filter(Boolean)).size
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    try { await api.put('/repairs/warranty', f); onSaved() }
    catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }
  return (
    <Modal title={initial ? 'Editar garantia' : 'Lançar garantia'} onClose={onClose} width={500}>
      <form onSubmit={save}>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-p`}>Patrimônios</label>
          {initial ? <input id={`${id}-p`} value={f.patrimonies} readOnly />
            : <textarea id={`${id}-p`} autoFocus rows={4} value={f.patrimonies} onChange={set('patrimonies')} placeholder={'Cole um ou vários, separados por espaço ou linha\n05288 05289 05290'} />}
          {!initial && count > 1 && <small className={s.hint}>{count} patrimônios — todos com a mesma garantia.</small>}
        </div>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-u`}>Garantia até</label>
            <input id={`${id}-u`} type="date" value={f.warranty_until} onChange={set('warranty_until')} />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-v`}>Fornecedor</label>
            <input id={`${id}-v`} list={`${id}-vl`} value={f.vendor} onChange={set('vendor')} maxLength={120} />
            <datalist id={`${id}-vl`}>{vendors.map(v => <option key={v} value={v} />)}</datalist>
          </div>
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-o`}>Observação (opcional)</label>
          <input id={`${id}-o`} value={f.notes} onChange={set('notes')} maxLength={300} placeholder="Ex: NF 1234, contato do suporte" />
        </div>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <button type="submit" className="btn btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={!count || !f.warranty_until || saving}>
          {saving ? 'Salvando…' : 'Salvar garantia'}
        </button>
      </form>
    </Modal>
  )
}

// ── Ficha do aparelho ───────────────────────────────────────────────────────
function DeviceModal({ patrimony, onClose }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const today = todayLocalISO()
  useEffect(() => {
    api.get(`/repairs/device/${encodeURIComponent(patrimony)}`).then(r => setD(r.data)).catch(e => setError(errMsg(e, 'Não foi possível abrir a ficha.')))
  }, [patrimony])
  const total = d ? d.repairs.reduce((t, r) => t + (r.cost || 0), 0) : 0
  return (
    <Modal title={`Patrimônio ${patrimony}`} onClose={onClose} width={620}>
      {error && <p role="alert" className={s.error}>{error}</p>}
      {!d && !error && <p className={s.mutedText}>Carregando…</p>}
      {d && (
        <div className={s.sheet}>
          <p className={s.sheetWhat}>
            {d.found.length ? d.found.map(x => `${x.label} · ${x.where}`).join(' — ') : (d.repairs[0]?.device_label || 'Não está em nenhum controle do Inventário.')}
          </p>
          <div className={s.sheetFacts}>
            <span><b>{d.repairs.length}</b> {d.repairs.length === 1 ? 'conserto' : 'consertos'}{total ? ` · ${brl(total)}` : ''}</span>
            {d.incidents && <span><b>{d.incidents.length}</b> {d.incidents.length === 1 ? 'incidente' : 'incidentes'}</span>}
            <span>{d.warranty
              ? (d.warranty.warranty_until >= today ? <span className={s.okText}>Em garantia até {brDate(d.warranty.warranty_until)}</span> : `Garantia venceu em ${brDate(d.warranty.warranty_until)}`)
              : 'Sem garantia cadastrada'}</span>
            {d.problematic && <span className={s.badText}><LineIcon name="alert" size={13} /> Problemático: {d.recentCount} ocorrências em 12 meses</span>}
          </div>
          {d.repairs.length > 0 && (
            <section>
              <h3 className={s.h3}>Consertos</h3>
              <ul className={s.timeline}>
                {d.repairs.map(r => (
                  <li key={r.id}>
                    <span className={s.tlDate}>{brDate(r.sent_on)}</span>
                    <span className={s.tlBody}><b>{r.problem}</b><span>{r.internal ? 'Conserto da TI' : (r.vendor || 'Assistência não informada')}{r.cost ? ` · ${brl(r.cost)}` : ''}{r.under_warranty ? ' · garantia' : ''}</span></span>
                    <StatusTag r={r} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {d.incidents?.length > 0 && (
            <section>
              <h3 className={s.h3}>Incidentes nos laboratórios</h3>
              <ul className={s.timeline}>
                {d.incidents.map(i => (
                  <li key={i.id}>
                    <span className={s.tlDate}>{brDate(i.occurred_at)}</span>
                    <span className={s.tlBody}><Link to={`/incidentes-laboratorios/${i.building}?abrir=${i.id}`}>{i.title}</Link><span>{i.lab}</span></span>
                    <span className={`${s.tag} ${i.status === 'resolvido' ? s.ok : s.warn}`}>{i.status === 'resolvido' ? 'Resolvido' : i.status === 'em_andamento' ? 'Em andamento' : 'Aberto'}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Modal>
  )
}

// ── Página ──────────────────────────────────────────────────────────────────
export default function RepairsPage() {
  const { user } = useAuthStore()
  const editable = canEditModule(user, 'inventory')
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useUrlState('aba', 'andamento')
  const [data, setData] = useState(null)
  const [vendors, setVendors] = useState([])
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [modal, setModal] = useState(null) // {kind:'repair', repair?, preset?} | {kind:'warranty', initial?} | {kind:'device', patrimony}
  const today = todayLocalISO()
  const year = today.slice(0, 4)

  const load = useCallback(async () => {
    try { setData((await api.get('/repairs')).data); setError('') }
    catch (e) { setError(errMsg(e, 'Não foi possível carregar os consertos.')) }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (editable) api.get('/repairs/vendors').then(r => setVendors(r.data)).catch(() => {}) }, [editable, modal])
  useLiveRefresh(['repairs'], load)

  // ?novo=1&patrimonio=&defeito=&incidente= (botão "Mandar para conserto" dos Incidentes)
  useEffect(() => {
    if (params.get('novo') && editable) {
      setModal({ kind: 'repair', preset: { patrimony: params.get('patrimonio') || '', problem: params.get('defeito') || '', incident_id: params.get('incidente') || '' } })
      const next = new URLSearchParams(params)
      ;['novo', 'patrimonio', 'defeito', 'incidente'].forEach(k => next.delete(k))
      setParams(next, { replace: true })
    }
  }, [params, setParams, editable])

  const problemSet = useMemo(() => new Set((data?.problematic || []).map(p => p.patrimony)), [data])
  const warrantyOf = useMemo(() => Object.fromEntries((data?.warranties || []).map(w => [w.patrimony, w])), [data])
  const kpi = useMemo(() => {
    const items = data?.items || []
    const yearItems = items.filter(r => (r.returned_on || r.sent_on || '').startsWith(year))
    return {
      open: items.filter(r => r.status === 'na_assistencia').length,
      spent: yearItems.filter(r => !r.under_warranty).reduce((t, r) => t + (r.cost || 0), 0),
      yearCount: yearItems.length,
      problematic: data?.problematic.length || 0,
    }
  }, [data, year])
  const match = (...vals) => !q || norm(vals.join(' ')).includes(norm(q))
  const repairs = useMemo(() => (data?.items || []).filter(r =>
    (tab === 'todos' || r.status === 'na_assistencia') && match(r.patrimony, r.device_label, r.problem, r.vendor, r.glpi_ticket)
  ), [data, tab, q]) // eslint-disable-line react-hooks/exhaustive-deps

  const setStatus = async (r, status) => {
    try { await api.put(`/repairs/${r.id}`, { status }); load() }
    catch (e) { alertDialog(errMsg(e, 'Não foi possível mudar a situação.'), { danger: true }) }
  }
  const remove = async r => {
    if (!(await confirmDialog(`Excluir o conserto do patrimônio ${r.patrimony} (${r.problem})?`, { title: 'Excluir conserto', confirmLabel: 'Excluir' }))) return
    try { await api.delete(`/repairs/${r.id}`); load() }
    catch (e) { alertDialog(errMsg(e, 'Não foi possível excluir.'), { danger: true }) }
  }
  const removeWarranty = async w => {
    if (!(await confirmDialog(`Tirar a garantia do patrimônio ${w.patrimony}?`, { title: 'Tirar garantia', confirmLabel: 'Tirar' }))) return
    try { await api.delete(`/repairs/warranty/${encodeURIComponent(w.patrimony)}`); load() }
    catch (e) { alertDialog(errMsg(e, 'Não foi possível tirar a garantia.'), { danger: true }) }
  }
  const exportXlsx = async () => {
    const { downloadXlsx } = await import('../utils/xlsxExport')
    await downloadXlsx({
      fileName: 'Consertos e garantias', title: 'Consertos e garantias', author: user?.name,
      subtitle: `${data.items.length} consertos · gerado em ${brDate(today)}`,
      sheets: [
        { name: 'Consertos', columns: [
          { header: 'Patrimônio', key: 'p', width: 14 }, { header: 'Aparelho', key: 'd', width: 30 }, { header: 'Defeito', key: 'pr', width: 36, wrap: true },
          { header: 'Onde', key: 'v', width: 26 }, { header: 'Enviado', key: 's', width: 12 }, { header: 'Voltou', key: 'r', width: 12 },
          { header: 'Situação', key: 'st', width: 18 }, { header: 'Custo (R$)', key: 'c', width: 12 }, { header: 'Garantia', key: 'g', width: 10 },
          { header: 'Chamado GLPI', key: 'gl', width: 12 }, { header: 'Registrado por', key: 'by', width: 22 },
        ], rows: data.items.map(r => ({ p: r.patrimony, d: r.device_label || '', pr: r.problem, v: r.internal ? 'Conserto da TI' : (r.vendor || ''),
          s: brDate(r.sent_on), r: brDate(r.returned_on), st: statusLabel(r), c: r.cost ?? '', g: r.under_warranty ? 'Sim' : '', gl: r.glpi_ticket || '', by: r.created_by_name || '' })) },
        { name: 'Problemáticos', columns: [
          { header: 'Patrimônio', key: 'p', width: 14 }, { header: 'Aparelho', key: 'd', width: 30 }, { header: 'Consertos (12 meses)', key: 'r', width: 18 },
          { header: 'Incidentes (12 meses)', key: 'i', width: 18 }, { header: 'Gasto total (R$)', key: 'c', width: 16 },
        ], rows: data.problematic.map(p => ({ p: p.patrimony, d: p.device_label || '', r: p.repairs, i: p.incidents, c: p.cost })) },
        { name: 'Garantias', columns: [
          { header: 'Patrimônio', key: 'p', width: 14 }, { header: 'Garantia até', key: 'u', width: 14 }, { header: 'Fornecedor', key: 'v', width: 26 }, { header: 'Observação', key: 'n', width: 36 },
        ], rows: data.warranties.map(w => ({ p: w.patrimony, u: brDate(w.warranty_until), v: w.vendor || '', n: w.notes || '' })) },
      ],
    })
  }

  const TABS = [['andamento', 'Na assistência'], ['todos', 'Todos'], ['problematicos', 'Problemáticos'], ['garantias', 'Garantias']]
  const Pat = ({ p }) => (
    <button type="button" className={s.patBtn} onClick={() => setModal({ kind: 'device', patrimony: p })} title="Abrir a ficha do aparelho">
      {p}{problemSet.has(p) && <LineIcon name="alert" size={13} />}
    </button>
  )

  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>Consertos</h1>
          <p className={s.sub}>O que foi para a assistência, quanto custou e o que ainda está na garantia.</p>
        </div>
        <div className={s.actions}>
          <button type="button" className="btn btn-ghost" onClick={exportXlsx} disabled={!data}><LineIcon name="sheet" /> Excel</button>
          {editable && <button type="button" className="btn btn-ghost" onClick={() => setModal({ kind: 'warranty' })}><LineIcon name="shield" /> Lançar garantia</button>}
          {editable && <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'repair' })}><LineIcon name="plus" /> Registrar conserto</button>}
        </div>
      </header>

      {error && <p role="alert" className={s.error}>{error}</p>}
      {!data && !error && <p className={s.mutedText}>Carregando…</p>}

      {data && (
        <>
          <div className={s.kpis}>
            <button type="button" className={s.kpi} onClick={() => setTab('andamento')}>
              <span className={s.kpiLabel}>Na assistência agora</span><span className={s.kpiValue}>{kpi.open}</span>
              <span className={s.kpiSub}>{kpi.open ? 'aparelhos fora de uso' : 'nada fora de uso'}</span>
            </button>
            <button type="button" className={s.kpi} onClick={() => setTab('todos')}>
              <span className={s.kpiLabel}>Gasto com conserto em {year}</span><span className={s.kpiValue}>{brl(kpi.spent).replace(',00', '')}</span>
              <span className={s.kpiSub}>{kpi.yearCount} {kpi.yearCount === 1 ? 'conserto' : 'consertos'} no ano (garantia não conta)</span>
            </button>
            <button type="button" className={s.kpi} onClick={() => setTab('problematicos')}>
              <span className={s.kpiLabel}>Aparelhos problemáticos</span><span className={`${s.kpiValue} ${kpi.problematic ? s.badText : ''}`}>{kpi.problematic}</span>
              <span className={s.kpiSub}>{data.problemMin}+ consertos ou incidentes em 12 meses</span>
            </button>
          </div>

          <div className={s.tabs} role="tablist" aria-label="Ver">
            {TABS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={`${s.tab} ${tab === k ? s.tabOn : ''}`} onClick={() => setTab(k)}>
                {label}{k === 'problematicos' && kpi.problematic > 0 && <span className={s.tabCount}>{kpi.problematic}</span>}
              </button>
            ))}
          </div>

          {(tab === 'andamento' || tab === 'todos') && (
            <>
              <label className={s.search}>
                <LineIcon name="search" /><span className="sr-only">Buscar</span>
                <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por patrimônio, aparelho, defeito ou assistência" />
              </label>
              {repairs.length === 0 ? (
                <div className={s.emptyBox}>
                  <LineIcon name="wrench" size={26} />
                  <p>{q ? 'Nada encontrado.' : tab === 'andamento' ? 'Nenhum aparelho na assistência agora.' : editable ? 'Nenhum conserto registrado. Use "Registrar conserto" quando um aparelho for para a assistência.' : 'Nenhum conserto registrado.'}</p>
                </div>
              ) : (
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead><tr>
                      <th scope="col">Patrimônio</th><th scope="col">Aparelho e defeito</th><th scope="col">Onde</th><th scope="col">Enviado</th>
                      <th scope="col" className={s.num}>Custo</th><th scope="col">Situação</th>{editable && <th scope="col"><span className="sr-only">Ações</span></th>}
                    </tr></thead>
                    <tbody>
                      {repairs.map(r => {
                        const w = warrantyOf[r.patrimony]
                        return (
                          <tr key={r.id}>
                            <td data-label="Patrimônio" className={s.patCell}><Pat p={r.patrimony} /></td>
                            <td data-label="Aparelho" className={s.main}>
                              <span className={s.devName}>{r.device_label || '—'}</span>
                              <span className={s.problem}>{r.problem}</span>
                            </td>
                            <td data-label="Onde" className={s.where}>
                              {r.internal ? 'Conserto da TI' : (r.vendor || '—')}
                              {(r.under_warranty || (w && w.warranty_until >= today)) && <span className={s.wTag}>{r.under_warranty ? 'pela garantia' : `garantia até ${monthYear(w.warranty_until)}`}</span>}
                            </td>
                            <td data-label="Enviado" className={s.date}>{brDate(r.sent_on)}{r.returned_on && <span className={s.back}>voltou {brDate(r.returned_on)}</span>}</td>
                            <td data-label="Custo" className={s.num}>{r.cost != null ? brl(r.cost) : '—'}</td>
                            <td data-label="Situação"><StatusTag r={r} /></td>
                            {editable && (
                              <td className={s.menu}>
                                <RowMenu name={`conserto ${r.patrimony}`} items={[
                                  r.status === 'na_assistencia' && { label: 'Voltou consertado', icon: 'check', onClick: () => setStatus(r, 'pronto') },
                                  r.status === 'na_assistencia' && { label: 'Voltou sem conserto', icon: 'close', onClick: () => setStatus(r, 'sem_conserto') },
                                  r.status !== 'na_assistencia' && { label: 'Voltou para a assistência', icon: 'undo', onClick: () => setStatus(r, 'na_assistencia') },
                                  { label: 'Editar', icon: 'edit', onClick: () => setModal({ kind: 'repair', repair: r }) },
                                  { label: 'Ficha do aparelho', icon: 'list', onClick: () => setModal({ kind: 'device', patrimony: r.patrimony }) },
                                  (r.created_by === user?.id || user?.system_role === 'super_admin') && { label: 'Excluir', icon: 'trash', danger: true, onClick: () => remove(r) },
                                ]} />
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {tab === 'problematicos' && (data.problematic.length === 0
            ? <div className={s.emptyBox}><LineIcon name="check" size={26} /><p>Nenhum aparelho com {data.problemMin} ou mais consertos/incidentes nos últimos 12 meses.</p></div>
            : (
              <>
                <p className={s.lead}>Aparelhos que voltaram {data.problemMin} vezes ou mais em 12 meses (consertos + incidentes). Vale avaliar trocar em vez de consertar de novo.</p>
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead><tr><th scope="col">Patrimônio</th><th scope="col">Aparelho</th><th scope="col" className={s.num}>Consertos</th><th scope="col" className={s.num}>Incidentes</th><th scope="col" className={s.num}>Gasto total</th></tr></thead>
                    <tbody>
                      {data.problematic.map(p => (
                        <tr key={p.patrimony}>
                          <td data-label="Patrimônio" className={s.patCell}><Pat p={p.patrimony} /></td>
                          <td data-label="Aparelho" className={s.main}><span className={s.devName}>{p.device_label || '—'}</span></td>
                          <td data-label="Consertos" className={s.num}>{p.repairs}</td>
                          <td data-label="Incidentes" className={s.num}>{p.incidents}</td>
                          <td data-label="Gasto total" className={s.num}>{p.cost ? brl(p.cost) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ))}

          {tab === 'garantias' && (data.warranties.length === 0
            ? <div className={s.emptyBox}><LineIcon name="shield" size={26} /><p>{editable ? 'Nenhuma garantia lançada. Use "Lançar garantia" e cole os patrimônios de uma compra de uma vez.' : 'Nenhuma garantia lançada.'}</p></div>
            : (
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead><tr><th scope="col">Patrimônio</th><th scope="col">Garantia até</th><th scope="col">Fornecedor</th><th scope="col">Observação</th>{editable && <th scope="col"><span className="sr-only">Ações</span></th>}</tr></thead>
                  <tbody>
                    {data.warranties.map(w => {
                      const valid = w.warranty_until >= today
                      return (
                        <tr key={w.patrimony}>
                          <td data-label="Patrimônio" className={s.patCell}><Pat p={w.patrimony} />{w.device_label && <span className={s.problem}>{w.device_label}</span>}</td>
                          <td data-label="Garantia até"><span className={valid ? s.okText : s.mutedText}>{brDate(w.warranty_until)}{!valid && ' (venceu)'}</span></td>
                          <td data-label="Fornecedor">{w.vendor || '—'}</td>
                          <td data-label="Observação" className={s.where}>{w.notes || '—'}</td>
                          {editable && (
                            <td className={s.menu}>
                              <RowMenu name={`garantia ${w.patrimony}`} items={[
                                { label: 'Editar', icon: 'edit', onClick: () => setModal({ kind: 'warranty', initial: w }) },
                                { label: 'Tirar garantia', icon: 'trash', danger: true, onClick: () => removeWarranty(w) },
                              ]} />
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ))}
        </>
      )}

      {modal?.kind === 'repair' && <RepairModal repair={modal.repair} preset={modal.preset} vendors={vendors} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal?.kind === 'warranty' && <WarrantyModal initial={modal.initial} vendors={vendors} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal?.kind === 'device' && <DeviceModal patrimony={modal.patrimony} onClose={() => setModal(null)} />}
    </div>
  )
}
