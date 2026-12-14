import { useEffect, useRef, useState } from 'react'

// Neve caindo por cima do app (Natal). Um <canvas> fixo que não pega clique
// (pointer-events: none), fica abaixo dos menus e janelas, para quando a aba
// está escondida e não aparece para quem pediu menos movimento no sistema.
// Nada de chamada à API — custo zero na Cloudflare.
const REDUCED = '(prefers-reduced-motion: reduce)'

export default function Snowfall() {
  const ref = useRef(null)
  // Segue o "menos movimento" do sistema na hora, sem recarregar a página.
  const [reduced, setReduced] = useState(() => !!window.matchMedia?.(REDUCED).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(REDUCED)
    if (!mq) return
    const on = e => setReduced(e.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  useEffect(() => {
    if (reduced) return
    const canvas = ref.current
    const ctx = canvas.getContext('2d')
    let w = 0, h = 0, flakes = [], raf = 0, last = 0

    const dark = () => document.documentElement.getAttribute('data-theme') !== 'light'

    function makeFlake(anyHeight) {
      const crystal = Math.random() < 0.12 // poucos flocos "desenhados", o resto bolinha
      const r = crystal ? 3.5 + Math.random() * 3 : 0.8 + Math.random() * 2.2
      return {
        x: Math.random() * w,
        y: anyHeight ? Math.random() * h : -10 - Math.random() * 40,
        r,
        crystal,
        vy: 18 + r * 9 + Math.random() * 12,      // px por segundo: floco maior cai mais rápido
        sway: 10 + Math.random() * 22,             // balanço de lado
        phase: Math.random() * Math.PI * 2,
        freq: 0.4 + Math.random() * 0.8,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.8,
        a: 0.35 + Math.random() * 0.5,
      }
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = window.innerWidth; h = window.innerHeight
      canvas.width = w * dpr; canvas.height = h * dpr
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px'
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // ~1 floco a cada 16 mil px² (celular ~20, monitor grande ~110)
      const want = Math.min(110, Math.round((w * h) / 16000))
      while (flakes.length < want) flakes.push(makeFlake(true))
      flakes.length = want
    }

    function drawCrystal(f) {
      ctx.save()
      ctx.translate(f.x, f.y)
      ctx.rotate(f.rot)
      ctx.beginPath()
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3
        const cx = Math.cos(ang) * f.r, cy = Math.sin(ang) * f.r
        ctx.moveTo(0, 0); ctx.lineTo(cx, cy)
        // dois raminhos em cada braço
        const bx = Math.cos(ang) * f.r * 0.55, by = Math.sin(ang) * f.r * 0.55
        const b = f.r * 0.32
        ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(ang + 0.8) * b, by + Math.sin(ang + 0.8) * b)
        ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(ang - 0.8) * b, by + Math.sin(ang - 0.8) * b)
      }
      ctx.stroke()
      ctx.restore()
    }

    function frame(t) {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, (t - last) / 1000 || 0)
      last = t
      ctx.clearRect(0, 0, w, h)
      // escuro: neve branca; claro: azul-névoa da paleta (branco sumiria no fundo claro)
      const color = dark() ? '255,255,255' : '96,132,160'
      ctx.lineWidth = 1
      ctx.lineCap = 'round'
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i]
        f.phase += f.freq * dt
        f.y += f.vy * dt
        f.x += Math.sin(f.phase) * f.sway * dt
        f.rot += f.vr * dt
        if (f.y > h + 10) { flakes[i] = makeFlake(false); continue }
        if (f.x < -10) f.x = w + 10
        else if (f.x > w + 10) f.x = -10
        if (f.crystal) {
          ctx.strokeStyle = `rgba(${color},${f.a})`
          drawCrystal(f)
        } else {
          ctx.fillStyle = `rgba(${color},${f.a})`
          ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill()
        }
      }
    }

    function onVisibility() {
      cancelAnimationFrame(raf)
      if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame) }
    }

    resize()
    raf = requestAnimationFrame(frame)
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [reduced])

  if (reduced) return null
  // z-index 5: por cima do conteúdo e do menu lateral, mas ABAIXO da barra de
  // cima (10) — os painéis dela (sininho, conta, "Ir para") ficam limpos.
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{ position: 'fixed', inset: 0, zIndex: 5, pointerEvents: 'none' }}
    />
  )
}
