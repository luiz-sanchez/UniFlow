import { useState, useEffect, useMemo, useCallback } from 'react'
import api from '../services/api'
import { useAuthStore } from '../store/authStore'
import { canEdit as canEditModule } from '../utils/permissions'
import { useLiveRefresh } from '../hooks/useLiveRefresh'
import { useUrlState } from '../hooks/useUrlState'
import { todayLocalISO } from '../utils/formatDuration'
import { alertDialog } from '../store/dialogStore'
import LineIcon from '../components/common/LineIcon'
import s from './AssetLifePage.module.css'

// Inventário → Vida útil: quando trocar cada modelo de equipamento e quanto custa —
// para planejar a verba. Ano de compra por modelo (compras em lote); Chromebooks do
// Google usam o fim do suporte. O servidor agrupa; aqui se calcula painel e anos.
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const brl = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function addMonths(iso, m) {
  const [y, mo, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, mo - 1 + m, d))
  return dt.toISOString().slice(0, 10)
}
function statusOf(date, today, soon) {
  if (!date) return 'unknown'
  if (date < today) return 'passed'
  if (date <= soon) return 'soon'
  return 'ok'
}
function endLabel(item) {
  if (item.automatic) {
    const dated = item.ends.filter(e => e.date)
    if (!dated.length) return 'Sem data do Google'
    const [y, m] = dated[0].date.split('-')
    return `${MONTHS[+m - 1]}/${y}${dated.length > 1 ? ` (+${dated.length - 1})` : ''}`
  }
  return item.ends[0].date ? item.ends[0].date.slice(0, 4) : '—'
}

function Row({ item, types, editable, today, soon, onSaved }) {
  const [f, setF] = useState({})
  useEffect(() => {
    setF({ type: item.type, acquired_year: item.acquired_year ?? '', life_years: item.life_years ?? '', unit_cost: item.unit_cost ?? '' })
  }, [item])
  const [saving, setSaving] = useState(false)
  const save = async patch => {
    const next = { ...f, ...patch }
    setF(next)
    const same = next.type === item.type && String(next.acquired_year) === String(item.acquired_year ?? '')
      && String(next.life_years) === String(item.life_years ?? '') && String(next.unit_cost) === String(item.unit_cost ?? '')
    if (same) return
    setSaving(true)
    try {
      await api.put('/asset-life/model', { key: item.key, ...next, unit_cost: String(next.unit_cost).replace(',', '.') })
      onSaved()
    } catch (e) {
      alertDialog(e.response?.data?.error || 'Não foi possível salvar.', { danger: true })
      setF({ type: item.type, acquired_year: item.acquired_year ?? '', life_years: item.life_years ?? '', unit_cost: item.unit_cost ?? '' })
    }
    setSaving(false)
  }
  const worst = item.ends.reduce((w, e) => {
    const st = statusOf(e.date, today, soon)
    const rank = { passed: 3, soon: 2, unknown: 1, ok: 0 }
    return rank[st] > rank[w] ? st : w
  }, 'ok')
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }))
  const blur = () => save({})
  const label = `${item.model} (${item.sourceLabel})`

  return (
    <tr className={saving ? s.saving : undefined}>
      <td data-label="Modelo" className={s.model}>
        <span className={s.modelName}>{item.model}</span>
        <span className={s.modelSrc}>{item.sourceLabel}{item.places.length > 0 && ` · ${item.places.join(', ')}`}</span>
      </td>
      <td data-label="Qtd." className={s.num}>{item.count}</td>
      <td data-label="Tipo">
        {editable
          ? <select aria-label={`Tipo de ${label}`} value={f.type || ''} onChange={e => save({ type: e.target.value })}>
              {Object.entries(types).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
            </select>
          : types[item.type]?.label}
      </td>
      <td data-label="Compra">
        {item.automatic ? <span className={s.auto} title="A data de troca vem do fim do suporte informado pelo Google">Google</span>
          : editable ? <input className={s.small} aria-label={`Ano de compra de ${label}`} inputMode="numeric" maxLength={4} placeholder="ano"
              value={f.acquired_year ?? ''} onChange={set('acquired_year')} onBlur={blur} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
          : (item.acquired_year || '—')}
      </td>
      <td data-label="Vida útil">
        {item.automatic ? <span className={s.muted}>—</span>
          : editable ? <span className={s.years}><input className={s.tiny} aria-label={`Vida útil em anos de ${label}`} inputMode="numeric" maxLength={2}
              placeholder={String(item.life_default)} value={f.life_years ?? ''} onChange={set('life_years')} onBlur={blur}
              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} /> anos</span>
          : `${item.life_years || item.life_default} anos`}
      </td>
      <td data-label="Trocar em" className={s.endCell}>
        <span className={`${s.end} ${s[worst]}`}>
          {worst === 'passed' && <LineIcon name="alert" size={13} />}
          {endLabel(item)}
        </span>
      </td>
      <td data-label="Custo por unidade" className={s.num}>
        {editable ? <input className={s.cost} aria-label={`Custo de reposição por unidade de ${label}`} inputMode="decimal" placeholder="R$"
            value={f.unit_cost ?? ''} onChange={set('unit_cost')} onBlur={blur} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
          : (item.unit_cost != null ? brl(item.unit_cost) : '—')}
      </td>
    </tr>
  )
}

export default function AssetLifePage() {
  const { user } = useAuthStore()
  const editable = canEditModule(user, 'inventory')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useUrlState('ver', '')

  const load = useCallback(async () => {
    try { setData((await api.get('/asset-life')).data); setError('') }
    catch (e) { setError(e.response?.data?.error || 'Não foi possível carregar a vida útil.') }
  }, [])
  useEffect(() => { load() }, [load])
  useLiveRefresh(['asset-life', 'chromebooks', 'printers', 'inventory', 'equipment-inventory'], load)

  const today = todayLocalISO()
  const soon = addMonths(today, 12)

  const calc = useMemo(() => {
    const k = { passed: { n: 0, cost: 0, noCost: 0 }, soon: { n: 0, cost: 0, noCost: 0 }, unknown: { n: 0, models: 0 } }
    const years = {}
    for (const it of data?.items || []) {
      let unknownHere = 0
      for (const e of it.ends) {
        const st = statusOf(e.date, today, soon)
        if (st === 'unknown') { unknownHere += e.n; continue }
        if (st === 'passed' || st === 'soon') {
          k[st].n += e.n
          if (it.unit_cost != null) k[st].cost += e.n * it.unit_cost; else k[st].noCost += e.n
        }
        const y = st === 'passed' ? 'passed' : e.date.slice(0, 4)
        years[y] ||= { n: 0, cost: 0, noCost: 0 }
        years[y].n += e.n
        if (it.unit_cost != null) years[y].cost += e.n * it.unit_cost; else years[y].noCost += e.n
      }
      if (unknownHere) { k.unknown.n += unknownHere; k.unknown.models++ }
    }
    const yearRows = Object.entries(years).sort(([a], [b]) => (a === 'passed' ? -1 : b === 'passed' ? 1 : a.localeCompare(b)))
    return { k, yearRows }
  }, [data, today, soon])

  const shown = useMemo(() => (data?.items || []).filter(it => {
    if (!filter) return true
    const sts = it.ends.map(e => statusOf(e.date, today, soon))
    if (filter === 'vencidos') return sts.includes('passed')
    if (filter === '12meses') return sts.includes('soon')
    if (filter === 'sem-data') return sts.includes('unknown')
    return true
  }), [data, filter, today, soon])

  const exportXlsx = async () => {
    const { downloadXlsx } = await import('../utils/xlsxExport')
    await downloadXlsx({
      fileName: 'Vida util dos equipamentos', title: 'Vida útil dos equipamentos', author: user?.name,
      subtitle: `${plural(data.items.length, 'modelo', 'modelos')} · gerado em ${today.split('-').reverse().join('/')}`,
      sheets: [
        { name: 'Modelos', columns: [
          { header: 'Modelo', key: 'model', width: 38 }, { header: 'Origem', key: 'source', width: 28 }, { header: 'Qtd.', key: 'count', width: 8 },
          { header: 'Tipo', key: 'type', width: 20 }, { header: 'Ano de compra', key: 'year', width: 14 }, { header: 'Vida útil (anos)', key: 'life', width: 14 },
          { header: 'Trocar em', key: 'end', width: 14 }, { header: 'Custo por unidade (R$)', key: 'cost', width: 18 }, { header: 'Custo total (R$)', key: 'total', width: 16 },
        ], rows: data.items.map(it => ({
          model: it.model, source: it.sourceLabel, count: it.count, type: data.types[it.type]?.label || it.type,
          year: it.automatic ? 'Google' : (it.acquired_year || ''), life: it.automatic ? '' : (it.life_years || it.life_default),
          end: endLabel(it), cost: it.unit_cost ?? '', total: it.unit_cost != null ? it.unit_cost * it.count : '',
        })) },
        { name: 'Troca por ano', columns: [
          { header: 'Ano', key: 'y', width: 16 }, { header: 'Aparelhos', key: 'n', width: 12 }, { header: 'Custo estimado (R$)', key: 'cost', width: 20 }, { header: 'Sem custo informado', key: 'nc', width: 20 },
        ], rows: calc.yearRows.map(([y, v]) => ({ y: y === 'passed' ? 'Já passou' : y, n: v.n, cost: v.cost, nc: v.noCost })) },
      ],
    })
  }

  const KPI = ({ id, label, value, sub, tone }) => (
    <button type="button" className={`${s.kpi} ${filter === id ? s.kpiOn : ''}`} aria-pressed={filter === id} onClick={() => setFilter(filter === id ? '' : id)}>
      <span className={s.kpiLabel}>{label}</span>
      <span className={`${s.kpiValue} ${tone ? s[tone] : ''}`}>{value}</span>
      <span className={s.kpiSub}>{sub}</span>
    </button>
  )
  const costSub = v => v.n === 0 ? 'nenhum aparelho' : v.cost ? `${brl(v.cost)}${v.noCost ? ` + ${v.noCost} sem custo` : ''}` : 'informe o custo para somar'

  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>Vida útil</h1>
          <p className={s.sub}>Quando trocar cada modelo de equipamento — e quanto vai custar.</p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={exportXlsx} disabled={!data?.items.length}><LineIcon name="sheet" /> Excel</button>
      </header>

      {error && <p role="alert" className={s.error}>{error}</p>}
      {!data && !error && <p className={s.muted}>Carregando…</p>}

      {data && (
        <>
          <div className={s.kpis}>
            <KPI id="vencidos" label="Já passou da vida útil" value={calc.k.passed.n} sub={costSub(calc.k.passed)} tone="passed" />
            <KPI id="12meses" label="Vence nos próximos 12 meses" value={calc.k.soon.n} sub={costSub(calc.k.soon)} tone="soon" />
            <KPI id="sem-data" label="Sem ano de compra" value={calc.k.unknown.n} sub={calc.k.unknown.n ? `em ${plural(calc.k.unknown.models, 'modelo', 'modelos')} — preencha abaixo` : 'tudo preenchido'} />
          </div>

          {calc.yearRows.length > 0 && (
            <section className={s.yearsBox} aria-label="Troca por ano">
              <h2 className={s.h2}>Troca por ano</h2>
              <table className={s.yearTable}>
                <thead><tr><th scope="col">Ano</th><th scope="col" className={s.num}>Aparelhos</th><th scope="col" className={s.num}>Custo estimado</th></tr></thead>
                <tbody>
                  {calc.yearRows.map(([y, v]) => (
                    <tr key={y} className={y === 'passed' ? s.rowPassed : undefined}>
                      <td>{y === 'passed' ? 'Já passou' : y}</td>
                      <td className={s.num}>{v.n}</td>
                      <td className={s.num}>{v.cost ? brl(v.cost) : '—'}{v.noCost > 0 && <span className={s.noCost}> + {v.noCost} sem custo</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className={s.modelsBox} aria-label="Modelos">
            <div className={s.modelsHead}>
              <h2 className={s.h2}>Modelos</h2>
              {filter && <span className={s.count} role="status">{shown.length} de {data.items.length} · <button type="button" className={s.linkBtn} onClick={() => setFilter('')}>mostrar todos</button></span>}
            </div>
            {editable && <p className={s.lead}>Preencha o ano de compra de cada modelo. A vida útil vem do tipo (o número cinza); mude se quiser. Salva sozinho ao sair do campo.</p>}
            {data.items.length === 0 ? <p className={s.muted}>Nenhum equipamento cadastrado nos controles do UniFlow.</p> : (
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th scope="col">Modelo</th><th scope="col" className={s.num}>Qtd.</th><th scope="col">Tipo</th><th scope="col">Compra</th>
                      <th scope="col">Vida útil</th><th scope="col">Trocar em</th><th scope="col" className={s.num}>Custo por unidade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(it => <Row key={it.key} item={it} types={data.types} editable={editable} today={today} soon={soon} onSaved={load} />)}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
