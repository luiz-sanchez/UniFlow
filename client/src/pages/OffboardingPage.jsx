import { useState, useEffect, useCallback, useId } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import api from '../services/api'
import { useAuthStore } from '../store/authStore'
import { canEdit as canEditModule } from '../utils/permissions'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useUrlState } from '../hooks/useUrlState'
import { parseDbTimestamp, todayLocalISO } from '../utils/formatDuration'
import { confirmDialog, alertDialog } from '../store/dialogStore'
import Modal from '../components/common/Modal'
import LineIcon from '../components/common/LineIcon'
import RowMenu from '../components/common/RowMenu'
import s from './OffboardingPage.module.css'

// Time → Saída de pessoa (desligamento). Lista das saídas + checklist de cada uma.
// O servidor procura o que a pessoa tem; as ações chamam as rotas de cada módulo
// (Empréstimos, Cofre, Admin, Escala) e depois marcam o passo.
const GLPI_TICKET = 'https://glpi.inventario.unifecaf.edu.br/front/ticket.form.php?id='
const GOOGLE_ADMIN_USERS = 'https://admin.google.com/ac/users'
const errMsg = (e, fb) => e.response?.data?.error || fb

// "Desligamento - Carlos Prado (Comercial)" → "Carlos Prado" (sugestão; dá para corrigir no formulário)
const nameFromTicket = t => String(t || '').replace(/^\s*desligamento\s*(de\s+)?[-–—:]?\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim()
const brDate = d => d ? d.split('-').reverse().join('/') : null
function when(ts) {
  const d = parseDbTimestamp(ts)
  if (!d) return ''
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}
function lastDayText(d) {
  if (!d) return 'Último dia não informado'
  const today = todayLocalISO()
  if (d === today) return 'Último dia: hoje'
  return d < today ? `Saiu em ${brDate(d)}` : `Último dia: ${brDate(d)}`
}

// ── Abrir uma saída ────────────────────────────────────────────────────────
function StartModal({ initial, onClose, onSaved }) {
  const id = useId()
  const [f, setF] = useState({ person_name: initial?.person_name || '', person_email: '', last_day: '', notes: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    try {
      const { data } = await api.post('/offboarding', { ...f, glpi_ticket_id: initial?.glpi_ticket_id || null })
      onSaved(data)
    } catch (err) {
      setError(errMsg(err, 'Não foi possível abrir a saída.'))
      setSaving(false)
    }
  }
  return (
    <Modal title="Começar saída" onClose={onClose} width={500}>
      <form onSubmit={save}>
        {initial?.glpi_ticket_id && <p className={s.fromTicket}>Do chamado #{initial.glpi_ticket_id}: {initial.title}</p>}
        <div className="form-group">
          <label className="label" htmlFor={`${id}-n`}>Nome da pessoa</label>
          <input id={`${id}-n`} autoFocus value={f.person_name} onChange={set('person_name')} maxLength={120} placeholder="Nome completo" />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-e`}>E-mail institucional</label>
          <input id={`${id}-e`} type="email" value={f.person_email} onChange={set('person_email')} maxLength={160} placeholder="nome@fecaf.com.br" />
          <small className={s.hint}>Com o e-mail o UniFlow acha empréstimos, Chromebooks, login e acesso ao Cofre.</small>
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-d`}>Último dia (opcional)</label>
          <input id={`${id}-d`} type="date" value={f.last_day} onChange={set('last_day')} />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-o`}>Observação (opcional)</label>
          <input id={`${id}-o`} value={f.notes} onChange={set('notes')} maxLength={500} placeholder="Ex: gestor pediu para guardar os e-mails" />
        </div>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <button type="submit" className="btn btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={!f.person_name.trim() || saving}>
          {saving ? 'Procurando o que a pessoa tem…' : 'Começar saída'}
        </button>
      </form>
    </Modal>
  )
}

// ── Um passo da lista ─────────────────────────────────────────────────────
function actionFor(step, user, off) {
  const a = step.action
  if (!a || step.done_at || step.resolved) return null
  const superAdmin = user?.system_role === 'super_admin'
  if (a.type === 'loan' && canEditModule(user, 'loans')) return { label: 'Marcar como devolvido', run: () => api.post(`/equipment-loans/${a.id}/status`, { status: 'devolvido' }) }
  if (a.type === 'vault' && superAdmin) return { label: 'Tirar acesso', confirm: `Tirar ${off.person_name} da lista do Cofre de Senhas e das VLANs?`, run: () => api.delete(`/vault/access/${a.id}`) }
  if (a.type === 'block' && superAdmin && !a.superAdmin) return { label: 'Bloquear login', confirm: `Bloquear o login de ${off.person_name} no UniFlow? A sessão cai na hora. Dá para desfazer em Admin → Usuários.`, danger: true, run: () => api.post(`/admin/users/${a.id}/block`) }
  if (a.type === 'shift' && canEditModule(user, 'team')) return { label: 'Tirar da Escala', run: () => api.put(`/shifts/people/${a.id}`, { active: false }) }
  return null
}

function StepRow({ step, off, user, editable, onChanged }) {
  const [busy, setBusy] = useState(false)
  const done = !!step.done_at
  const locked = off.status === 'done' || !editable
  const action = locked ? null : actionFor(step, user, off)

  const toggle = async () => {
    setBusy(true)
    try { onChanged((await api.patch(`/offboarding/steps/${step.id}`, { done: !done })).data) }
    catch (e) { alertDialog(errMsg(e, 'Não foi possível marcar o passo.'), { danger: true }) }
    setBusy(false)
  }
  const runAction = async () => {
    if (action.confirm && !(await confirmDialog(action.confirm, { title: action.label, confirmLabel: action.label, danger: !!action.danger }))) return
    setBusy(true)
    try {
      await action.run()
      onChanged((await api.patch(`/offboarding/steps/${step.id}`, { done: true })).data)
    } catch (e) { alertDialog(errMsg(e, 'Não foi possível fazer isso.'), { danger: true }) }
    setBusy(false)
  }
  const remove = async () => {
    try { onChanged((await api.delete(`/offboarding/steps/${step.id}`)).data) }
    catch (e) { alertDialog(errMsg(e, 'Não foi possível tirar o passo.'), { danger: true }) }
  }

  return (
    <li className={`${s.step} ${done ? s.stepDone : ''}`}>
      <button type="button" className={s.check} onClick={toggle} disabled={locked || busy}
        aria-pressed={done} aria-label={done ? `Desmarcar: ${step.label}` : `Marcar como feito: ${step.label}`}>
        {done && <LineIcon name="check" size={15} />}
      </button>
      <div className={s.stepBody}>
        <span className={s.stepLabel}>{step.label}</span>
        <span className={s.stepDetail}>
          {done
            ? `Feito ${step.done_by_name ? `por ${step.done_by_name} ` : ''}em ${when(step.done_at)}`
            : step.resolved ? 'Já está resolvido no UniFlow — falta só marcar.' : step.detail}
        </span>
        {!done && step.code === 'google_archive' && off.person_email && (
          <a className={s.extLink} href={GOOGLE_ADMIN_USERS} target="_blank" rel="noreferrer">Abrir o Google Admin <LineIcon name="link" size={13} /></a>
        )}
      </div>
      <div className={s.stepActions}>
        {action && <button type="button" className={`btn btn-sm ${action.danger ? 'btn-danger' : 'btn-ghost'}`} onClick={runAction} disabled={busy}>{action.label}</button>}
        {!locked && step.manual && <RowMenu name={step.label} items={[{ label: 'Tirar este passo', icon: 'trash', danger: true, onClick: remove }]} />}
      </div>
    </li>
  )
}

// ── Detalhe de uma saída ───────────────────────────────────────────────────
function Detail({ id, user, editable }) {
  const navigate = useNavigate()
  const [off, setOff] = useState(null)
  const [error, setError] = useState('')
  const [newStep, setNewStep] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const stepId = useId()

  const load = useCallback(async () => {
    try { setOff((await api.get(`/offboarding/${id}`)).data); setError('') }
    catch (e) { setError(errMsg(e, 'Não foi possível abrir a saída.')) }
  }, [id])
  useEffect(() => { setOff(null); load() }, [load])
  useLiveRefresh(['offboarding', 'equipment-loans', 'vault', 'shifts'], load)

  if (error) return <div className={s.page}><Link to="/time/saida" className={s.back}><LineIcon name="chevronLeft" /> Saídas</Link><p role="alert" className={s.error}>{error}</p></div>
  if (!off) return <div className={s.page}><p className={s.muted}>Carregando…</p></div>

  const total = off.steps.length
  const doneN = off.steps.filter(x => x.done_at).length
  const open = off.status === 'open'
  const pending = off.steps.filter(x => !x.done_at)
  const finished = off.steps.filter(x => x.done_at)

  const call = async (fn, fb) => {
    setBusy(true); setNotice('')
    try { const r = await fn(); return r }
    catch (e) { alertDialog(errMsg(e, fb), { danger: true }) }
    finally { setBusy(false) }
  }
  const rescan = async () => {
    const r = await call(() => api.post(`/offboarding/${id}/rescan`), 'Não foi possível procurar de novo.')
    if (r) { setOff(r.data); setNotice(r.data.added ? `${r.data.added} ${r.data.added === 1 ? 'item novo entrou' : 'itens novos entraram'} na lista.` : 'Nada novo encontrado.') }
  }
  const addStep = async e => {
    e.preventDefault()
    if (!newStep.trim()) return
    const r = await call(() => api.post(`/offboarding/${id}/steps`, { label: newStep }), 'Não foi possível adicionar o passo.')
    if (r) { setOff(r.data); setNewStep('') }
  }
  const finish = async () => {
    if (pending.length && !(await confirmDialog(`Ainda ${pending.length === 1 ? 'falta 1 passo' : `faltam ${pending.length} passos`}. Concluir a saída mesmo assim?`, { title: 'Concluir saída', confirmLabel: 'Concluir', danger: false }))) return
    const r = await call(() => api.post(`/offboarding/${id}/finish`), 'Não foi possível concluir.')
    if (r) setOff(r.data)
  }
  const reopen = async () => {
    const r = await call(() => api.post(`/offboarding/${id}/reopen`), 'Não foi possível reabrir.')
    if (r) setOff(r.data)
  }
  const remove = async () => {
    if (!(await confirmDialog(`Apagar a saída de ${off.person_name}? A lista de passos some (o que já foi feito nos outros módulos continua).`, { title: 'Apagar saída', confirmLabel: 'Apagar', danger: true }))) return
    const r = await call(() => api.delete(`/offboarding/${id}`), 'Não foi possível apagar.')
    if (r) navigate('/time/saida')
  }

  return (
    <div className={s.page}>
      <Link to="/time/saida" className={s.back}><LineIcon name="chevronLeft" /> Saídas</Link>
      <header className={s.detailHead}>
        <div>
          <h1 className={s.title}>{off.person_name}</h1>
          <p className={s.sub}>
            {off.person_email || 'Sem e-mail'} · {lastDayText(off.last_day)}
            {off.glpi_ticket_id && <> · <a href={GLPI_TICKET + off.glpi_ticket_id} target="_blank" rel="noreferrer">chamado #{off.glpi_ticket_id}</a></>}
          </p>
          {off.notes && <p className={s.notes}>{off.notes}</p>}
        </div>
        <div className={s.actions}>
          {editable && open && <button type="button" className="btn btn-ghost" onClick={rescan} disabled={busy}><LineIcon name="refresh" /> Procurar de novo</button>}
          {editable && open && <button type="button" className="btn btn-primary" onClick={finish} disabled={busy}><LineIcon name="check" /> Concluir saída</button>}
          {editable && !open && <button type="button" className="btn btn-ghost" onClick={reopen} disabled={busy}><LineIcon name="undo" /> Reabrir</button>}
          {user?.system_role === 'super_admin' && <RowMenu name={off.person_name} items={[{ label: 'Apagar saída', icon: 'trash', danger: true, onClick: remove }]} />}
        </div>
      </header>

      <div className={s.progress} role="status">
        <div className={s.bar}><span style={{ width: total ? `${(doneN / total) * 100}%` : 0 }} /></div>
        <span>{open
          ? (total ? `${doneN} de ${total} passos feitos` : 'Nenhum passo ainda')
          : `Concluída ${off.finished_by_name ? `por ${off.finished_by_name} ` : ''}em ${when(off.finished_at)}`}</span>
      </div>
      {notice && <p className={s.notice} role="status">{notice}</p>}

      {total === 0 && <p className={s.muted}>O UniFlow não achou nada em nome dessa pessoa. Adicione os passos que forem necessários.</p>}
      {pending.length > 0 && (
        <section className={s.group} aria-label="Falta fazer">
          <h2 className={s.groupTitle}>Falta fazer</h2>
          <ul className={s.steps}>{pending.map(st => <StepRow key={st.id} step={st} off={off} user={user} editable={editable} onChanged={setOff} />)}</ul>
        </section>
      )}
      {editable && open && (
        <form className={s.addStep} onSubmit={addStep}>
          <label className="sr-only" htmlFor={stepId}>Novo passo</label>
          <input id={stepId} value={newStep} onChange={e => setNewStep(e.target.value)} maxLength={160} placeholder="Adicionar passo (ex: recolher o crachá)" />
          <button type="submit" className="btn btn-ghost" disabled={!newStep.trim() || busy}><LineIcon name="plus" /> Adicionar</button>
        </form>
      )}
      {finished.length > 0 && (
        <section className={s.group} aria-label="Feito">
          <h2 className={s.groupTitle}>Feito</h2>
          <ul className={s.steps}>{finished.map(st => <StepRow key={st.id} step={st} off={off} user={user} editable={editable} onChanged={setOff} />)}</ul>
        </section>
      )}
      <p className={s.footnote}>Aberta por {off.created_by_name || '—'} em {when(off.created_at)}.</p>
    </div>
  )
}

// ── Lista ─────────────────────────────────────────────────────────────────
function List({ editable }) {
  const navigate = useNavigate()
  const [status, setStatus] = useUrlState('ver', 'open')
  const [items, setItems] = useState(null)
  const [suggestions, setSuggestions] = useState([])
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null)

  const load = useCallback(async () => {
    try {
      const [list, sug] = await Promise.all([
        api.get('/offboarding', { params: { status } }),
        editable && status === 'open' ? api.get('/offboarding/suggestions').catch(() => ({ data: { items: [] } })) : { data: { items: [] } },
      ])
      setItems(list.data.items); setSuggestions(sug.data.items); setError('')
    } catch (e) { setError(errMsg(e, 'Não foi possível carregar as saídas.')) }
  }, [status, editable])
  useEffect(() => { setItems(null); load() }, [load])
  useLiveRefresh(['offboarding'], load)

  const TABS = [['open', 'Em aberto'], ['done', 'Concluídas'], ['all', 'Todas']]
  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>Saída de pessoa</h1>
          <p className={s.sub}>Quando alguém sai, a lista do que recolher e desligar — nada fica esquecido.</p>
        </div>
        {editable && <button type="button" className="btn btn-primary" onClick={() => setModal({})}><LineIcon name="plus" /> Começar saída</button>}
      </header>

      {suggestions.length > 0 && (
        <section className={s.suggest} aria-label="Chamados na fila Desligamento">
          <h2 className={s.groupTitle}>Na fila Desligamento do GLPI</h2>
          <ul>
            {suggestions.map(t => (
              <li key={t.id}>
                <a href={GLPI_TICKET + t.id} target="_blank" rel="noreferrer" className={s.ticketNo}>#{t.id}</a>
                <span className={s.ticketTitle}>{t.title}</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setModal({ glpi_ticket_id: t.id, title: t.title, person_name: nameFromTicket(t.title) })}>Começar saída</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={s.tabs} role="tablist" aria-label="Situação">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={status === k} className={`${s.tab} ${status === k ? s.tabOn : ''}`} onClick={() => setStatus(k)}>{label}</button>
        ))}
      </div>

      {error && <p role="alert" className={s.error}>{error}</p>}
      {!items && !error && <p className={s.muted}>Carregando…</p>}
      {items && items.length === 0 && (
        <div className={s.emptyBox}>
          <LineIcon name="user" size={26} />
          <p>{status === 'done' ? 'Nenhuma saída concluída ainda.' : editable ? 'Nenhuma saída em aberto. Use "Começar saída" quando alguém for desligado.' : 'Nenhuma saída em aberto.'}</p>
        </div>
      )}
      {items && items.length > 0 && (
        <ul className={s.list}>
          {items.map(o => {
            const pct = o.total ? Math.round((o.done / o.total) * 100) : 0
            return (
              <li key={o.id}>
                <button type="button" className={s.row} onClick={() => navigate(`/time/saida/${o.id}`)}>
                  <span className={s.rowMain}>
                    <span className={s.rowName}>{o.person_name}</span>
                    <span className={s.rowMeta}>{o.person_email || 'Sem e-mail'} · {lastDayText(o.last_day)}</span>
                  </span>
                  <span className={s.rowProgress}>
                    {o.status === 'done'
                      ? <span className={s.doneTag}><LineIcon name="check" size={14} /> Concluída</span>
                      : <><span className={s.miniBar}><span style={{ width: `${pct}%` }} /></span><span>{o.done} de {o.total}</span></>}
                  </span>
                  <LineIcon name="chevronRight" />
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {modal && <StartModal initial={modal.glpi_ticket_id ? modal : null} onClose={() => setModal(null)} onSaved={d => { setModal(null); navigate(`/time/saida/${d.id}`) }} />}
    </div>
  )
}

export default function OffboardingPage() {
  const { id } = useParams()
  const { user } = useAuthStore()
  const editable = canEditModule(user, 'team')
  return id ? <Detail id={id} user={user} editable={editable} /> : <List editable={editable} />
}
