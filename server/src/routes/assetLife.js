import { Hono } from 'hono'
import { auth } from '../middleware/auth.js'

// Inventário → Vida útil (módulo `inventory`; o portão do worker.js barra quem não
// tem o módulo e quem só tem "ver" tentando salvar). Junta os aparelhos dos controles
// que já existem, agrupa por MODELO e calcula quando trocar:
//   - Chromebooks do Google Admin: fim do suporte (AUE) de cada aparelho;
//   - equipamentos de empréstimo: o que bate com o Google pelo patrimônio já está lá
//     (não conta duas vezes); o resto usa o ano de compra do modelo;
//   - impressoras e kits Brain: ano de compra do modelo + vida útil.
// Os dados de cada modelo ficam em asset_life_models (chave "<origem>|<modelo>").
const app = new Hono()
app.use('*', auth)

// Vida útil padrão por tipo (anos) — pesquisa com escolas (CoSN/EdTech): Chromebook
// e computador < 5 anos; projetor, câmera e rede passam de 6.
export const ASSET_TYPES = {
  chromebook: { label: 'Chromebook', years: 5 },
  notebook: { label: 'Notebook', years: 5 },
  desktop: { label: 'Computador', years: 5 },
  impressora: { label: 'Impressora', years: 5 },
  projetor: { label: 'Projetor / TV', years: 6 },
  rede: { label: 'Rede (switch, Wi-Fi)', years: 7 },
  kit: { label: 'Kit / acessório', years: 4 },
  outro: { label: 'Outro', years: 5 },
}
const SOURCES = { google: 'Chromebooks (Google Admin)', loan: 'Empréstimo de equipamentos', printer: 'Impressoras', brain: 'Inventário: Brain' }
const squash = v => String(v || '').replace(/\s+/g, ' ').trim()
const thisYear = () => new Date().getUTCFullYear()

function guessType(source, model) {
  if (source === 'google' || /chromebook/i.test(model)) return 'chromebook'
  if (source === 'printer') return 'impressora'
  if (source === 'brain') return 'kit'
  if (/projetor|tv\b|televis/i.test(model)) return 'projetor'
  if (/notebook|laptop/i.test(model)) return 'notebook'
  return 'outro'
}

// GET / — modelos com quantidade, dados salvos e as datas de troca
app.get('/', async c => {
  const db = c.get('db')
  const [cbs, loans, printers, brain, saved] = await Promise.all([
    db.prepare("SELECT model, aue, asset_id FROM chromebooks WHERE COALESCE(status, '') != 'DEPROVISIONED'").all(),
    db.prepare(`SELECT e.equipment_model, e.variant, e.patrimony,
        (SELECT c.aue FROM chromebooks c WHERE e.patrimony IS NOT NULL AND e.patrimony != '' AND c.asset_id = e.patrimony LIMIT 1) AS google_aue
      FROM equipment_inventory e`).all(),
    db.prepare('SELECT model, location FROM printers').all(),
    db.scalar("SELECT COUNT(*) FROM inventory_items WHERE kind = 'brain'"),
    db.prepare('SELECT * FROM asset_life_models').all(),
  ])
  const savedBy = Object.fromEntries(saved.map(r => [r.key, r]))
  const groups = new Map()
  const group = (source, model) => {
    const key = `${source}|${model}`
    if (!groups.has(key)) groups.set(key, { key, source, sourceLabel: SOURCES[source], model, count: 0, places: new Set(), aues: {} })
    return groups.get(key)
  }

  for (const d of cbs) {
    const g = group('google', squash(d.model) || 'Chromebook sem modelo')
    g.count++
    const k = d.aue || ''
    g.aues[k] = (g.aues[k] || 0) + 1
  }
  for (const e of loans) {
    if (e.google_aue) continue // já contado no grupo do Google
    const g = group('loan', squash(`${e.equipment_model} ${e.variant || ''}`))
    g.count++
  }
  for (const p of printers) {
    const g = group('printer', squash(p.model))
    g.count++
    if (p.location) g.places.add(String(p.location).toUpperCase())
  }
  if (brain) group('brain', 'Kit Brain').count = Number(brain)

  const year = thisYear()
  const items = [...groups.values()].map(g => {
    const s = savedBy[g.key] || {}
    const type = ASSET_TYPES[s.type] ? s.type : guessType(g.source, g.model)
    const lifeDefault = ASSET_TYPES[type].years
    const life = s.life_years || lifeDefault
    // ends: [{ date: 'YYYY-MM-DD' | null, n }] — quando cada parte do grupo deve ser trocada
    let ends
    if (g.source === 'google') {
      ends = Object.entries(g.aues).map(([date, n]) => ({ date: date || null, n })).sort((a, b) => String(a.date).localeCompare(String(b.date)))
    } else {
      ends = [{ date: s.acquired_year ? `${s.acquired_year + life}-12-31` : null, n: g.count }]
    }
    return {
      key: g.key, source: g.source, sourceLabel: g.sourceLabel, model: g.model, count: g.count,
      places: [...g.places].sort(), automatic: g.source === 'google',
      type, acquired_year: s.acquired_year || null, life_years: s.life_years || null, life_default: lifeDefault,
      unit_cost: s.unit_cost ?? null, ends,
    }
  }).sort((a, b) => a.sourceLabel.localeCompare(b.sourceLabel, 'pt-BR') || b.count - a.count || a.model.localeCompare(b.model, 'pt-BR'))

  return c.json({ year, types: ASSET_TYPES, items })
})

// PUT /model { key, type, acquired_year, life_years, unit_cost } — grava os dados do modelo
app.put('/model', async c => {
  const body = await c.req.json().catch(() => ({}))
  const key = squash(body.key).slice(0, 200)
  const source = key.split('|')[0]
  if (!SOURCES[source] || !key.includes('|')) return c.json({ error: 'Modelo inválido' }, 400)
  const num = (v, min, max) => {
    if (v === null || v === undefined || v === '') return null
    const n = Number(v)
    return Number.isFinite(n) && n >= min && n <= max ? n : undefined
  }
  const year = num(body.acquired_year, 1990, thisYear())
  if (year === undefined) return c.json({ error: `Ano de compra entre 1990 e ${thisYear()}` }, 400)
  const life = num(body.life_years, 1, 30)
  if (life === undefined) return c.json({ error: 'Vida útil entre 1 e 30 anos' }, 400)
  const cost = num(body.unit_cost, 0, 10_000_000)
  if (cost === undefined) return c.json({ error: 'Custo inválido' }, 400)
  const type = body.type === null || body.type === undefined || body.type === '' ? null : (ASSET_TYPES[body.type] ? body.type : undefined)
  if (type === undefined) return c.json({ error: 'Tipo inválido' }, 400)
  await c.get('db').prepare(`INSERT INTO asset_life_models (key, type, acquired_year, life_years, unit_cost, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET type = excluded.type, acquired_year = excluded.acquired_year, life_years = excluded.life_years,
      unit_cost = excluded.unit_cost, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(key, type, source === 'google' ? null : (year === null ? null : Math.round(year)), life === null ? null : Math.round(life),
      cost === null ? null : Math.round(cost * 100) / 100, c.get('user').id)
  return c.json({ ok: true })
})

export default app
