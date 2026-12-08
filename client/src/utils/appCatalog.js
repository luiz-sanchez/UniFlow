// Catálogo de apps (Gestão → Apps aprovados e Portal do Professor): textos e regras
// de risco da análise de privacidade. A decisão é sempre da TI; isto só destaca.
export const APP_CATEGORIES = {
  ensino: 'Ensino', avaliacao: 'Avaliação', comunicacao: 'Comunicação', produtividade: 'Produtividade', ia: 'Inteligência artificial', outro: 'Outro',
}
export const APP_STATUS = {
  aprovado: { label: 'Aprovado', tone: 'ok' },
  restricoes: { label: 'Aprovado com restrições', tone: 'warn' },
  analise: { label: 'Em análise', tone: 'info' },
  nao_aprovado: { label: 'Não aprovado', tone: 'bad' },
}
export const APP_AUDIENCE = { alunos: 'Alunos', professores: 'Professores', administrativo: 'Administrativo' }
export const APP_COST = { gratuito: 'Gratuito', freemium: 'Grátis com plano pago', pago: 'Pago' }

// risk = resposta que acende o alerta; level: 'bad' (vermelho) ou 'warn' (âmbar)
export const PRIVACY_QUESTIONS = [
  { key: 'students_data', q: 'Coleta dados de alunos (nome, e-mail, voz, imagem, notas)?', risk: 'sim', level: 'warn', why: 'Trata dados pessoais de alunos.' },
  { key: 'minors', q: 'Vai ser usado por menores de 18 anos?', risk: 'sim', level: 'warn', why: 'Dados de menores pedem cuidado redobrado (LGPD, art. 14).' },
  { key: 'google_login', q: 'Entra com a conta Google da escola?', risk: 'nao', level: 'warn', why: 'Aluno teria que criar conta própria no app.' },
  { key: 'policy_pt', q: 'Tem política de privacidade em português?', risk: 'nao', level: 'warn', why: 'Sem política clara em português.' },
  { key: 'ads', q: 'Usa os dados para propaganda ou vende para terceiros?', risk: 'sim', level: 'bad', why: 'Usa dados para propaganda.' },
  { key: 'delete_data', q: 'Deixa apagar os dados quando a escola pedir?', risk: 'nao', level: 'bad', why: 'Não deixa apagar os dados.' },
  { key: 'abroad', q: 'Os dados ficam guardados fora do Brasil?', risk: 'sim', level: 'warn', why: 'Dados guardados fora do Brasil.' },
]
export const ANSWER_LABEL = { sim: 'Sim', nao: 'Não', nao_sei: 'Não sei' }

// Alertas da análise: respostas de risco + as que ficaram "não sei"/vazias.
export function privacyFlags(privacy = {}) {
  const flags = []
  for (const p of PRIVACY_QUESTIONS) {
    const a = privacy[p.key]
    if (a === p.risk) flags.push({ key: p.key, level: p.level, text: p.why })
  }
  const unknown = PRIVACY_QUESTIONS.filter(p => !privacy[p.key] || privacy[p.key] === 'nao_sei').length
  return { flags, bad: flags.filter(f => f.level === 'bad').length, unknown }
}

export const hostOf = url => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }
