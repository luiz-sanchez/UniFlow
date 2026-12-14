import { useEffect, useState } from 'react'
import { create } from 'zustand'

// Neve de Natal (dez/2026, pedido do Luiz): aparece sozinha de 1º/dez a 6/jan
// (Dia de Reis) e cada pessoa liga/desliga pelo menu da conta — fica lembrado
// neste aparelho.
//
// `pref`: null = a pessoa nunca escolheu (segue o sistema: com "menos
// movimento"/efeitos de animação do Windows desligados, não neva); 'on' = ligou
// de propósito e VENCE o sistema (decisão do Luiz, 14/12/2026); 'off' = desligou.
const KEY = 'uniflow-neve'
const REDUCED = '(prefers-reduced-motion: reduce)'

export function isSnowSeason(d = new Date()) {
  const m = d.getMonth() // 0 = jan
  return m === 11 || (m === 0 && d.getDate() <= 6)
}

function readPref() {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'on' || v === 'off' ? v : null
  } catch { return null }
}

export const useSnow = create(set => ({
  pref: readPref(),
  // Recebe se está nevando AGORA e troca para o contrário, de propósito.
  toggle: showing => set(() => {
    const pref = showing ? 'off' : 'on'
    try { localStorage.setItem(KEY, pref) } catch { /* sem localStorage: só nesta aba */ }
    return { pref }
  }),
}))

// "Menos movimento" do sistema, seguindo a troca na hora.
export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => !!window.matchMedia?.(REDUCED).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(REDUCED)
    if (!mq) return
    const on = e => setReduced(e.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduced
}

// Está nevando? Escolha da pessoa vence; sem escolha, segue o sistema.
export function useSnowShowing() {
  const pref = useSnow(s => s.pref)
  const reduced = useReducedMotion()
  return pref === 'on' || (pref === null && !reduced)
}
