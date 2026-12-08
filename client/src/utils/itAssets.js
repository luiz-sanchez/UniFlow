// Gestão → Ativos e riscos: rótulos e regras de nota (usados na tela e no Excel).
export const ASSET_KINDS = { servidor: 'Servidor', rede: 'Rede', sistema: 'Sistema', conta: 'Conta', nuvem: 'Serviço na nuvem', outro: 'Outro' }
export const ASSET_KIND_ICON = { servidor: 'monitor', rede: 'wifi', sistema: 'sheet', conta: 'user', nuvem: 'link', outro: 'clipboard' }
export const CRITICALITY = {
  1: { label: 'Baixa', tone: 'muted' },
  2: { label: 'Média', tone: 'info' },
  3: { label: 'Alta', tone: 'warn' },
  4: { label: 'Crítica', tone: 'bad' },
}
export const YES_NO = { sim: 'Sim', nao: 'Não', nao_sei: 'Não sei' }
export const BACKUP = { sim: 'Tem', nao: 'Não tem', nao_se_aplica: 'Não se aplica', nao_sei: 'Não sei' }
export const RISK_STATUS = {
  aberto: { label: 'Aberto', tone: 'warn' },
  tratando: { label: 'Tratando', tone: 'info' },
  aceito: { label: 'Aceito', tone: 'muted' },
  resolvido: { label: 'Resolvido', tone: 'ok' },
}
export const LEVELS3 = { 1: 'Baixa', 2: 'Média', 3: 'Alta' }
export const IMPACT3 = { 1: 'Baixo', 2: 'Médio', 3: 'Alto' }

// Nota = chance × impacto (1..9): 6+ alto, 3–4 médio, 1–2 baixo.
export const riskScore = r => (Number(r.likelihood) || 0) * (Number(r.impact) || 0)
export function riskLevel(r) {
  const n = riskScore(r)
  if (n >= 6) return { label: 'Alto', tone: 'bad' }
  if (n >= 3) return { label: 'Médio', tone: 'warn' }
  return { label: 'Baixo', tone: 'ok' }
}
export const isOpenRisk = r => r.status === 'aberto' || r.status === 'tratando'

// Revisão anual: vencida se a última tem mais de 1 ano (ou nunca foi feita).
export function reviewOverdue(asset, today) {
  if (!asset.reviewed_on) return true
  const [y, m, d] = asset.reviewed_on.split('-')
  return `${Number(y) + 1}-${m}-${d}` < today
}
