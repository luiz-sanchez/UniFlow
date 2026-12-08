import { useState, useEffect, useId } from 'react'
import api from '../../services/api'
import Modal from '../common/Modal'
import LineIcon from '../common/LineIcon'
import { todayLocalISO, parseDbTimestamp } from '../../utils/formatDuration'
import s from './ReportPhishingModal.module.css'

// "Reportar e-mail suspeito" (menu da conta) — para todo mundo. A TI responde em
// Gestão → Segurança e a resposta volta no sininho e aqui em "Seus reportes".
const VERDICT = {
  novo: { label: 'A TI ainda vai olhar', tone: 'wait' },
  golpe: { label: 'É golpe', tone: 'bad' },
  seguro: { label: 'É seguro', tone: 'ok' },
  simulacao: { label: 'Era uma simulação da TI', tone: 'info' },
}
const when = v => {
  const d = parseDbTimestamp(v)
  return d ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : ''
}

export default function ReportPhishingModal({ onClose, startOnList = false }) {
  const id = useId()
  const [view, setView] = useState(startOnList ? 'list' : 'form')
  const [f, setF] = useState({ sender: '', subject: '', received_on: todayLocalISO(), description: '' })
  const [mine, setMine] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))

  const loadMine = () => api.get('/phishing-reports/mine').then(r => setMine(r.data || [])).catch(() => setMine([]))
  useEffect(() => { loadMine() }, [])

  const send = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    try {
      await api.post('/phishing-reports', f)
      setSent(true)
      loadMine()
    } catch (err) {
      setError(err.response?.data?.error || 'Não foi possível enviar. Tente de novo.')
    } finally { setSaving(false) }
  }

  return (
    <Modal title="Reportar e-mail suspeito" onClose={onClose} width={540}>
      <div className={s.switch} role="tablist" aria-label="Ver">
        <button type="button" role="tab" aria-selected={view === 'form'} className={view === 'form' ? s.on : ''} onClick={() => setView('form')}>Reportar</button>
        <button type="button" role="tab" aria-selected={view === 'list'} className={view === 'list' ? s.on : ''} onClick={() => setView('list')}>
          Seus reportes{mine?.length ? ` (${mine.length})` : ''}
        </button>
      </div>

      {view === 'form' && (sent ? (
        <div className={s.done} role="status">
          <LineIcon name="check" size={28} />
          <p><strong>Recebido. Obrigado!</strong></p>
          <p>A TI vai olhar e você recebe a resposta no sininho. Enquanto isso, não clique em links nem responda o e-mail.</p>
          <div className={s.doneActions}>
            <button type="button" className="btn btn-ghost" onClick={() => { setSent(false); setF({ sender: '', subject: '', received_on: todayLocalISO(), description: '' }) }}>Reportar outro</button>
            <button type="button" className="btn btn-primary" onClick={onClose}>Fechar</button>
          </div>
        </div>
      ) : (
        <form onSubmit={send}>
          <p className={s.lead}>Recebeu um e-mail estranho (pedindo senha, Pix, clique urgente)? Não clique em nada e conte para a TI aqui.</p>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-from`}>Quem mandou</label>
            <input id={`${id}-from`} autoFocus value={f.sender} onChange={set('sender')} maxLength={200} placeholder="Ex: suporte@banco-seguro.com" />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-subj`}>Assunto</label>
            <input id={`${id}-subj`} value={f.subject} onChange={set('subject')} maxLength={300} placeholder="Ex: Sua senha expira hoje" />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-day`}>Quando chegou</label>
            <input id={`${id}-day`} type="date" value={f.received_on} max={todayLocalISO()} onChange={set('received_on')} />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-desc`}>O que achou estranho (opcional)</label>
            <textarea id={`${id}-desc`} rows={3} value={f.description} onChange={set('description')} maxLength={2000} placeholder="Ex: pede para confirmar a senha num link" />
          </div>
          <p className={s.tip}><LineIcon name="lightbulb" size={14} /><span>No Gmail, use também <em>⋮ → Denunciar phishing</em>: o Google aprende e a TI recebe o alerta.</span></p>
          {error && <p role="alert" className={s.error}>{error}</p>}
          <div className={s.actions}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={saving || (!f.sender.trim() && !f.subject.trim())}>{saving ? 'Enviando…' : 'Enviar para a TI'}</button>
          </div>
        </form>
      ))}

      {view === 'list' && (mine === null ? <p className={s.muted}>Carregando…</p> : mine.length === 0 ? (
        <p className={s.muted}>Você ainda não reportou nenhum e-mail.</p>
      ) : (
        <ul className={s.list}>
          {mine.map(r => {
            const v = VERDICT[r.status] || VERDICT.novo
            return (
              <li key={r.id}>
                <div className={s.itemHead}>
                  <span className={s.itemTitle}>{r.subject || r.sender}</span>
                  <span className={`${s.tag} ${s[v.tone]}`}>{v.label}</span>
                </div>
                <span className={s.meta}>{r.subject && r.sender ? `${r.sender} · ` : ''}reportado em {when(r.created_at)}</span>
                {r.answer && <p className={s.answer}>{r.answer}</p>}
              </li>
            )
          })}
        </ul>
      ))}
    </Modal>
  )
}
