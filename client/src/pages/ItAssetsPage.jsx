import { useState, useEffect, useMemo, useCallback, useId } from 'react'
import { Link } from 'react-router-dom'
import api from '../services/api'
import { useAuthStore } from '../store/authStore'
import { canEdit as canEditModule } from '../utils/permissions'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useUrlState } from '../hooks/useUrlState'
import { confirmDialog, alertDialog } from '../store/dialogStore'
import Modal from '../components/common/Modal'
import LineIcon from '../components/common/LineIcon'
import RowMenu from '../components/common/RowMenu'
import { safeHref } from '../utils/safeHref'
import {
  ASSET_KINDS, ASSET_KIND_ICON, CRITICALITY, YES_NO, BACKUP, RISK_STATUS, LEVELS3, IMPACT3,
  riskScore, riskLevel, isOpenRisk, reviewOverdue,
} from '../utils/itAssets'
import s from './ItAssetsPage.module.css'

// Gestão → Ativos e riscos: tudo de que a TI depende (com dono e criticidade) e o
// que pode dar errado em cada um. Módulo Segurança: "editar" mexe, "ver" consulta.
const brDate = d => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
const errMsg = (e, fb) => e.response?.data?.error || fb
const norm = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function Tag({ tone, children }) { return <span className={`${s.tag} ${s[tone]}`}>{children}</span> }
function LevelTag({ risk }) {
  const lv = riskLevel(risk)
  return <Tag tone={lv.tone}>{lv.label} · {riskScore(risk)}</Tag>
}

// Seletor 1–3 (chance / impacto) em botões de rádio
function Scale({ legend, value, onChange, labels, name }) {
  return (
    <fieldset className={s.scale}>
      <legend className="label">{legend}</legend>
      <div className={s.seg}>
        {[1, 2, 3].map(n => (
          <label key={n} className={`${s.segOpt} ${Number(value) === n ? s.segOn : ''}`}>
            <input type="radio" name={name} value={n} checked={Number(value) === n} onChange={() => onChange(n)} />{labels[n]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// ── Ativo: criar / editar ───────────────────────────────────────────────────
function AssetModal({ asset, people, onClose, onSaved }) {
  const id = useId()
  const [f, setF] = useState(() => ({
    name: asset?.name || '', kind: asset?.kind || 'sistema', location: asset?.location || '', owner_id: asset?.owner_id || '',
    criticality: String(asset?.criticality || 2), personal_data: asset?.personal_data || '', backup: asset?.backup || '',
    depends_on: asset?.depends_on || '', link: asset?.link || '', notes: asset?.notes || '',
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    const body = { ...f, criticality: Number(f.criticality), owner_id: f.owner_id || null }
    try {
      if (asset) await api.put(`/it-assets/${asset.id}`, body)
      else await api.post('/it-assets', body)
      onSaved()
    } catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }
  return (
    <Modal title={asset ? `Editar ${asset.name}` : 'Novo ativo'} onClose={onClose} width={620}>
      <form onSubmit={save}>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-n`}>Nome</label>
          <input id={`${id}-n`} autoFocus={!asset} value={f.name} onChange={set('name')} maxLength={160} placeholder="Ex: Servidor de arquivos da secretaria" />
        </div>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-k`}>Tipo</label>
            <select id={`${id}-k`} value={f.kind} onChange={set('kind')}>{Object.entries(ASSET_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-c`}>Criticidade</label>
            <select id={`${id}-c`} value={f.criticality} onChange={set('criticality')}>
              {[4, 3, 2, 1].map(n => <option key={n} value={n}>{CRITICALITY[n].label}{n === 4 ? ' (para a escola se cair)' : ''}</option>)}
            </select>
          </div>
        </div>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-o`}>Responsável</label>
            <select id={`${id}-o`} value={f.owner_id} onChange={set('owner_id')}>
              <option value="">Ninguém ainda</option>
              {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-l`}>Onde fica</label>
            <input id={`${id}-l`} value={f.location} onChange={set('location')} maxLength={160} placeholder="Ex: SEDE, rack do 2º andar / Nuvem" />
          </div>
        </div>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-pd`}>Guarda dados pessoais?</label>
            <select id={`${id}-pd`} value={f.personal_data} onChange={set('personal_data')}>
              <option value="">—</option>{Object.entries(YES_NO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-b`}>Backup</label>
            <select id={`${id}-b`} value={f.backup} onChange={set('backup')}>
              <option value="">—</option>{Object.entries(BACKUP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-d`}>Depende de (opcional)</label>
          <input id={`${id}-d`} value={f.depends_on} onChange={set('depends_on')} maxLength={500} placeholder="Ex: Internet; energia do nobreak; conta de administrador" />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-u`}>Link (opcional)</label>
          <input id={`${id}-u`} value={f.link} onChange={set('link')} maxLength={500} placeholder="https://… (painel, documentação)" inputMode="url" />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-obs`}>Observação (opcional)</label>
          <textarea id={`${id}-obs`} rows={2} value={f.notes} onChange={set('notes')} maxLength={2000} />
        </div>
        <p className={s.hint}>Não coloque IP, usuário ou senha aqui: isso fica no Cofre de Senhas.</p>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !f.name.trim()}>{saving ? 'Salvando…' : asset ? 'Salvar alterações' : 'Cadastrar ativo'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Risco: criar / editar ───────────────────────────────────────────────────
function RiskModal({ risk, assetId, assets, people, onClose, onSaved }) {
  const id = useId()
  const [f, setF] = useState(() => ({
    asset_id: risk?.asset_id || assetId || '', title: risk?.title || '', likelihood: risk?.likelihood || 2, impact: risk?.impact || 2,
    status: risk?.status || 'aberto', treatment: risk?.treatment || '', owner_id: risk?.owner_id || '', due_on: risk?.due_on || '',
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const lv = riskLevel(f)
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    const body = { ...f, owner_id: f.owner_id || null, due_on: f.due_on || null }
    try {
      if (risk) await api.put(`/it-assets/risks/${risk.id}`, body)
      else await api.post('/it-assets/risks', body)
      onSaved()
    } catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }
  return (
    <Modal title={risk ? 'Editar risco' : 'Novo risco'} onClose={onClose} width={600}>
      <form onSubmit={save}>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-a`}>Ativo</label>
          <select id={`${id}-a`} value={f.asset_id} onChange={set('asset_id')}>
            <option value="">Escolha…</option>
            {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-t`}>O que pode acontecer</label>
          <input id={`${id}-t`} autoFocus={!risk} value={f.title} onChange={set('title')} maxLength={300} placeholder="Ex: Disco do servidor queimar sem backup recente" />
        </div>
        <div className={s.scaleRow}>
          <Scale legend="Chance de acontecer" name={`${id}-li`} value={f.likelihood} labels={LEVELS3} onChange={n => setF(p => ({ ...p, likelihood: n }))} />
          <Scale legend="Impacto se acontecer" name={`${id}-im`} value={f.impact} labels={IMPACT3} onChange={n => setF(p => ({ ...p, impact: n }))} />
          <div className={s.scoreBox} aria-live="polite">
            <span className="label">Nível</span>
            <Tag tone={lv.tone}>{lv.label} · {riskScore(f)}</Tag>
          </div>
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-tr`}>{f.status === 'aceito' ? 'Por que aceitar este risco' : 'O que fazer (ou o que foi feito)'}</label>
          <textarea id={`${id}-tr`} rows={3} value={f.treatment} onChange={set('treatment')} maxLength={2000}
            placeholder={f.status === 'aceito' ? 'Ex: Custo do segundo link maior que o prejuízo; a escola aceita parar 1 h.' : 'Ex: Configurar backup diário para a nuvem e testar a restauração.'} />
        </div>
        <div className={s.formRow3}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-s`}>Situação</label>
            <select id={`${id}-s`} value={f.status} onChange={set('status')}>{Object.entries(RISK_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-o`}>Responsável</label>
            <select id={`${id}-o`} value={f.owner_id} onChange={set('owner_id')}>
              <option value="">Ninguém ainda</option>
              {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-due`}>Prazo</label>
            <input id={`${id}-due`} type="date" value={f.due_on} onChange={set('due_on')} />
          </div>
        </div>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !f.title.trim() || !f.asset_id}>{saving ? 'Salvando…' : risk ? 'Salvar risco' : 'Registrar risco'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Ficha do ativo (com os riscos dele) ─────────────────────────────────────
function AssetDetail({ asset, risks, today, editable, onClose, onEdit, onReviewed, onNewRisk, onEditRisk }) {
  const href = safeHref(asset.link)
  const crit = CRITICALITY[asset.criticality] || CRITICALITY[2]
  const overdue = reviewOverdue(asset, today)
  return (
    <Modal title={asset.name} onClose={onClose} width={640}>
      <div className={s.detailHead}>
        <Tag tone={crit.tone}>Criticidade {crit.label.toLowerCase()}</Tag>
        <span className={s.mutedText}>{ASSET_KINDS[asset.kind] || 'Outro'}{asset.location ? ` · ${asset.location}` : ''}</span>
        {href && <a href={href} target="_blank" rel="noopener noreferrer" className={s.extLink}><LineIcon name="link" /> Abrir</a>}
      </div>
      <dl className={s.facts}>
        <div><dt>Responsável</dt><dd className={asset.owner_name ? '' : s.badText}>{asset.owner_name || 'Ninguém ainda'}</dd></div>
        <div><dt>Dados pessoais</dt><dd>{YES_NO[asset.personal_data] || '—'}</dd></div>
        <div><dt>Backup</dt><dd className={asset.backup === 'nao' ? s.badText : ''}>{BACKUP[asset.backup] || '—'}</dd></div>
        {asset.depends_on && <div><dt>Depende de</dt><dd>{asset.depends_on}</dd></div>}
        <div><dt>Última revisão</dt><dd className={overdue ? s.badText : ''}>{asset.reviewed_on ? brDate(asset.reviewed_on) : 'Nunca'}{overdue ? ' (vencida)' : ''}</dd></div>
        {asset.notes && <div><dt>Observação</dt><dd>{asset.notes}</dd></div>}
      </dl>
      <div className={s.h3Row}>
        <h3 className={s.h3}>Riscos</h3>
        {editable && <button type="button" className="btn btn-ghost btn-sm" onClick={onNewRisk}><LineIcon name="plus" /> Novo risco</button>}
      </div>
      {risks.length === 0 ? <p className={s.mutedText}>Nenhum risco registrado para este ativo.</p> : (
        <ul className={s.riskMini}>
          {risks.map(r => (
            <li key={r.id} className={r.status === 'resolvido' ? s.done : ''}>
              <LevelTag risk={r} />
              <span className={s.riskMiniTitle}>{r.title}</span>
              <Tag tone={RISK_STATUS[r.status]?.tone}>{RISK_STATUS[r.status]?.label}</Tag>
              {editable && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEditRisk(r)}>Editar</button>}
            </li>
          ))}
        </ul>
      )}
      <div className={s.modalActions}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Fechar</button>
        {editable && <button type="button" className="btn btn-ghost" onClick={onReviewed}><LineIcon name="check" /> Revisado hoje</button>}
        {editable && <button type="button" className="btn btn-primary" onClick={onEdit}><LineIcon name="edit" /> Editar ativo</button>}
      </div>
    </Modal>
  )
}

// ── Mapa de calor chance × impacto ──────────────────────────────────────────
function HeatMap({ risks, cell, onCell }) {
  const count = (l, i) => risks.filter(r => r.likelihood === l && r.impact === i).length
  return (
    <div className={s.heat}>
      <span className={s.heatY}>Chance</span>
      <div className={s.heatGrid} role="group" aria-label="Riscos em aberto por chance e impacto">
        {[3, 2, 1].map(l => (
          <div key={l} className={s.heatRow}>
            <span className={s.heatLabel}>{LEVELS3[l]}</span>
            {[1, 2, 3].map(i => {
              const n = count(l, i)
              const key = `${l}${i}`
              const tone = riskLevel({ likelihood: l, impact: i }).tone
              return (
                <button key={i} type="button" aria-pressed={cell === key}
                  aria-label={`Chance ${LEVELS3[l].toLowerCase()}, impacto ${IMPACT3[i].toLowerCase()}: ${n} ${n === 1 ? 'risco' : 'riscos'}`}
                  className={`${s.heatCell} ${s[`h_${tone}`]} ${n ? s.heatHas : ''} ${cell === key ? s.heatOn : ''}`}
                  onClick={() => onCell(cell === key ? '' : key)}>
                  {n || ''}
                </button>
              )
            })}
          </div>
        ))}
        <div className={s.heatRow}>
          <span className={s.heatLabel} />
          {[1, 2, 3].map(i => <span key={i} className={s.heatX}>{IMPACT3[i]}</span>)}
        </div>
      </div>
      <span className={s.heatXTitle}>Impacto</span>
    </div>
  )
}

// ── Página ──────────────────────────────────────────────────────────────────
export default function ItAssetsPage() {
  const { user } = useAuthStore()
  const editable = canEditModule(user, 'security')
  const [tab, setTab] = useUrlState('aba', 'ativos')
  const [openId, setOpenId] = useUrlState('ativo', '')
  const [kind, setKind] = useUrlState('tipo', '')
  const [riskView, setRiskView] = useUrlState('riscos', 'abertos')
  const [cell, setCell] = useUrlState('celula', '')
  const [only, setOnly] = useUrlState('so', '')
  const [query, setQuery] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null)
  const [exporting, setExporting] = useState(false)

  const load = useCallback(async () => {
    try { setData((await api.get('/it-assets')).data); setError('') }
    catch (e) { setError(errMsg(e, 'Não foi possível carregar os ativos.')) }
  }, [])
  useEffect(() => { load() }, [load])
  useLiveRefresh(['it-assets', 'security'], load)

  const assets = data?.assets || []
  const risks = data?.risks || []
  const today = data?.today || ''
  const openRisks = useMemo(() => risks.filter(isOpenRisk), [risks])
  const byAsset = useMemo(() => {
    const m = {}
    for (const r of risks) (m[r.asset_id] ||= []).push(r)
    return m
  }, [risks])
  const kpi = useMemo(() => ({
    critical: assets.filter(a => a.criticality === 4).length,
    high: openRisks.filter(r => riskScore(r) >= 6).length,
    loose: assets.filter(a => !a.owner_id || reviewOverdue(a, today)).length,
  }), [assets, openRisks, today])

  const assetList = useMemo(() => {
    const q = norm(query.trim())
    return assets.filter(a => {
      if (kind && a.kind !== kind) return false
      if (only === 'criticos' && a.criticality !== 4) return false
      if (only === 'pendencias' && a.owner_id && !reviewOverdue(a, today)) return false
      if (q && !norm(`${a.name} ${a.location || ''} ${a.owner_name || ''} ${a.depends_on || ''}`).includes(q)) return false
      return true
    })
  }, [assets, kind, only, query, today])
  const riskList = useMemo(() => {
    const q = norm(query.trim())
    return risks.filter(r => {
      if (riskView !== 'todos' && !isOpenRisk(r)) return false
      if (only === 'altos' && riskScore(r) < 6) return false
      if (cell && `${r.likelihood}${r.impact}` !== cell) return false
      if (q && !norm(`${r.title} ${r.asset_name} ${r.treatment || ''}`).includes(q)) return false
      return true
    })
  }, [risks, riskView, only, cell, query])

  const opened = openId ? assets.find(a => a.id === openId) : null
  const act = async (fn, fb) => { try { await fn(); load() } catch (e) { alertDialog(errMsg(e, fb), { danger: true }) } }
  const removeAsset = async a => {
    const n = (byAsset[a.id] || []).length
    if (!(await confirmDialog(`Excluir "${a.name}"?${n ? ` Os ${n === 1 ? 'risco' : `${n} riscos`} dele também ${n === 1 ? 'sai' : 'saem'}.` : ''}`, { title: 'Excluir ativo', confirmLabel: 'Excluir' }))) return
    setOpenId(''); act(() => api.delete(`/it-assets/${a.id}`), 'Não foi possível excluir.')
  }
  const removeRisk = async r => {
    if (!(await confirmDialog(`Excluir o risco "${r.title}"?`, { title: 'Excluir risco', confirmLabel: 'Excluir' }))) return
    act(() => api.delete(`/it-assets/risks/${r.id}`), 'Não foi possível excluir.')
  }
  const toTask = r => act(async () => {
    const { data: d } = await api.post(`/it-assets/risks/${r.id}/task`)
    alertDialog(`Virou item do checklist da Segurança, com prazo em ${brDate(d.due_on)}. O responsável recebe aviso se atrasar.`, { title: 'Item criado' })
  }, 'Não foi possível criar o item.')
  const reviewed = a => act(() => api.post(`/it-assets/${a.id}/reviewed`), 'Não foi possível marcar.')
  const doExport = async () => {
    setExporting(true)
    try { const { exportItAssetsXlsx } = await import('../utils/exports'); await exportItAssetsXlsx() }
    catch { alertDialog('Não foi possível gerar o Excel.', { danger: true }) }
    setExporting(false)
  }
  const goKpi = (t, o) => { setTab(t); setOnly(only === o && tab === t ? '' : o); setCell('') }

  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>Ativos e riscos</h1>
          <p className={s.sub}>Tudo de que a TI depende, quem cuida de cada coisa e o que pode dar errado.</p>
        </div>
        <div className={s.actions}>
          <button type="button" className="btn btn-ghost" onClick={doExport} disabled={exporting || !data}><LineIcon name="download" /> {exporting ? 'Gerando…' : 'Excel'}</button>
          {editable && <button type="button" className="btn btn-ghost" onClick={() => setModal({ kind: 'risk' })} disabled={!assets.length}><LineIcon name="alert" /> Novo risco</button>}
          {editable && <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'asset' })}><LineIcon name="plus" /> Novo ativo</button>}
        </div>
      </header>

      {error && <p role="alert" className={s.error}>{error}</p>}
      {!data && !error && <p className={s.mutedText}>Carregando…</p>}

      {data && (
        <>
          <div className={s.kpis}>
            <button type="button" className={`${s.kpi} ${only === 'criticos' ? s.kpiOn : ''}`} aria-pressed={only === 'criticos'} onClick={() => goKpi('ativos', 'criticos')}>
              <span className={s.kpiLabel}>Ativos críticos</span><span className={s.kpiValue}>{kpi.critical}</span>
              <span className={s.kpiSub}>de {assets.length} {assets.length === 1 ? 'ativo cadastrado' : 'ativos cadastrados'}</span>
            </button>
            <button type="button" className={`${s.kpi} ${only === 'altos' ? s.kpiOn : ''}`} aria-pressed={only === 'altos'} onClick={() => goKpi('riscos', 'altos')}>
              <span className={s.kpiLabel}>Riscos altos em aberto</span><span className={`${s.kpiValue} ${kpi.high ? s.badText : s.okText}`}>{kpi.high}</span>
              <span className={s.kpiSub}>{kpi.high ? 'nota 6 ou mais, ainda sem solução' : 'nenhum risco alto em aberto'}</span>
            </button>
            <button type="button" className={`${s.kpi} ${only === 'pendencias' ? s.kpiOn : ''}`} aria-pressed={only === 'pendencias'} onClick={() => goKpi('ativos', 'pendencias')}>
              <span className={s.kpiLabel}>Sem dono ou revisão vencida</span><span className={`${s.kpiValue} ${kpi.loose ? s.warnText : s.okText}`}>{kpi.loose}</span>
              <span className={s.kpiSub}>{kpi.loose ? 'precisam de alguém olhando' : 'todos com dono e revisados'}</span>
            </button>
          </div>

          <div className={s.tabs} role="tablist" aria-label="Ver">
            <button type="button" role="tab" aria-selected={tab === 'ativos'} className={`${s.tab} ${tab === 'ativos' ? s.tabOn : ''}`} onClick={() => { setTab('ativos'); setOnly(''); setCell('') }}>
              Ativos <span className={s.tabNum}>{assets.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={tab === 'riscos'} className={`${s.tab} ${tab === 'riscos' ? s.tabOn : ''}`} onClick={() => { setTab('riscos'); setOnly('') }}>
              Riscos <span className={s.tabNum}>{openRisks.length}</span>
            </button>
          </div>

          <div className={s.filters}>
            <div className={s.searchBox}>
              <LineIcon name="search" />
              <input type="search" aria-label={tab === 'riscos' ? 'Procurar risco' : 'Procurar ativo'} placeholder={tab === 'riscos' ? 'Procurar risco…' : 'Procurar ativo…'} value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            {tab === 'ativos' ? (
              <select aria-label="Tipo" value={kind} onChange={e => setKind(e.target.value)}>
                <option value="">Todos os tipos</option>
                {Object.entries(ASSET_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            ) : (
              <div className={s.segPill} role="group" aria-label="Mostrar">
                <button type="button" aria-pressed={riskView !== 'todos'} className={riskView !== 'todos' ? s.segPillOn : ''} onClick={() => setRiskView('abertos')}>Em aberto</button>
                <button type="button" aria-pressed={riskView === 'todos'} className={riskView === 'todos' ? s.segPillOn : ''} onClick={() => setRiskView('todos')}>Todos</button>
              </div>
            )}
            {(only || cell) && <button type="button" className={s.linkBtn} onClick={() => { setOnly(''); setCell('') }}>Limpar filtro</button>}
            <span className={s.count} role="status">
              {tab === 'ativos' ? (assetList.length === 1 ? '1 ativo' : `${assetList.length} ativos`) : (riskList.length === 1 ? '1 risco' : `${riskList.length} riscos`)}
            </span>
          </div>

          {tab === 'ativos' && (assetList.length === 0 ? (
            <div className={s.emptyBox}>
              <LineIcon name="clipboard" size={26} />
              <p>{assets.length ? 'Nenhum ativo com esses filtros.' : editable ? 'Nenhum ativo ainda. Comece pelos que param a escola se caírem: internet, e-mail, sistema acadêmico.' : 'Nenhum ativo cadastrado.'}</p>
            </div>
          ) : (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr>
                  <th scope="col">Ativo</th><th scope="col">Criticidade</th><th scope="col">Responsável</th><th scope="col">Proteção</th>
                  <th scope="col">Riscos</th><th scope="col">Revisão</th><th scope="col"><span className="sr-only">Ações</span></th>
                </tr></thead>
                <tbody>
                  {assetList.map(a => {
                    const crit = CRITICALITY[a.criticality] || CRITICALITY[2]
                    const mine = (byAsset[a.id] || []).filter(isOpenRisk)
                    const worst = mine.reduce((m, r) => Math.max(m, riskScore(r)), 0)
                    const overdue = reviewOverdue(a, today)
                    return (
                      <tr key={a.id}>
                        <td data-label="Ativo" className={s.main}>
                          <span className={s.assetCell}>
                            <span className={s.kindIcon} aria-hidden="true"><LineIcon name={ASSET_KIND_ICON[a.kind] || 'clipboard'} size={16} /></span>
                            <span>
                              <button type="button" className={s.nameBtn} onClick={() => setOpenId(a.id)}>{a.name}</button>
                              <span className={s.details}>{[ASSET_KINDS[a.kind], a.location].filter(Boolean).join(' · ')}</span>
                              {a.depends_on && <span className={s.details}>Depende de: {a.depends_on}</span>}
                            </span>
                          </span>
                        </td>
                        <td data-label="Criticidade"><Tag tone={crit.tone}>{crit.label}</Tag></td>
                        <td data-label="Responsável" className={a.owner_name ? '' : s.warnText}>{a.owner_name || 'Ninguém'}</td>
                        <td data-label="Proteção" className={s.protect}>
                          <span>Dados pessoais: <b>{YES_NO[a.personal_data] || '—'}</b></span>
                          <span>Backup: <b className={a.backup === 'nao' ? s.badText : ''}>{BACKUP[a.backup] || '—'}</b></span>
                        </td>
                        <td data-label="Riscos">
                          {mine.length ? <Tag tone={worst >= 6 ? 'bad' : worst >= 3 ? 'warn' : 'ok'}>{mine.length} em aberto</Tag> : <span className={s.mutedText}>Nenhum</span>}
                        </td>
                        <td data-label="Revisão" className={s.date}>
                          {overdue ? <span className={s.badText}>{a.reviewed_on ? `Vencida (${brDate(a.reviewed_on)})` : 'Nunca revisado'}</span> : brDate(a.reviewed_on)}
                        </td>
                        <td className={s.rowActions}>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpenId(a.id)}>Ver ficha</button>
                          {editable && (
                            <RowMenu name={a.name} items={[
                              { label: 'Novo risco', icon: 'alert', onClick: () => setModal({ kind: 'risk', assetId: a.id }) },
                              { label: 'Revisado hoje', icon: 'check', onClick: () => reviewed(a) },
                              { label: 'Editar', icon: 'edit', onClick: () => setModal({ kind: 'asset', asset: a }) },
                              { label: 'Excluir', icon: 'trash', danger: true, onClick: () => removeAsset(a) },
                            ]} />
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ))}

          {tab === 'riscos' && (
            <div className={s.riskLayout}>
              <aside className={s.heatPanel}>
                <HeatMap risks={openRisks} cell={cell} onCell={setCell} />
                <p className={s.hint}>Riscos em aberto. Toque numa casa para ver só os dela. Nota = chance × impacto (6 ou mais é alto).</p>
              </aside>
              {riskList.length === 0 ? (
                <div className={s.emptyBox}>
                  <LineIcon name="shield" size={26} />
                  <p>{risks.length ? 'Nenhum risco com esses filtros.' : 'Nenhum risco registrado. Abra a ficha de um ativo e pense: o que pararia a escola se isto falhar?'}</p>
                </div>
              ) : (
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead><tr>
                      <th scope="col">Risco</th><th scope="col">Nível</th><th scope="col">Situação</th><th scope="col">Responsável</th><th scope="col">Prazo</th>
                      <th scope="col"><span className="sr-only">Ações</span></th>
                    </tr></thead>
                    <tbody>
                      {riskList.map(r => {
                        const late = r.due_on && r.due_on < today && isOpenRisk(r)
                        return (
                          <tr key={r.id} className={r.status === 'resolvido' ? s.done : ''}>
                            <td data-label="Risco" className={s.main}>
                              <span className={s.itemTitle}>{r.title}</span>
                              <button type="button" className={s.assetLink} onClick={() => setOpenId(r.asset_id)}>{r.asset_name}</button>
                              {r.treatment && <span className={s.details}>{r.status === 'aceito' ? 'Aceito porque: ' : ''}{r.treatment}</span>}
                              {r.task_id && r.task_status && (
                                <span className={s.taskLink}><LineIcon name="check" size={13} /> <Link to="/gestao/seguranca">No checklist</Link>
                                  {r.task_status === 'feito' ? ' · feito' : r.task_due_on ? ` · prazo ${brDate(r.task_due_on)}` : ''}</span>
                              )}
                            </td>
                            <td data-label="Nível"><LevelTag risk={r} /></td>
                            <td data-label="Situação"><Tag tone={RISK_STATUS[r.status]?.tone}>{RISK_STATUS[r.status]?.label}</Tag></td>
                            <td data-label="Responsável" className={r.owner_name ? '' : s.mutedText}>{r.owner_name || 'Ninguém'}</td>
                            <td data-label="Prazo" className={`${s.date} ${late ? s.badText : ''}`}>{r.due_on ? `${late ? 'Venceu ' : ''}${brDate(r.due_on)}` : '—'}</td>
                            <td className={s.rowActions}>
                              {editable && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModal({ kind: 'risk', risk: r })}>Editar</button>}
                              {editable && (
                                <RowMenu name={r.title} items={[
                                  !(r.task_id && r.task_status) && isOpenRisk(r) && { label: 'Virar item do checklist', icon: 'clipboard', onClick: () => toTask(r) },
                                  { label: 'Excluir', icon: 'trash', danger: true, onClick: () => removeRisk(r) },
                                ]} />
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {opened && !modal && (
        <AssetDetail asset={opened} risks={byAsset[opened.id] || []} today={today} editable={editable}
          onClose={() => setOpenId('')}
          onEdit={() => setModal({ kind: 'asset', asset: opened })}
          onReviewed={() => reviewed(opened)}
          onNewRisk={() => setModal({ kind: 'risk', assetId: opened.id })}
          onEditRisk={r => setModal({ kind: 'risk', risk: r })} />
      )}
      {modal?.kind === 'asset' && <AssetModal asset={modal.asset} people={data?.people || []} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal?.kind === 'risk' && (
        <RiskModal risk={modal.risk} assetId={modal.assetId} assets={assets} people={data?.people || []}
          onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />
      )}
    </div>
  )
}
