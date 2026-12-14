import { create } from 'zustand'

// Neve de Natal (dez/2026, pedido do Luiz): aparece sozinha de 1º/dez a 6/jan
// (Dia de Reis) e cada pessoa pode desligar pelo menu da conta — fica lembrado
// neste aparelho.
const KEY = 'uniflow-neve'

export function isSnowSeason(d = new Date()) {
  const m = d.getMonth() // 0 = jan
  return m === 11 || (m === 0 && d.getDate() <= 6)
}

function readOn() {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}

export const useSnow = create(set => ({
  on: readOn(),
  toggle: () => set(s => {
    const on = !s.on
    try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* sem localStorage: só nesta aba */ }
    return { on }
  }),
}))
