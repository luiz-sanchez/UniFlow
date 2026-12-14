import s from './Christmas.module.css'

// Enfeites de Natal (14/12/2026, pedido do Luiz: "mais detalhes de natal" e depois
// "ficou fraco"). Aparecem junto com a neve (mesmo botão do menu da conta,
// `useSnowShowing`), são só desenho (aria-hidden, sem clique) e não chamam a API.

const TILE = 96          // largura de um trecho do festão
const TILES = 40         // 40 × 96 = 3840 px: cobre até uma tela 4K
const COLORS = ['red', 'gold', 'green', 'blue']
// pontos do festão (curva Q 0,4 → 48,17 → 96,4) onde as lâmpadas ficam penduradas
const BULBS = [[24, 9.1], [48, 10.5], [72, 9.1]]

// Festão de pinheiro com lâmpadas, pendurado logo abaixo da barra de cima.
export function ChristmasLights() {
  const parts = []
  let n = 0
  for (let i = 0; i < TILES; i++) {
    const x0 = i * TILE
    const d = `M${x0} 4 Q${x0 + 48} 17 ${x0 + TILE} 4`
    parts.push(<path key={'g' + i} d={d} className={s.pine} />, <path key={'n' + i} d={d} className={s.needles} />)
    for (const [bx, by] of BULBS) {
      const c = COLORS[n % COLORS.length]
      const blink = s['blink' + (n % 4)]
      n++
      const x = x0 + bx
      parts.push(
        <g key={'b' + n} className={`${s.bulb} ${s[c]} ${blink}`}>
          <circle cx={x} cy={by + 8} r="9" className={s.glow} />
          <rect x={x - 2} y={by + 1} width="4" height="3.4" rx="1" className={s.cap} />
          <ellipse cx={x} cy={by + 8.5} rx="3.6" ry="4.8" />
          <ellipse cx={x - 1.2} cy={by + 7} rx="0.9" ry="1.6" className={s.shine} />
        </g>
      )
    }
  }
  return (
    <div className={s.lights} aria-hidden="true">
      <svg width={TILE * TILES} height="32" viewBox={`0 0 ${TILE * TILES} 32`}>{parts}</svg>
    </div>
  )
}

// Neve acumulada em cima de uma barra (barra de cima, linha da logo).
export function SnowCap() {
  // ondinhas + algumas "gotas" penduradas, repetidas na largura toda
  const d = []
  for (let x = 0; x < 3840; x += 60) {
    d.push(`Q${x + 15} 9 ${x + 30} 5`, `Q${x + 38} 12 ${x + 44} 6`, `Q${x + 52} 8 ${x + 60} 5`)
  }
  return (
    <div className={s.snowCap} aria-hidden="true">
      <svg width="3840" height="14" viewBox="0 0 3840 14"><path d={`M0 0 L0 5 ${d.join(' ')} L3840 0 Z`} /></svg>
    </div>
  )
}

// Árvore de Natal no espaço vazio do menu lateral.
export function ChristmasTree() {
  const balls = [
    [60, 52, 'red', 0], [46, 70, 'gold', 1], [74, 74, 'blue', 2], [56, 92, 'green', 3],
    [36, 100, 'red', 2], [84, 104, 'gold', 0], [66, 118, 'red', 1], [44, 126, 'blue', 3], [90, 132, 'green', 2], [28, 134, 'gold', 1],
  ]
  return (
    <div className={s.treeWrap} aria-hidden="true">
      <svg viewBox="0 0 120 170" width="120" height="170">
        <rect x="52" y="146" width="16" height="16" rx="2" className={s.trunk} />
        <path d="M60 22 L88 62 L76 62 L100 98 L86 98 L112 140 L8 140 L34 98 L20 98 L44 62 L32 62 Z" className={s.treeBody} />
        <path d="M60 22 L88 62 L76 62 L100 98 L86 98 L112 140 L60 140 Z" className={s.treeShade} />
        {/* fio de luz em zigue-zague */}
        <path d="M44 62 Q62 72 82 64 M34 98 Q62 110 92 100 M22 132 Q60 146 104 134" className={s.tinsel} />
        {balls.map(([x, y, c, b], i) => (
          <g key={i} className={`${s.bulb} ${s[c]} ${s['blink' + b]}`}>
            <circle cx={x} cy={y} r="8" className={s.glow} />
            <circle cx={x} cy={y} r="4.2" />
          </g>
        ))}
        <path d="M60 6 L64 16 L75 16 L66 22 L70 33 L60 26 L50 33 L54 22 L45 16 L56 16 Z" className={s.star} />
      </svg>
      <p className={s.treeText}>Boas festas!</p>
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
