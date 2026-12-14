import s from './Christmas.module.css'

// Enfeites de Natal (14/12/2026, pedido do Luiz: "mais detalhes de natal").
// Aparecem junto com a neve (mesmo botão do menu da conta, `useSnowShowing`),
// são só desenho (aria-hidden, sem clique) e não chamam a API.

const TILE = 96          // largura de um trecho do fio
const TILES = 40         // 40 × 96 = 3840 px: cobre até uma tela 4K
const COLORS = ['red', 'gold', 'green', 'blue']
// pontos do fio (curva Q 0,3 → 48,14 → 96,3) onde as lâmpadas ficam penduradas
const BULBS = [[24, 7.1], [48, 8.5], [72, 7.1]]

// Varal de luzinhas pendurado logo abaixo da barra de cima.
export function ChristmasLights() {
  const tiles = []
  let n = 0
  for (let i = 0; i < TILES; i++) {
    const x0 = i * TILE
    tiles.push(<path key={'w' + i} d={`M${x0} 3 Q${x0 + 48} 14 ${x0 + TILE} 3`} className={s.wire} />)
    for (const [bx, by] of BULBS) {
      const c = COLORS[n % COLORS.length]
      const blink = s['blink' + (n % 4)]
      n++
      const x = x0 + bx
      tiles.push(
        <g key={'b' + n} className={`${s.bulb} ${s[c]} ${blink}`}>
          <circle cx={x} cy={by + 6} r="6.5" className={s.glow} />
          <rect x={x - 1.6} y={by - 0.5} width="3.2" height="3" rx="0.8" className={s.cap} />
          <ellipse cx={x} cy={by + 6} rx="2.7" ry="3.7" />
        </g>
      )
    }
  }
  return (
    <div className={s.lights} aria-hidden="true">
      <svg width={TILE * TILES} height="24" viewBox={`0 0 ${TILE * TILES} 24`}>{tiles}</svg>
    </div>
  )
}

// Gorro de Papai Noel; `className` posiciona (logo do menu, avatar).
export function SantaHat({ className = '' }) {
  return (
    <svg className={`${s.hat} ${className}`} viewBox="0 0 32 28" width="22" height="19" aria-hidden="true" focusable="false">
      <path d="M5 20 C 8 9, 16 2, 27 6 C 23.5 9, 22 14, 22.5 20 Z" fill="#d6373f" />
      <path d="M14 20 C 15 13, 19 8, 27 6 C 23.5 9, 22 14, 22.5 20 Z" fill="#b02a32" />
      <rect x="2.5" y="18" width="23" height="6.5" rx="3.25" fill="#f4f7fa" />
      <circle cx="27" cy="6" r="3.6" fill="#f4f7fa" />
    </svg>
  )
}
