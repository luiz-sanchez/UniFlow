import { useState, useEffect, useMemo, useCallback, useId } from 'react'
import api from '../services/api'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useUrlState } from '../hooks/useUrlState'
import { confirmDialog, alertDialog } from '../store/dialogStore'
import Modal from '../components/common/Modal'
import LineIcon from '../components/common/LineIcon'
import RowMenu from '../components/common/RowMenu'
import { safeHref } from '../utils/safeHref'
import {
  APP_CATEGORIES, APP_STATUS, APP_AUDIENCE, APP_COST, PRIVACY_QUESTIONS, ANSWER_LABEL, privacyFlags, hostOf,
} from '../utils/appCatalog'
import s from './AppCatalogPage.module.css'

// Gestão → Apps aprovados: catálogo dos apps/sites que podem ser usados com alunos,
// com a análise de privacidade de cada um. Todo mundo consulta e pede análise; quem
// tem Apps "editar" analisa e decide.
const brDate = d => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
const errMsg = (e, fb) => e.response?.data?.error || fb
const norm = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const audienceText = a => (a ? a.split(',').map(x => APP_AUDIENCE[x] || x).join(', ') : '')
const VIEWS = [['', 'Todos'], ['aprovado', 'Aprovados'], ['restricoes', 'Com restrições'], ['analise', 'Em análise'], ['nao_aprovado', 'Não aprovados']]

function StatusTag({ status }) {
  const st = APP_STATUS[status] || APP_STATUS.analise
  return <span className={`${s.tag} ${s[st.tone]}`}>{st.label}</span>
}

// ── Detalhe: o que foi decidido e a análise de privacidade ──────────────────
function DetailModal({ app, canEdit, today, onClose, onEdit }) {
  const { flags, unknown } = privacyFlags(app.privacy)
  const href = safeHref(app.url)
  const overdue = app.status !== 'analise' && app.review_due && app.review_due < today
  return (
    <Modal title={app.name} onClose={onClose} width={620}>
      <div className={s.detailHead}>
        <StatusTag status={app.status} />
        {href && <a href={href} target="_blank" rel="noopener noreferrer" className={s.extLink}><LineIcon name="link" /> {hostOf(app.url) || 'Abrir o site'}</a>}
      </div>
      {app.description && <p className={s.modalLead}>{app.description}</p>}
      {app.restrictions && (
        <div className={`${s.callout} ${app.status === 'nao_aprovado' ? s.calloutBad : s.calloutWarn}`}>
          <strong>{app.status === 'nao_aprovado' ? 'Por que não foi aprovado' : 'Como pode ser usado'}</strong>
          <p>{app.restrictions}</p>
        </div>
      )}
      <dl className={s.facts}>
        <div><dt>Categoria</dt><dd>{APP_CATEGORIES[app.category] || 'Outro'}</dd></div>
        {app.audience && <div><dt>Para quem</dt><dd>{audienceText(app.audience)}</dd></div>}
        {app.min_age != null && <div><dt>Idade mínima</dt><dd>{app.min_age} anos</dd></div>}
        {app.cost && <div><dt>Custo</dt><dd>{APP_COST[app.cost]}</dd></div>}
        {app.reviewed_at && <div><dt>Analisado</dt><dd>{brDate(app.reviewed_at)}{app.reviewed_by_name ? ` por ${app.reviewed_by_name}` : ''}</dd></div>}
        {app.review_due && app.status !== 'analise' && (
          <div><dt>Revisar em</dt><dd className={overdue ? s.badText : ''}>{brDate(app.review_due)}{overdue ? ' (venceu)' : ''}</dd></div>
        )}
        {app.request_purpose && <div><dt>Pedido</dt><dd>{app.requested_by_name ? `${app.requested_by_name}: ` : ''}"{app.request_purpose}"{app.request_audience ? ` — ${app.request_audience}` : ''}</dd></div>}
      </dl>

      <h3 className={s.h3}>Análise de privacidade</h3>
      {flags.length > 0 && (
        <ul className={s.flagList}>
          {flags.map(f => <li key={f.key} className={s[`flag_${f.level}`]}><LineIcon name="alert" size={14} /> {f.text}</li>)}
        </ul>
      )}
      <ul className={s.answers}>
        {PRIVACY_QUESTIONS.map(p => {
          const a = app.privacy?.[p.key]
          const risky = a === p.risk
          return (
            <li key={p.key}>
              <span>{p.q}</span>
              <span className={`${s.answer} ${risky ? s[`a_${p.level}`] : !a || a === 'nao_sei' ? s.a_unknown : s.a_ok}`}>{a ? ANSWER_LABEL[a] : 'Sem resposta'}</span>
            </li>
          )
        })}
      </ul>
      {unknown > 0 && <p className={s.hint}>{unknown === 1 ? '1 pergunta ficou sem resposta.' : `${unknown} perguntas ficaram sem resposta.`}</p>}
      <div className={s.modalActions}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Fechar</button>
        {canEdit && <button type="button" className="btn btn-primary" onClick={onEdit}><LineIcon name="edit" /> {app.status === 'analise' ? 'Analisar' : 'Editar análise'}</button>}
      </div>
    </Modal>
  )
}

// ── Cadastro / análise (só quem edita) ──────────────────────────────────────
function EditModal({ app, onClose, onSaved }) {
  const id = useId()
  const [f, setF] = useState(() => ({
    name: app?.name || '', url: app?.url || '', category: app?.category || 'ensino', cost: app?.cost || '',
    audience: app?.audience ? app.audience.split(',') : [], min_age: app?.min_age ?? '', description: app?.description || '',
    privacy: { ...(app?.privacy || {}) }, status: app?.status || 'analise', restrictions: app?.restrictions || '',
    review_due: app?.review_due || '',
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const toggleAudience = k => setF(p => ({ ...p, audience: p.audience.includes(k) ? p.audience.filter(x => x !== k) : [...p.audience, k] }))
  const setAnswer = (k, v) => setF(p => ({ ...p, privacy: { ...p.privacy, [k]: v } }))
  const { flags } = privacyFlags(f.privacy)
  const save = async e => {
    e.preventDefault()
    setSaving(true); setError('')
    const body = { ...f, audience: f.audience, min_age: f.min_age === '' ? null : Number(f.min_age), cost: f.cost || null, review_due: f.review_due || null }
    try {
      if (app) await api.put(`/app-catalog/${app.id}`, body)
      else await api.post('/app-catalog', body)
      onSaved()
    } catch (err) { setError(errMsg(err, 'Não foi possível salvar.')); setSaving(false) }
  }
  return (
    <Modal title={app ? (app.status === 'analise' ? `Analisar ${app.name}` : `Editar ${app.name}`) : 'Novo app no catálogo'} onClose={onClose} width={680}>
      <form onSubmit={save}>
        {app?.request_purpose && (
          <p className={s.modalLead}><strong>{app.requested_by_name || 'Alguém'}</strong> pediu: "{app.request_purpose}"{app.request_audience ? ` — ${app.request_audience}` : ''}</p>
        )}
        <div className={s.formRow}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-n`}>Nome do app</label>
            <input id={`${id}-n`} autoFocus={!app} value={f.name} onChange={set('name')} maxLength={120} placeholder="Ex: Kahoot!" />
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-u`}>Site</label>
            <input id={`${id}-u`} value={f.url} onChange={set('url')} maxLength={500} placeholder="https://…" inputMode="url" />
          </div>
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-d`}>Para que serve (opcional)</label>
          <input id={`${id}-d`} value={f.description} onChange={set('description')} maxLength={600} placeholder="Ex: Quiz em tempo real para revisar a matéria" />
        </div>
        <div className={s.formRow3}>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-c`}>Categoria</label>
            <select id={`${id}-c`} value={f.category} onChange={set('category')}>{Object.entries(APP_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-$`}>Custo</label>
            <select id={`${id}-$`} value={f.cost} onChange={set('cost')}>
              <option value="">Não sei</option>
              {Object.entries(APP_COST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="label" htmlFor={`${id}-age`}>Idade mínima</label>
            <input id={`${id}-age`} type="number" min={0} max={21} value={f.min_age} onChange={set('min_age')} placeholder="Ex: 13" />
          </div>
        </div>
        <fieldset className={s.checks}>
          <legend className="label">Para quem</legend>
          {Object.entries(APP_AUDIENCE).map(([k, v]) => (
            <label key={k} className={s.check}><input type="checkbox" checked={f.audience.includes(k)} onChange={() => toggleAudience(k)} /> {v}</label>
          ))}
        </fieldset>

        <h3 className={s.h3}>Análise de privacidade</h3>
        <p className={s.hint}>Responda pelo que diz a política de privacidade e os termos de uso do app. Na dúvida, "Não sei".</p>
        <div className={s.questions}>
          {PRIVACY_QUESTIONS.map(p => (
            <fieldset key={p.key} className={s.question}>
              <legend>{p.q}</legend>
              <div className={s.seg} role="radiogroup">
                {Object.entries(ANSWER_LABEL).map(([v, label]) => {
                  const on = f.privacy[p.key] === v
                  return (
                    <label key={v} className={`${s.segOpt} ${on ? (v === p.risk ? s[`segRisk_${p.level}`] : s.segOn) : ''}`}>
                      <input type="radio" name={`${id}-${p.key}`} value={v} checked={on} onChange={() => setAnswer(p.key, v)} />{label}
                    </label>
                  )
                })}
              </div>
            </fieldset>
          ))}
        </div>
        {flags.length > 0 && (
          <ul className={s.flagList}>
            {flags.map(fl => <li key={fl.key} className={s[`flag_${fl.level}`]}><LineIcon name="alert" size={14} /> {fl.text}</li>)}
          </ul>
        )}

        <fieldset className={s.choices}>
          <legend className="label">Decisão</legend>
          {Object.entries(APP_STATUS).map(([k, st]) => (
            <label key={k} className={`${s.choice} ${f.status === k ? `${s.choiceOn} ${s[`c_${st.tone}`]}` : ''}`}>
              <input type="radio" name={`${id}-st`} value={k} checked={f.status === k} onChange={set('status')} />
              <span className={s.choiceLabel}>{st.label}</span>
            </label>
          ))}
        </fieldset>
        {(f.status === 'restricoes' || f.status === 'nao_aprovado') && (
          <div className="form-group">
            <label className="label" htmlFor={`${id}-r`}>{f.status === 'restricoes' ? 'Como pode ser usado (a restrição)' : 'Por que não foi aprovado'}</label>
            <textarea id={`${id}-r`} rows={3} value={f.restrictions} onChange={set('restrictions')} maxLength={1000}
              placeholder={f.status === 'restricoes' ? 'Ex: Só com a conta da escola; alunos entram com apelido, sem nome completo.' : 'Ex: Vende os dados para propaganda. Alternativa aprovada: Google Forms.'} />
          </div>
        )}
        {f.status !== 'analise' && (
          <div className="form-group">
            <label className="label" htmlFor={`${id}-rev`}>Revisar a análise em</label>
            <input id={`${id}-rev`} type="date" value={f.review_due} onChange={set('review_due')} />
            <p className={s.hint}>Vazio = daqui a 1 ano. Termos de uso mudam; a revisão vencida aparece no painel.</p>
          </div>
        )}
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !f.name.trim()}>{saving ? 'Salvando…' : app ? 'Salvar análise' : 'Cadastrar app'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Pedido de análise (qualquer pessoa; também usado no Portal do Professor) ─
export function RequestAppModal({ onClose, onSent, onOpenExisting }) {
  const id = useId()
  const [f, setF] = useState({ name: '', url: '', purpose: '', audience: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [existing, setExisting] = useState(null)
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const send = async e => {
    e.preventDefault()
    setSaving(true); setError(''); setExisting(null)
    try {
      await api.post('/app-catalog/requests', f)
      onSent()
    } catch (err) {
      setError(errMsg(err, 'Não foi possível enviar o pedido.'))
      if (err.response?.status === 409 && err.response?.data?.id) setExisting(err.response.data.id)
      setSaving(false)
    }
  }
  return (
    <Modal title="Pedir análise de um app" onClose={onClose} width={540}>
      <form onSubmit={send}>
        <p className={s.modalLead}>A TI confere a privacidade e os termos de uso e responde no catálogo. Até lá, não use o app com alunos.</p>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-n`}>Nome do app ou site</label>
          <input id={`${id}-n`} autoFocus value={f.name} onChange={set('name')} maxLength={120} placeholder="Ex: Canva para Educação" />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-u`}>Endereço (opcional)</label>
          <input id={`${id}-u`} value={f.url} onChange={set('url')} maxLength={500} placeholder="https://…" inputMode="url" />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-p`}>Para que vai usar</label>
          <textarea id={`${id}-p`} rows={3} value={f.purpose} onChange={set('purpose')} maxLength={600} placeholder="Ex: Montar cartazes com a turma na aula de Artes" />
        </div>
        <div className="form-group">
          <label className="label" htmlFor={`${id}-a`}>Com quem (opcional)</label>
          <input id={`${id}-a`} value={f.audience} onChange={set('audience')} maxLength={160} placeholder="Ex: 8º ano, só o professor, coordenação" />
        </div>
        {error && (
          <p role="alert" className={s.error}>
            {error}{existing && onOpenExisting && <> <button type="button" className={s.linkBtn} onClick={() => onOpenExisting(existing)}>Ver no catálogo</button></>}
          </p>
        )}
        <div className={s.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !f.name.trim() || !f.purpose.trim()}>{saving ? 'Enviando…' : 'Enviar pedido'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Página ──────────────────────────────────────────────────────────────────
export default function AppCatalogPage() {
  const [view, setView] = useUrlState('ver', '')
  const [category, setCategory] = useUrlState('categoria', '')
  const [openId, setOpenId] = useUrlState('app', '')
  const [query, setQuery] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null)
  const [sent, setSent] = useState(false)

  const load = useCallback(async () => {
    try { setData((await api.get('/app-catalog')).data); setError('') }
    catch (e) { setError(errMsg(e, 'Não foi possível carregar o catálogo.')) }
  }, [])
  useEffect(() => { load() }, [load])
  useLiveRefresh(['app-catalog'], load)

  const items = data?.items || []
  const today = data?.today || ''
  const canEdit = !!data?.canEdit
  const overdue = a => a.status !== 'analise' && a.review_due && a.review_due < today
  const kpi = useMemo(() => ({
    approved: items.filter(a => a.status === 'aprovado' || a.status === 'restricoes').length,
    pending: items.filter(a => a.status === 'analise').length,
    overdue: items.filter(overdue).length,
  }), [items, today]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const q = norm(query.trim())
    return items.filter(a => {
      if (view === 'vencida') { if (!overdue(a)) return false } else if (view && a.status !== view) return false
      if (category && (a.category || 'outro') !== category) return false
      if (q && !norm(`${a.name} ${a.description || ''} ${a.url || ''}`).includes(q)) return false
      return true
    }).sort((x, y) => (canEdit ? (y.status === 'analise') - (x.status === 'analise') : 0))
  }, [items, view, category, query, today, canEdit]) // eslint-disable-line react-hooks/exhaustive-deps

  const opened = openId ? items.find(a => a.id === openId) : null
  const remove = async a => {
    if (!(await confirmDialog(`Tirar "${a.name}" do catálogo?`, { title: 'Excluir app', confirmLabel: 'Excluir' }))) return
    try { await api.delete(`/app-catalog/${a.id}`); load() } catch (e) { alertDialog(errMsg(e, 'Não foi possível excluir.'), { danger: true }) }
  }

  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>Apps aprovados</h1>
          <p className={s.sub}>Quais apps e sites podem ser usados com os alunos, e com que cuidado.</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={canEdit ? 'btn btn-ghost' : 'btn btn-primary'} onClick={() => { setSent(false); setModal({ kind: 'request' }) }}><LineIcon name="send" /> Pedir análise</button>
          {canEdit && <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'edit' })}><LineIcon name="plus" /> Novo app</button>}
        </div>
      </header>

      {sent && <p role="status" className={s.okMsg}><LineIcon name="check" /> Pedido enviado. A TI vai analisar e a resposta aparece aqui no catálogo.</p>}
      {error && <p role="alert" className={s.error}>{error}</p>}
      {!data && !error && <p className={s.mutedText}>Carregando…</p>}

      {data && (
        <>
          <div className={s.kpis}>
            <button type="button" className={s.kpi} onClick={() => setView('aprovado')}>
              <span className={s.kpiLabel}>Aprovados</span><span className={`${s.kpiValue} ${s.okText}`}>{kpi.approved}</span>
              <span className={s.kpiSub}>podem ser usados (alguns com restrições)</span>
            </button>
            <button type="button" className={s.kpi} onClick={() => setView('analise')}>
              <span className={s.kpiLabel}>Em análise</span><span className={`${s.kpiValue} ${kpi.pending ? s.warnText : ''}`}>{kpi.pending}</span>
              <span className={s.kpiSub}>{kpi.pending ? 'esperando a TI decidir' : 'nenhum pedido esperando'}</span>
            </button>
            <button type="button" className={s.kpi} onClick={() => setView('vencida')}>
              <span className={s.kpiLabel}>Revisão vencida</span><span className={`${s.kpiValue} ${kpi.overdue ? s.badText : ''}`}>{kpi.overdue}</span>
              <span className={s.kpiSub}>{kpi.overdue ? 'análises com mais de 1 ano' : 'todas as análises em dia'}</span>
            </button>
          </div>

          <div className={s.filters}>
            <div className={s.searchBox}>
              <LineIcon name="search" />
              <input type="search" aria-label="Procurar app" placeholder="Procurar app…" value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            <select aria-label="Situação" value={view} onChange={e => setView(e.target.value)}>
              {VIEWS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="vencida">Revisão vencida</option>
            </select>
            <select aria-label="Categoria" value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">Todas as categorias</option>
              {Object.entries(APP_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <span className={s.count} role="status">{list.length === 1 ? '1 app' : `${list.length} apps`}</span>
          </div>

          {list.length === 0 ? (
            <div className={s.emptyBox}>
              <LineIcon name="search" size={26} />
              <p>{query || view || category ? 'Nenhum app com esses filtros. Não achou o que precisa? Use "Pedir análise".' : 'O catálogo está vazio. Use "Novo app" para cadastrar o primeiro.'}</p>
            </div>
          ) : (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr>
                  <th scope="col">App</th><th scope="col">Para quem</th><th scope="col">Situação</th><th scope="col">Revisão</th>
                  <th scope="col"><span className="sr-only">Ações</span></th>
                </tr></thead>
                <tbody>
                  {list.map(a => {
                    const { flags, bad } = privacyFlags(a.privacy)
                    const host = hostOf(a.url)
                    return (
                      <tr key={a.id}>
                        <td data-label="App" className={s.main}>
                          <button type="button" className={s.appName} onClick={() => setOpenId(a.id)}>{a.name}</button>
                          <span className={s.details}>
                            {[a.status === 'analise' ? 'Pedido de análise' : (APP_CATEGORIES[a.category] || 'Outro'), host, a.cost && APP_COST[a.cost]].filter(Boolean).join(' · ')}
                          </span>
                          {a.description && <span className={s.details}>{a.description}</span>}
                          {a.status === 'analise' && a.request_purpose && (
                            <span className={s.details}>Pedido{a.requested_by_name ? ` de ${a.requested_by_name}` : ''}: "{a.request_purpose}"</span>
                          )}
                          {a.restrictions && a.status !== 'analise' && <span className={a.status === 'nao_aprovado' ? s.restrBad : s.restr}>{a.restrictions}</span>}
                          {a.status !== 'analise' && bad > 0 && (
                            <span className={s.flagInlineBad}><LineIcon name="alert" size={13} /> {flags.filter(x => x.level === 'bad').map(x => x.text).join(' ')}</span>
                          )}
                        </td>
                        <td data-label="Para quem" className={s.audience}>
                          {audienceText(a.audience) || <span className={s.mutedText}>—</span>}
                          {a.min_age != null && <span className={s.details}>a partir de {a.min_age} anos</span>}
                        </td>
                        <td data-label="Situação"><StatusTag status={a.status} /></td>
                        <td data-label="Revisão" className={s.date}>
                          {a.status === 'analise' ? <span className={s.mutedText}>—</span>
                            : overdue(a) ? <span className={s.badText}>Venceu {brDate(a.review_due)}</span>
                              : brDate(a.review_due) || '—'}
                        </td>
                        <td className={s.rowActions}>
                          {canEdit && a.status === 'analise'
                            ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'edit', app: a })}>Analisar</button>
                            : <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpenId(a.id)}>Ver análise</button>}
                          {canEdit && (
                            <RowMenu name={a.name} items={[
                              a.status !== 'analise' && { label: 'Editar análise', icon: 'edit', onClick: () => setModal({ kind: 'edit', app: a }) },
                              { label: 'Excluir', icon: 'trash', danger: true, onClick: () => remove(a) },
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
          <p className={s.hint}>Aprovado = a TI conferiu a política de privacidade e os termos. Use sempre a conta da escola e nunca coloque nota, laudo ou dado sensível de aluno em app que não seja da escola.</p>
        </>
      )}

      {opened && !modal && (
        <DetailModal app={opened} canEdit={canEdit} today={today} onClose={() => setOpenId('')}
          onEdit={() => { setModal({ kind: 'edit', app: opened }); setOpenId('') }} />
      )}
      {modal?.kind === 'edit' && <EditModal app={modal.app} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }} />}
      {modal?.kind === 'request' && (
        <RequestAppModal onClose={() => setModal(null)} onSent={() => { setModal(null); setSent(true); load() }}
          onOpenExisting={appId => { setModal(null); setOpenId(appId) }} />
      )}
    </div>
  )
}
