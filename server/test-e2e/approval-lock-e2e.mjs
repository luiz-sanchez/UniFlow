// E2E: depois que um aprovador decide, o que foi aprovado não muda mais.
//   Compras: item, descrição, quantidade, valor e link travam (chamado/observação continuam).
//   Aprovações: o anexo não pode mais ser trocado nem removido.
//   cd server && node test-e2e/node-server.mjs   ·   node test-e2e/approval-lock-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = id => new SignJWT({ id, name: id, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { ana: await tok('u-ana'), admin: await tok('u-test') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
let ok = true
const expect = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }

// ── Compras ──
let r = await call('ana', 'POST', '/api/purchase-requests', { item_name: 'Mouse', quantity: 1, unit_price: 50, approver_ids: ['u-test'] })
const pr = r.j?.id
const form = { item_name: 'Mouse', description: '', quantity: 1, unit_price: 50, link_url: '', notes: '', ticket_number: '' }
expect('antes da decisão: autor muda o valor', (await call('ana', 'PUT', `/api/purchase-requests/${pr}`, { ...form, unit_price: 60 })).s, 200)
expect('aprovador aprova', (await call('admin', 'POST', `/api/purchase-requests/${pr}/decide`, { decision: 'approved' })).s, 200)
r = await call('ana', 'PUT', `/api/purchase-requests/${pr}`, { ...form, unit_price: 60, item_name: 'Notebook', quantity: 3 })
expect('depois de aprovado: trocar item/quantidade = 409', r.s, 409)
expect('valor também trava', (await call('ana', 'PUT', `/api/purchase-requests/${pr}`, { ...form, unit_price: 8000 })).s, 409)
expect('link também trava', (await call('ana', 'PUT', `/api/purchase-requests/${pr}`, { ...form, unit_price: 60, link_url: 'https://outra-loja.com' })).s, 409)
expect('Super Admin também não troca o item', (await call('admin', 'PUT', `/api/purchase-requests/${pr}`, { ...form, unit_price: 60, item_name: 'Outro' })).s, 409)
r = await call('ana', 'PUT', `/api/purchase-requests/${pr}`, { ...form, unit_price: 60, notes: 'Comprar na loja X', ticket_number: '15780' })
expect('observação e chamado continuam editáveis', [r.s, r.j?.notes, r.j?.ticket_number, r.j?.item_name, r.j?.unit_price], [200, 'Comprar na loja X', '15780', 'Mouse', 60])

// sem preço preenchido (null no banco): o formulário manda 0 e não pode travar à toa
r = await call('ana', 'POST', '/api/purchase-requests', { item_name: 'Cabo', approver_ids: ['u-test'] })
const pr2 = r.j?.id
await call('admin', 'POST', `/api/purchase-requests/${pr2}/decide`, { decision: 'rejected' })
expect('reprovado sem valor: salvar observação não trava', (await call('ana', 'PUT', `/api/purchase-requests/${pr2}`, { item_name: 'Cabo', quantity: 1, unit_price: 0, link_url: '', description: '', notes: 'ok' })).s, 200)

// ── Aprovações ──
r = await call('ana', 'POST', '/api/approvals', { title: 'Contrato', approver_ids: ['u-test'] })
const ap = r.j?.id
expect('antes da decisão: remover anexo é permitido', (await call('ana', 'DELETE', `/api/approvals/${ap}/attachment`)).s, 200)
await call('admin', 'POST', `/api/approvals/${ap}/decide`, { decision: 'approved' })
expect('depois de aprovado: remover anexo = 409', (await call('ana', 'DELETE', `/api/approvals/${ap}/attachment`)).s, 409)
const up = await fetch(`${BASE}/api/approvals/${ap}/attachment`, { method: 'POST', headers: { Authorization: `Bearer ${T.ana}` }, body: (() => { const f = new FormData(); f.append('file', new Blob(['x']), 'b.pdf'); return f })() })
expect('depois de aprovado: trocar anexo = 409', up.status, 409)

console.log(ok ? '\nTUDO OK' : '\nHOUVE FALHA')
process.exit(ok ? 0 : 1)
