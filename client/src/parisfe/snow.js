// Neve do telão (Natal, 14/12/2026). Mesmo desenho da neve do app
// (components/layout/Snowfall.jsx), em JS puro porque o telão fica fora do React.
// Canvas entre a logo 3D (z 0) e os textos (z 2): a neve passa na frente da logo
// e atrás das letras. Para quando a aba some.

export function isSnowSeason(d = new Date()) {
  const m = d.getMonth()
  return m === 11 || (m === 0 && d.getDate() <= 6)
}

export function startSnow() {
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:fixed;inset:0;z-index:1;pointer-events:none'
  document.body.appendChild(canvas)
  // brilho quente (dourado/vermelho) subindo do chão — tira o "frio" do azul
  const warm = document.createElement('div')
  warm.setAttribute('aria-hidden', 'true')
  warm.style.cssText = 'position:fixed;inset:0;z-index:1;pointer-events:none;background:radial-gradient(120% 55% at 50% 105%, rgba(255,170,60,.22), rgba(214,55,63,.10) 45%, transparent 70%)'
  document.body.appendChild(warm)
  const ctx = canvas.getContext('2d')
  let w = 0, h = 0, flakes = [], raf = 0, last = 0

  const make = anyHeight => {
    const crystal = Math.random() < 0.14
    const r = crystal ? 4 + Math.random() * 4 : 1 + Math.random() * 2.6
    return {
      x: Math.random() * w, y: anyHeight ? Math.random() * h : -12 - Math.random() * 40, r, crystal,
      vy: 16 + r * 8 + Math.random() * 12, sway: 12 + Math.random() * 24,
      phase: Math.random() * Math.PI * 2, freq: 0.4 + Math.random() * 0.8,
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.8, a: 0.35 + Math.random() * 0.5,
    }
  }
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2)
    w = innerWidth; h = innerHeight
    canvas.width = w * dpr; canvas.height = h * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    // um pouco mais cheia que no app (TV é para ver de longe), teto de 160 flocos
    const want = Math.min(160, Math.round((w * h) / 12000))
    while (flakes.length < want) flakes.push(make(true))
    flakes.length = want
    makeHills()
  }
  function crystal(f) {
    ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.rot); ctx.beginPath()
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3, c = Math.cos(a), s = Math.sin(a)
      ctx.moveTo(0, 0); ctx.lineTo(c * f.r, s * f.r)
      const bx = c * f.r * 0.55, by = s * f.r * 0.55, b = f.r * 0.32
      ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(a + 0.8) * b, by + Math.sin(a + 0.8) * b)
      ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(a - 0.8) * b, by + Math.sin(a - 0.8) * b)
    }
    ctx.stroke(); ctx.restore()
  }
  // neve acumulada embaixo: morrinhos brancos (desenhados a cada quadro, por baixo dos flocos)
  let hills = []
  function makeHills() {
    hills = []
    for (let x = -60; x < w + 120; x += 90 + Math.random() * 90) hills.push([x, 8 + Math.random() * 10])
  }
  function ground() {
    const g = ctx.createLinearGradient(0, h - 26, 0, h)
    g.addColorStop(0, 'rgba(244,248,251,.92)'); g.addColorStop(1, 'rgba(214,228,240,.95)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.moveTo(0, h)
    ctx.lineTo(-60, h - hills[0][1])
    for (let i = 1; i < hills.length; i++) {
      const [x0, y0] = hills[i - 1], [x1, y1] = hills[i]
      ctx.quadraticCurveTo(x0 + (x1 - x0) / 2, h - Math.max(y0, y1) - 7, x1, h - y1)
    }
    ctx.lineTo(w + 120, h); ctx.closePath(); ctx.fill()
  }
  function frame(t) {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t
    ctx.clearRect(0, 0, w, h)
    ground()
    ctx.lineWidth = 1.1; ctx.lineCap = 'round'
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i]
      f.phase += f.freq * dt; f.y += f.vy * dt; f.x += Math.sin(f.phase) * f.sway * dt; f.rot += f.vr * dt
      if (f.y > h + 12) { flakes[i] = make(false); continue }
      if (f.x < -12) f.x = w + 12; else if (f.x > w + 12) f.x = -12
      if (f.crystal) { ctx.strokeStyle = `rgba(255,255,255,${f.a})`; crystal(f) }
      else { ctx.fillStyle = `rgba(255,255,255,${f.a})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill() }
    }
  }
  resize()
  raf = requestAnimationFrame(frame)
  addEventListener('resize', resize)
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf)
    if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame) }
  })
}
