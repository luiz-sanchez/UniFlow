import { useState, useEffect, useMemo, useCallback, useId } from 'react'
import { Link } from 'react-router-dom'
import api from '../services/api'
import { useAuthStore } from '../store/authStore'
import { canEdit as canEditModule } from '../utils/permissions'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useUrlState } from '../hooks/useUrlState'
import { todayLocalISO, parseDbTimestamp } from '../utils/formatDuration'
import { confirmDialog, alertDialog } from '../store/dialogStore'
import Modal from '../components/common/Modal'
import LineIcon from '../components/common/LineIcon'
import RowMenu from '../components/common/RowMenu'
import s from './SecurityPage.module.css'

// Gestão → Segurança: checklist com prazos, e-mails suspeitos reportados e
// alertas da Central de alertas do Google.
const AREAS = {
  acesso: 'Acesso e contas', backup: 'Backup', atualizacao: 'Atualizações', resposta: 'Resposta a ataque', pessoas: 'Pessoas', outro: 'Outro',
}
const REPEAT = [['', 'Não repete'], ['1', 'Todo mês'], ['3', 'A cada 3 meses'], ['6', 'A cada 6 meses'], ['12', 'Todo ano']]
const repeatLabel = n => (REPEAT.find(([k]) => k === String(n || ''))?.[1]) || `A cada ${n} meses`
const VERDICT = {
  novo: { label: 'Para responder', tone: 'warn' },
  golpe: { label: 'Golpe', tone: 'bad' },
  seguro: { label: 'Seguro', tone: 'ok' },
  simulacao: { label: 'Simulação', tone: 'info' },
}
const brDate = d => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
const dayDiff = (a, b) => Math.round((new Date(`${a}T12:00:00`) - new Date(`${b}T12:00:00`)) / 86400000)
const errMsg = (e, fb) => e.response?.data?.error || fb
const dateTime = v => {
  const d = v && (v.includes('T') ? new Date(v) : parseDbTimestamp(v))
  return d && !isNaN(d) ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
}

// Prazo em palavras: "Venceu há 3 dias", "Vence hoje", "Em 12 dias".
function dueInfo(t, today) {
  if (t.status === 'feito') return { text: t.last_done_on ? `Feito em ${brDate(t.last_done_on)}` : 'Feito', tone: 'ok' }
  if (!t.due_on) return { text: 'Sem prazo', tone: 'muted' }
  const d = dayDiff(t.due_on, today)
  if (d < 0) return { text: d === -1 ? 'Venceu ontem' : `Venceu há ${-d} dias`, tone: 'bad' }
  if (d === 0) return { text: 'Vence hoje', tone: 'bad' }
  if (d === 1) return { text: 'Vence amanhã', tone: 'warn' }
  if (d <= 30) return { text: `Em ${d} dias`, tone: 'warn' }
  return { text: brDate(t.due_on), tone: 'muted' }
}

const ALERT_PT = {
  'Suspicious login': 'Login suspeito', 'Suspicious programmatic login': 'Login suspeito por programa', 'Suspicious login (less secure app)': 'Login suspeito (app menos seguro)',
  'Leaked password': 'Senha vazada', 'Government attack warning': 'Ataque apoiado por governo', 'User granted Admin privilege': 'Alguém virou administrador',
  'Suspended user made active': 'Conta suspensa foi reativada', 'User suspended (spam)': 'Conta suspensa por spam', 'User suspended': 'Conta suspensa',
  'User reported phishing': 'Phishing reportado no Gmail', 'User reported spam spike': 'Muitos spams reportados', 'Phishing reclassification': 'E-mails reclassificados como phishing',
  'Malware reclassification': 'E-mails reclassificados como vírus', 'Gmail potential employee spoofing': 'E-mail fingindo ser de alguém da escola',
  'Suspicious message reported': 'Mensagem suspeita reportada', 'Device compromised': 'Aparelho comprometido', 'Suspicious activity': 'Atividade suspeita em aparelho',
  'Domain wide takeout': 'Exportação de dados do domínio', 'Customer takeout initiated': 'Exportação de dados iniciada', 'Account suspension warning': 'Aviso de suspensão da conta',
  'Configuration problem': 'Problema de configuração', 'Admin settings changed': 'Configuração de administrador alterada',
}
const GRAVE = new Set(['Suspicious login', 'Suspicious programmatic login', 'Suspicious login (less secure app)', 'Leaked password', 'Government attack warning',
  'User granted Admin privilege', 'Suspended user made active', 'Device compromised', 'Domain wide takeout', 'Customer takeout initiated', 'Gmail potential employee spoofing'])
const isGrave = a => GRAVE.has(a.type) || a.severity === 'HIGH'

// ── Item do checklist: criar / editar ───────────────────────────────────────
function TaskModal({ task, people, onClose, onSaved }) {
  const id = useId()
  const [f, setF] = useState(() => ({
    title: task?.title || '', details: task?.details || '', area: task?.area || 'acesso', policy: task?.policy || '',
    owner_id: task?.owner_id || '', due_on: task?.due_on || '', every_months: task?.every_months ? String(task.every_months) : '',
    status: task?.status === 'andamento' ? 'andamento' : 'pendente',
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    const body = { ...f, owner_id: f.owner_id || null, due_on: f.due_on || null, every_months: f.every_months || null, policy: f.policy || null }
    if (task?.status === 'feito') delete body.status
    try {
      if (task) await api.put(`/security/tasks/${task.id}`, body)
      else await api.post('/security/tasks', body)
      onSaved()
    } catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }
  return (
    <Modal title={task ? 'Editar item' : 'Novo item do checklist'} onClose={onClose} width={560}>
      <form onSubmit={save}>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-t`}>O que precisa ser feito</label>
          <input id={`${id}-t`} autoFocus={!task} value={f.title} onChange={set('title')} maxLength={200} placeholder="Ex: Testar a restauração do backup" />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-d`}>Como fazer (opcional)</label>
          <textarea id={`${id}-d`} rows={3} value={f.details} onChange={set('details')} maxLength={2000} />
        </div>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-a`}>Área</label>
            <select id={`${id}-a`} value={f.area} onChange={set('area')}>{Object.entries(AREAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-p`}>Política (opcional)</label>
            <input id={`${id}-p`} value={f.policy} onChange={set('policy')} maxLength={40} placeholder="Ex: PRC-TI-014" />
          </div>
        </div>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-o`}>Responsável</label>
            <select id={`${id}-o`} value={f.owner_id} onChange={set('owner_id')}>
              <option value="">Ninguém (avisa os Super Admins)</option>
              {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-due`}>Prazo</label>
            <input id={`${id}-due`} type="date" value={f.due_on} onChange={set('due_on')} />
          </div>
        </div>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-r`}>Repete</label>
            <select id={`${id}-r`} value={f.every_months} onChange={set('every_months')}>{REPEAT.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </div>
          {task?.status !== 'feito' && (
            <div className="form-group">
              <label className="label" htmlFor={`${id}-st`}>Situação</label>
              <select id={`${id}-st`} value={f.status} onChange={set('status')}>
                <option value="pendente">Falta fazer</option>
                <option value="andamento">Em andamento</option>
              </select>
            </div>
          )}
        </div>
        {f.every_months && <p className={s.hint}>Ao marcar como feito, a vez fica no histórico e o próximo prazo é criado sozinho.</p>}
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Salvando…' : task ? 'Salvar alterações' : 'Criar item'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Marcar como feito ───────────────────────────────────────────────────────
function DoneModal({ task, onClose, onSaved }) {
  const id = useId()
  const today = todayLocalISO()
  const [evidence, setEvidence] = useState('')
  const [doneOn, setDoneOn] = useState(today)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    try { await api.post(`/security/tasks/${task.id}/done`, { evidence, done_on: doneOn }); onSaved() }
    catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }
  return (
    <Modal title="Marcar como feito" onClose={onClose} width={500}>
      <form onSubmit={save}>
        <p className={s.modalLead}><strong>{task.title}</strong></p>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-e`}>Como foi feito</label>
          <textarea id={`${id}-e`} autoFocus rows={4} value={evidence} onChange={e => setEvidence(e.target.value)} maxLength={2000}
            placeholder="Ex: restaurei a pasta Financeiro de 01/12 no servidor de testes, levou 40 min. Print no chamado #48211." />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-dt`}>Feito em</label>
          <input id={`${id}-dt`} type="date" value={doneOn} max={today} onChange={e => setDoneOn(e.target.value)} />
        </div>
        {task.every_months && <p className={s.hint}>Este item repete ({repeatLabel(task.every_months).toLowerCase()}): o próximo prazo é criado sozinho.</p>}
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !evidence.trim()}>{saving ? 'Salvando…' : 'Marcar como feito'}</button>
        </div>
      </form>
    </Modal>
  )
}

function HistoryModal({ task, log, onClose }) {
  const items = log.filter(l => l.task_id === task.id)
  return (
    <Modal title="Histórico" onClose={onClose} width={520}>
      <p className={s.modalLead}><strong>{task.title}</strong></p>
      {items.length === 0 ? <p className={s.mutedText}>Ainda não foi feito nenhuma vez.</p> : (
        <ul className={s.timeline}>
          {items.map(l => (
            <li key={l.id}>
              <span className={s.tlDate}>{brDate(l.done_on)}</span>
              <span className={s.tlBody}>{l.evidence}<span>{l.done_by_name || ''}</span></span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

// ── Responder e-mail suspeito ───────────────────────────────────────────────
function AnswerModal({ report, onClose, onSaved }) {
  const id = useId()
  const [status, setStatus] = useState(report.status === 'novo' ? '' : report.status)
  const [answer, setAnswer] = useState(report.answer || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    try { await api.put(`/security/reports/${report.id}`, { status, answer }); onSaved() }
    catch (err) { setError(errMsg(err, 'Não foi possível responder.')); setSaving(false) }
  }
  const OPTIONS = [
    ['golpe', 'É golpe', 'Não clique, não responda, pode apagar.'],
    ['seguro', 'É seguro', 'Pode usar normalmente.'],
    ['simulacao', 'Era simulação', 'Teste da TI: parabéns por reportar.'],
  ]
  return (
    <Modal title="Responder reporte" onClose={onClose} width={540}>
      <form onSubmit={save}>
        <dl className={s.facts}>
          <div><dt>Reportado por</dt><dd>{report.reporter_name}</dd></div>
          {report.sender && <div><dt>Quem mandou</dt><dd>{report.sender}</dd></div>}
          {report.subject && <div><dt>Assunto</dt><dd>{report.subject}</dd></div>}
          {report.received_on && <div><dt>Chegou em</dt><dd>{brDate(report.received_on)}</dd></div>}
          {report.description && <div><dt>O que achou estranho</dt><dd>{report.description}</dd></div>}
        </dl>
        <fieldset className={s.choices}>
          <legend className="label">O que é</legend>
          {OPTIONS.map(([k, label, hint]) => (
            <label key={k} className={`${s.choice} ${status === k ? s.choiceOn : ''} ${s[`c_${k}`]}`}>
              <input type="radio" name={`${id}-v`} value={k} checked={status === k} onChange={() => setStatus(k)} />
              <span className={s.choiceLabel}>{label}</span><span className={s.choiceHint}>{hint}</span>
            </label>
          ))}
        </fieldset>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-a`}>Recado para quem reportou (opcional)</label>
          <textarea id={`${id}-a`} rows={3} value={answer} onChange={e => setAnswer(e.target.value)} maxLength={1000} placeholder="Ex: É golpe. Já bloqueamos o remetente para todos." />
        </div>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !status}>{saving ? 'Enviando…' : 'Enviar resposta'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Simulação (feita fora do UniFlow) ───────────────────────────────────────
function CampaignModal({ campaign, onClose, onSaved }) {
  const id = useId()
  const [f, setF] = useState(() => ({
    held_on: campaign?.held_on || todayLocalISO(), name: campaign?.name || '', recipients: campaign?.recipients ?? '',
    clicked: campaign?.clicked ?? '', reported: campaign?.reported ?? '', notes: campaign?.notes || '',
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    try {
      if (campaign) await api.put(`/security/campaigns/${campaign.id}`, f)
      else await api.post('/security/campaigns', f)
      onSaved()
    } catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }
  return (
    <Modal title={campaign ? 'Editar simulação' : 'Registrar simulação'} onClose={onClose} width={520}>
      <form onSubmit={save}>
        <p className={s.modalLead}>Anote o resultado de uma simulação de phishing feita com outra ferramenta. O UniFlow não envia e-mails de teste.</p>
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-n`}>Nome</label>
            <input id={`${id}-n`} autoFocus={!campaign} value={f.name} onChange={set('name')} maxLength={160} placeholder="Ex: Falso aviso de senha — dez/2026" />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-d`}>Data</label>
            <input id={`${id}-d`} type="date" value={f.held_on} onChange={set('held_on')} />
          </div>
        </div>
        <div className={s.formRow3}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-r`}>Receberam</label>
            <input id={`${id}-r`} inputMode="numeric" value={f.recipients} onChange={set('recipients')} />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-c`}>Clicaram</label>
            <input id={`${id}-c`} inputMode="numeric" value={f.clicked} onChange={set('clicked')} />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-rp`}>Reportaram</label>
            <input id={`${id}-rp`} inputMode="numeric" value={f.reported} onChange={set('reported')} />
          </div>
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-o`}>Observação (opcional)</label>
          <input id={`${id}-o`} value={f.notes} onChange={set('notes')} maxLength={1000} />
        </div>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Salvando…' : campaign ? 'Salvar alterações' : 'Registrar simulação'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Aviso de configuração dos alertas do Google ─────────────────────────────
function AlertsSetup({ status }) {
  if (!status || status.ok) return null
  const steps = {
    not_authorized: (
      <ol>
        <li>Abra o Google Admin → Segurança → Controles de API → <em>Delegação em todo o domínio</em>.</li>
        <li>Edite o Client ID da conta de serviço do UniFlow (o mesmo do Chat e dos Chromebooks).</li>
        <li>Acrescente o escopo <code>https://www.googleapis.com/auth/apps.alerts</code> e salve.</li>
        <li>Volte aqui e toque em "Ler agora" (pode levar alguns minutos para valer).</li>
      </ol>
    ),
    api_disabled: <p>Ative a <em>Google Workspace Alert Center API</em> no projeto do Google Cloud (console.cloud.google.com → APIs e serviços → Biblioteca) e toque em "Ler agora".</p>,
    forbidden: <p>A conta do helpdesk precisa ser administradora com acesso à <em>Central de alertas</em> no Google Admin (Funções de administrador).</p>,
    no_account: <p>A conta de serviço do Google não está configurada no servidor.</p>,
  }[status.code]
  return (
    <div className={s.setup} role="status">
      <strong><LineIcon name="alert" size={15} /> Os alertas do Google ainda não estão chegando</strong>
      {steps || <p>{status.error}</p>}
      {steps && status.error && <p className={s.setupWhy}>Motivo: {status.error}</p>}
    </div>
  )
}

// ── Página ──────────────────────────────────────────────────────────────────
export default function SecurityPage() {
  const { user } = useAuthStore()
  const editable = canEditModule(user, 'security')
  const isSuper = user?.system_role === 'super_admin'
  const [tab, setTab] = useUrlState('aba', 'checklist')
  const [showDone, setShowDone] = useUrlState('feitos', '')
  const [alertView, setAlertView] = useUrlState('alertas', 'novos')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const today = todayLocalISO()

  const load = useCallback(async () => {
    try { setData((await api.get('/security')).data); setError('') }
    catch (e) { setError(errMsg(e, 'Não foi possível carregar a Segurança.')) }
  }, [])
  useEffect(() => { load() }, [load])
  useLiveRefresh(['security', 'phishing-reports'], load)

  const kpi = useMemo(() => {
    const open = (data?.tasks || []).filter(t => t.status !== 'feito')
    const late = open.filter(t => t.due_on && t.due_on < today).length
    const soon = open.filter(t => t.due_on && t.due_on >= today && dayDiff(t.due_on, today) <= 30).length
    const total = (data?.tasks || []).length
    const onTime = total ? Math.round(((total - late) / total) * 100) : 100
    const newReports = (data?.reports || []).filter(r => r.status === 'novo').length
    const newAlerts = (data?.alerts || []).filter(a => !a.seen_at).length
    const month = today.slice(0, 7)
    const answered = (data?.reports || []).filter(r => r.answered_at)
    const hours = answered.map(r => (parseDbTimestamp(r.answered_at) - parseDbTimestamp(r.created_at)) / 3600000).filter(h => h >= 0)
    return {
      late, soon, onTime, newReports, newAlerts,
      reportsMonth: (data?.reports || []).filter(r => (r.created_at || '').startsWith(month)).length,
      avgHours: hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null,
    }
  }, [data, today])

  const tasks = useMemo(() => (data?.tasks || []).filter(t => showDone || t.status !== 'feito'), [data, showDone])
  const doneCount = (data?.tasks || []).filter(t => t.status === 'feito').length
  const alerts = useMemo(() => (data?.alerts || []).filter(a => alertView === 'todos' || !a.seen_at), [data, alertView])

  const act = async (fn, fb) => { try { await fn(); load() } catch (e) { alertDialog(errMsg(e, fb), { danger: true }) } }
  const setTaskStatus = (t, status) => act(() => api.put(`/security/tasks/${t.id}`, { status }), 'Não foi possível mudar a situação.')
  const reopen = t => act(() => api.post(`/security/tasks/${t.id}/reopen`), 'Não foi possível reabrir.')
  const removeTask = async t => {
    if (!(await confirmDialog(`Excluir "${t.title}" do checklist? O histórico dele também sai.`, { title: 'Excluir item', confirmLabel: 'Excluir' }))) return
    act(() => api.delete(`/security/tasks/${t.id}`), 'Não foi possível excluir.')
  }
  const removeReport = async r => {
    if (!(await confirmDialog('Apagar este reporte?', { title: 'Apagar reporte', confirmLabel: 'Apagar' }))) return
    act(() => api.delete(`/security/reports/${r.id}`), 'Não foi possível apagar.')
  }
  const removeCampaign = async c => {
    if (!(await confirmDialog(`Excluir a simulação "${c.name}"?`, { title: 'Excluir simulação', confirmLabel: 'Excluir' }))) return
    act(() => api.delete(`/security/campaigns/${c.id}`), 'Não foi possível excluir.')
  }
  const markSeen = (a, seen = true) => act(() => api.put(`/security/alerts/${encodeURIComponent(a.alert_id)}/seen`, { seen }), 'Não foi possível marcar.')
  const syncNow = async () => {
    setSyncing(true)
    try { await api.post('/security/alerts/sync') } catch { /* a situação vem no load */ }
    setSyncing(false)
    load()
  }

  const TABS = [['checklist', 'Checklist', kpi.late], ['phishing', 'E-mails suspeitos', kpi.newReports], ['alertas', 'Alertas do Google', kpi.newAlerts]]
  const st = data?.alertsStatus

  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>Segurança</h1>
          <p className={s.sub}>O básico de segurança em dia, os e-mails suspeitos que chegaram e o que o Google avisou.</p>
        </div>
        <div className={s.actions}>
          {editable && tab === 'checklist' && <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'task' })}><LineIcon name="plus" /> Novo item</button>}
          {editable && tab === 'phishing' && <button type="button" className="btn btn-ghost" onClick={() => setModal({ kind: 'campaign' })}><LineIcon name="plus" /> Registrar simulação</button>}
          {editable && tab === 'alertas' && <button type="button" className="btn btn-ghost" onClick={syncNow} disabled={syncing}><LineIcon name="refresh" /> {syncing ? 'Lendo…' : 'Ler agora'}</button>}
        </div>
      </header>

      {error && <p role="alert" className={s.error}>{error}</p>}
      {!data && !error && <p className={s.mutedText}>Carregando…</p>}

      {data && (
        <>
          <div className={s.kpis}>
            <button type="button" className={s.kpi} onClick={() => setTab('checklist')}>
              <span className={s.kpiLabel}>Atrasados</span><span className={`${s.kpiValue} ${kpi.late ? s.badText : ''}`}>{kpi.late}</span>
              <span className={s.kpiSub}>{kpi.late ? 'itens com o prazo vencido' : 'nada atrasado'}</span>
            </button>
            <button type="button" className={s.kpi} onClick={() => setTab('checklist')}>
              <span className={s.kpiLabel}>Vencem em 30 dias</span><span className={s.kpiValue}>{kpi.soon}</span>
              <span className={s.kpiSub}>{kpi.soon === 1 ? 'item para planejar' : 'itens para planejar'}</span>
            </button>
            <button type="button" className={s.kpi} onClick={() => setTab('checklist')}>
              <span className={s.kpiLabel}>Em dia</span><span className={`${s.kpiValue} ${kpi.onTime === 100 ? s.okText : ''}`}>{kpi.onTime}%</span>
              <span className={s.kpiSub}>do checklist dentro do prazo</span>
            </button>
          </div>

          <div className={s.tabs} role="tablist" aria-label="Ver">
            {TABS.map(([k, label, n]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={`${s.tab} ${tab === k ? s.tabOn : ''}`} onClick={() => setTab(k)}>
                {label}{n > 0 && <span className={s.tabCount}>{n}</span>}
              </button>
            ))}
          </div>

          {tab === 'checklist' && (
            <>
              {tasks.length === 0 ? (
                <div className={s.emptyBox}><LineIcon name="check" size={26} /><p>{editable ? 'Nada pendente. Use "Novo item" para acrescentar uma tarefa de segurança.' : 'Nada pendente no checklist.'}</p></div>
              ) : (
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead><tr>
                      <th scope="col">Item</th><th scope="col">Responsável</th><th scope="col">Prazo</th><th scope="col">Repete</th>
                      <th scope="col"><span className="sr-only">Ações</span></th>
                    </tr></thead>
                    <tbody>
                      {tasks.map(t => {
                        const due = dueInfo(t, today)
                        return (
                          <tr key={t.id} className={t.status === 'feito' ? s.rowDone : ''}>
                            <td data-label="Item" className={s.main}>
                              <span className={s.itemTitle}>
                                {t.status === 'andamento' && <span className={s.doing}>Em andamento</span>}
                                {t.title}
                              </span>
                              {t.details && <span className={s.details}>{t.details}</span>}
                              <span className={s.itemMeta}>
                                {AREAS[t.area] || t.area}
                                {t.policy && <> · <Link to={`/base-conhecimento?busca=${encodeURIComponent(t.policy)}`}>{t.policy}</Link></>}
                                {t.last_done_on && t.status !== 'feito' && <> · última vez em {brDate(t.last_done_on)}</>}
                              </span>
                            </td>
                            <td data-label="Responsável" className={t.owner_name ? '' : s.mutedText}>{t.owner_name || 'Ninguém'}</td>
                            <td data-label="Prazo"><span className={`${s.due} ${s[`t_${due.tone}`]}`}>{due.text}</span></td>
                            <td data-label="Repete" className={s.repeat}>{t.every_months ? repeatLabel(t.every_months) : '—'}</td>
                            <td className={s.rowActions}>
                              {editable && t.status !== 'feito' && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModal({ kind: 'done', task: t })}><LineIcon name="check" /> Feito</button>
                              )}
                              <RowMenu name={t.title} items={[
                                editable && t.status === 'pendente' && { label: 'Começar', icon: 'play', onClick: () => setTaskStatus(t, 'andamento') },
                                editable && t.status === 'andamento' && { label: 'Voltar para "falta fazer"', icon: 'undo', onClick: () => setTaskStatus(t, 'pendente') },
                                editable && t.status === 'feito' && { label: 'Reabrir', icon: 'undo', onClick: () => reopen(t) },
                                { label: 'Histórico', icon: 'clock', onClick: () => setModal({ kind: 'history', task: t }) },
                                editable && { label: 'Editar', icon: 'edit', onClick: () => setModal({ kind: 'task', task: t }) },
                                editable && { label: 'Excluir', icon: 'trash', danger: true, onClick: () => removeTask(t) },
                              ]} />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {doneCount > 0 && (
                <button type="button" className={s.linkBtn} onClick={() => setShowDone(showDone ? '' : '1')}>
                  {showDone ? 'Esconder os concluídos' : `Mostrar ${doneCount === 1 ? '1 concluído' : `${doneCount} concluídos`}`}
                </button>
              )}
            </>
          )}

          {tab === 'phishing' && (
            <>
              <p className={s.lead}>
                Qualquer pessoa reporta pelo menu da conta (o avatar no canto) → "Reportar e-mail suspeito". Quem reportou recebe a resposta no sininho.
              </p>
              <div className={s.stats}>
                <span><b>{kpi.newReports}</b> para responder</span>
                <span><b>{kpi.reportsMonth}</b> {kpi.reportsMonth === 1 ? 'reporte' : 'reportes'} neste mês</span>
                <span>Resposta em média: <b>{kpi.avgHours == null ? '—' : kpi.avgHours < 1 ? 'menos de 1 h' : kpi.avgHours < 48 ? `${Math.round(kpi.avgHours)} h` : `${Math.round(kpi.avgHours / 24)} dias`}</b></span>
              </div>
              {data.reports.length === 0 ? (
                <div className={s.emptyBox}><LineIcon name="mail" size={26} /><p>Ninguém reportou e-mail suspeito ainda.</p></div>
              ) : (
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead><tr><th scope="col">E-mail</th><th scope="col">Reportado por</th><th scope="col">Quando</th><th scope="col">Situação</th><th scope="col"><span className="sr-only">Ações</span></th></tr></thead>
                    <tbody>
                      {data.reports.map(r => {
                        const v = VERDICT[r.status] || VERDICT.novo
                        return (
                          <tr key={r.id}>
                            <td data-label="E-mail" className={s.main}>
                              <span className={s.itemTitle}>{r.subject || '(sem assunto)'}</span>
                              {r.sender && <span className={s.details}>de {r.sender}</span>}
                              {r.description && <span className={s.details}>"{r.description}"</span>}
                              {r.answer && <span className={s.answer}>Resposta: {r.answer}</span>}
                            </td>
                            <td data-label="Reportado por">{r.reporter_name || '—'}</td>
                            <td data-label="Quando" className={s.date}>{dateTime(r.created_at)}</td>
                            <td data-label="Situação"><span className={`${s.tag} ${s[v.tone]}`}>{v.label}</span></td>
                            <td className={s.rowActions}>
                              {editable && r.status === 'novo' && <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'answer', report: r })}>Responder</button>}
                              {(editable || isSuper) && (
                                <RowMenu name={`reporte ${r.subject || r.sender}`} items={[
                                  editable && r.status !== 'novo' && { label: 'Mudar a resposta', icon: 'edit', onClick: () => setModal({ kind: 'answer', report: r }) },
                                  isSuper && { label: 'Apagar', icon: 'trash', danger: true, onClick: () => removeReport(r) },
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

              <h2 className={s.h2}>Simulações de phishing</h2>
              {data.campaigns.length === 0 ? (
                <p className={s.mutedText}>Nenhuma simulação registrada. {editable && 'Fez um teste com outra ferramenta? Use "Registrar simulação" para guardar o resultado.'}</p>
              ) : (
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead><tr><th scope="col">Simulação</th><th scope="col">Data</th><th scope="col" className={s.num}>Receberam</th><th scope="col" className={s.num}>Clicaram</th><th scope="col" className={s.num}>Reportaram</th>{editable && <th scope="col"><span className="sr-only">Ações</span></th>}</tr></thead>
                    <tbody>
                      {data.campaigns.map(c => {
                        const pct = n => (c.recipients && n != null ? ` (${Math.round((n / c.recipients) * 100)}%)` : '')
                        return (
                          <tr key={c.id}>
                            <td data-label="Simulação" className={s.main}><span className={s.itemTitle}>{c.name}</span>{c.notes && <span className={s.details}>{c.notes}</span>}</td>
                            <td data-label="Data" className={s.date}>{brDate(c.held_on)}</td>
                            <td data-label="Receberam" className={s.num}>{c.recipients ?? '—'}</td>
                            <td data-label="Clicaram" className={`${s.num} ${c.clicked ? s.badText : ''}`}>{c.clicked ?? '—'}{pct(c.clicked)}</td>
                            <td data-label="Reportaram" className={`${s.num} ${c.reported ? s.okText : ''}`}>{c.reported ?? '—'}{pct(c.reported)}</td>
                            {editable && (
                              <td className={s.rowActions}>
                                <RowMenu name={`simulação ${c.name}`} items={[
                                  { label: 'Editar', icon: 'edit', onClick: () => setModal({ kind: 'campaign', campaign: c }) },
                                  { label: 'Excluir', icon: 'trash', danger: true, onClick: () => removeCampaign(c) },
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

          {tab === 'alertas' && (
            <>
              <AlertsSetup status={st} />
              <div className={s.alertBar}>
                <div className={s.seg} role="group" aria-label="Mostrar">
                  <button type="button" aria-pressed={alertView !== 'todos'} className={alertView !== 'todos' ? s.segOn : ''} onClick={() => setAlertView('novos')}>Não vistos{kpi.newAlerts ? ` (${kpi.newAlerts})` : ''}</button>
                  <button type="button" aria-pressed={alertView === 'todos'} className={alertView === 'todos' ? s.segOn : ''} onClick={() => setAlertView('todos')}>Todos</button>
                </div>
                <span className={s.mutedText}>
                  {st?.last_ok_at ? `Última leitura: ${dateTime(st.last_ok_at)}.` : 'Ainda não leu nenhuma vez.'} Lê sozinho a cada 15 min; os graves vão para o sininho dos Super Admins.
                </span>
              </div>
              {alerts.length === 0 ? (
                <div className={s.emptyBox}><LineIcon name="shield" size={26} /><p>{alertView === 'todos' ? 'Nenhum alerta do Google nos últimos 30 dias.' : 'Nenhum alerta novo.'}</p></div>
              ) : (
                <ul className={s.alertList}>
                  {alerts.map(a => (
                    <li key={a.alert_id} className={a.seen_at ? s.alertSeen : ''}>
                      <span className={`${s.alertDot} ${isGrave(a) ? s.dotBad : s.dotInfo}`} aria-hidden="true" />
                      <div className={s.alertBody}>
                        <span className={s.itemTitle}>{ALERT_PT[a.type] || a.type || 'Alerta'}{isGrave(a) && <span className={`${s.tag} ${s.bad}`}>Grave</span>}</span>
                        <span className={s.details}>
                          {a.email ? `${a.email} · ` : ''}{dateTime(a.create_time)}{a.source ? ` · ${a.source}` : ''}
                          {a.seen_at && ` · visto por ${a.seen_by_name || 'alguém'}`}
                        </span>
                      </div>
                      {editable && (a.seen_at
                        ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => markSeen(a, false)}>Desmarcar</button>
                        : <button type="button" className="btn btn-ghost btn-sm" onClick={() => markSeen(a)}><LineIcon name="check" /> Visto</button>)}
                    </li>
                  ))}
                </ul>
              )}
              <p className={s.hint}>Detalhes de cada alerta: Google Admin → Segurança → Central de alertas.</p>
            </>
          )}
        </>
      )}

      {modal?.kind === 'task' && <TaskModal task={modal.task} people={data?.people || []} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal?.kind === 'done' && <DoneModal task={modal.task} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal?.kind === 'history' && <HistoryModal task={modal.task} log={data?.log || []} onClose={() => setModal(null)} />}
      {modal?.kind === 'answer' && <AnswerModal report={modal.report} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal?.kind === 'campaign' && <CampaignModal campaign={modal.campaign} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
    </div>
  )
}
