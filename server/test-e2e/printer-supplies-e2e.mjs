// E2E: Impressoras → Estoque de insumos (saldo por prédio, trocas, transferência, ajuste).
//   cd server && node test-e2e/node-server.mjs   (seed-base + dept-seed)
//   node test-e2e/printer-supplies-e2e.mjs
import { SignJWT } from 'jose'

const BASE = 'http://127.0.0.1:8799'
const key = new TextEncoder().encode('testsecret')
const tok = id => new SignJWT({ id, name: id, email: `${id}@colegioser.com`, tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(key)
const T = { admin: await tok('u-test'), ti: await tok('d-ti-ana'), ana: await tok('u-ana'), colab: await tok('u-col'), aud: await tok('u-aud') }
const call = async (who, method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
let ok = true
const expect = (name, got, want) => { const pass = got === want; ok &&= pass; console.log(`${pass ? 'OK   ' : 'FALHA'}  ${name}  (${JSON.stringify(got)}${pass ? '' : ', esperado ' + JSON.stringify(want)})`) }
const qty = (s, loc) => s?.stocks?.[loc]?.quantity

// Cargos (0077): o "ti" vira Responsável de Impressoras (administra o estoque);
// Analista e Colaborador só registram troca.
const sql = (s, args = []) => fetch(BASE + '/__mock/sql', { method: 'POST', body: JSON.stringify({ sql: s, args }) }).then(x => x.json())
await sql("UPDATE users SET role_id = 'role-impressoras' WHERE id = 'd-ti-ana'")
T.ana2 = await tok('d-rh-ana') // Analista do RH (departamento sem teto)

// Impressoras de verdade pra registrar as trocas
const pSede = (await call('admin', 'POST', '/api/printers', { location: 'sede', model: 'RICOH SP377SFNwX', ip: '10.0.0.5' })).j
const pAdm = (await call('admin', 'POST', '/api/printers', { location: 'adm', model: 'RICOH SP377SFNwX' })).j

// ── Catálogo ─────────────────────────────────────────────────────────────
let r = await call('ti', 'POST', '/api/printer-supplies', { name: 'Toner Ricoh SP 377 preto', code: '408161', type: 'toner', color: 'preto', models: ['RICOH SP377SFNwX', 'RICOH SP377SFNwX', ' '], minimums: { sede: 2, adm: 1 } })
expect('Analista (Impressoras=edit) cadastra insumo', r.s, 200)
const toner = r.j
expect('...modelos sem repetição', JSON.stringify(toner?.models), '["RICOH SP377SFNwX"]')
expect('...mínimo por prédio', `${toner?.stocks?.sede?.min_quantity}/${toner?.stocks?.adm?.min_quantity}/${toner?.stocks?.clinicas?.min_quantity}/${toner?.stocks?.g5}`, '2/1/0/undefined')
expect('...começa com saldo 0 em todos os prédios', ['sede', 'adm', 'centro', 'clinicas'].every(l => qty(toner, l) === 0), true)
expect('tipo inválido recusado', (await call('ti', 'POST', '/api/printer-supplies', { name: 'x', type: 'xx' })).s, 400)
expect('Colaborador (Impressoras=view) vê o estoque', (await call('colab', 'GET', '/api/printer-supplies')).s, 200)
expect('Colaborador não cadastra', (await call('colab', 'POST', '/api/printer-supplies', { name: 'x', type: 'toner' })).s, 403)
expect('Auditor não movimenta', (await call('aud', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 1 })).s, 403)

// ── Permissões do Estoque (módulo `supplies`, 0077) ──────────────────────
const roles = (await call('admin', 'GET', '/api/admin/roles')).j
const lvl = (id) => (roles?.roles || roles || []).find?.(r => r.id === id)?.permissions?.supplies
expect('cargo "Responsável de Impressoras" existe e administra', lvl('role-impressoras'), 'edit')
expect('Analista e Colaborador: só "ver" (registrar troca)', `${lvl('role-analista')}/${lvl('role-colaborador')}`, 'view/view')
expect('Colaborador vê a lista de impressoras pra troca', (await call('colab', 'GET', '/api/printer-supplies/printers')).s, 200)

// ── Menu: itens no mínimo ou abaixo ──────────────────────────────────────
r = await call('ti', 'GET', '/api/printer-supplies/low')
expect('sem saldo: SEDE e ADM no mínimo (aviso do menu)', `${r.j?.sede}/${r.j?.adm}/${r.j?.g5}`, '1/1/undefined')

// ── Entrada / troca / transferência / ajuste ─────────────────────────────
r = await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 5, note: 'NF 123' })
expect('entrada de 5 na SEDE', qty(r.j, 'sede'), 5)
r = await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1, printer_id: pSede.id, happened_at: '2026-10-01T09:30' })
expect('troca na impressora da SEDE: saldo 4', qty(r.j, 'sede'), 4)
r = await call('colab', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1, printer_id: pSede.id, happened_at: '2026-10-01T09:40' })
expect('Colaborador registra troca', `${r.s}|${qty(r.j, 'sede')}`, '200|3')
r = await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 1 })
expect('(responsável repõe o que o colaborador trocou)', qty(r.j, 'sede'), 4)
expect('Colaborador não dá entrada', (await call('colab', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 1 })).s, 403)
expect('Analista não ajusta saldo', (await call('ana2', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'ajuste', location: 'sede', quantity: 9 })).s, 403)
expect('Analista não transfere', (await call('ana2', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'transferencia', location: 'sede', to_location: 'adm', quantity: 1 })).s, 403)
expect('Analista não edita o insumo', (await call('ana2', 'PUT', `/api/printer-supplies/${toner.id}`, { name: 'x' })).s, 403)
expect('Analista não muda a ordem', (await call('ana2', 'PUT', '/api/printer-supplies/reorder', { ids: [toner.id] })).s, 403)
expect('troca sem impressora recusada', (await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1 })).s, 400)
expect('troca com impressora de outro prédio recusada', (await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1, printer_id: pAdm.id })).s, 400)
expect('troca maior que o saldo recusada', (await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'troca', location: 'sede', quantity: 99, printer_id: pSede.id })).s, 400)
r = await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'transferencia', location: 'sede', to_location: 'adm', quantity: 2 })
expect('transferência SEDE → ADM: 2 e 2', `${qty(r.j, 'sede')}/${qty(r.j, 'adm')}`, '2/2')
expect('transferência pro mesmo prédio recusada', (await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'transferencia', location: 'sede', to_location: 'sede', quantity: 1 })).s, 400)
r = await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'ajuste', location: 'adm', quantity: 3, note: 'contagem' })
expect('ajuste de contagem no ADM: saldo 3', qty(r.j, 'adm'), 3)
expect('ajuste sem mudança recusado', (await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'ajuste', location: 'adm', quantity: 3 })).s, 400)
await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'troca', location: 'adm', quantity: 1, printer_id: pAdm.id, happened_at: '2026-10-20T14:00' })
await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1, printer_id: pSede.id, happened_at: '2026-10-21T10:00' })

// ── Histórico, consumo e menu de novo ────────────────────────────────────
r = await call('ti', 'GET', `/api/printer-supplies/${toner.id}/movements?location=sede`)
expect('histórico da SEDE: 2 entradas, 3 trocas, transf.', (r.j || []).map(m => m.kind).sort().join(','), 'entrada,entrada,transferencia_saida,troca,troca,troca')
expect('...cada movimento guarda o saldo depois', (r.j || []).find(m => m.kind === 'entrada' && m.note === 'NF 123')?.balance_after, 5)
expect('...troca mostra a impressora', (r.j || []).find(m => m.kind === 'troca')?.printer_model, 'RICOH SP377SFNwX')
r = await call('ti', 'GET', '/api/printer-supplies')
const t2 = (r.j || []).find(s => s.id === toner.id)
expect('consumo dos últimos 90 dias por prédio (trocas)', `${t2?.usage90?.sede}/${t2?.usage90?.adm}`, '3/1')
r = await call('ti', 'GET', `/api/printer-supplies/printer/${pSede.id}`)
expect('histórico da impressora: 3 trocas', (r.j || []).length, 3)
r = await call('ti', 'GET', '/api/printer-supplies/low')
expect('menu: SEDE com 1 (no mínimo 2), ADM ok', `${r.j?.sede}/${r.j?.adm}`, '1/undefined')
r = await call('admin', 'GET', '/api/printer-supplies/export')
expect('exportação traz itens e movimentos', `${r.j?.supplies?.length}/${r.j?.movements?.length}`, '1/9')

// ── Duas pessoas tirando o ÚLTIMO item ao mesmo tempo ────────────────────
const drum = (await call('ti', 'POST', '/api/printer-supplies', { name: 'Cilindro teste', type: 'cilindro' })).j
await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 1 })
const both = await Promise.all([1, 2].map(() => call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1, printer_id: pSede.id })))
expect('ao mesmo tempo: só uma troca passa', both.filter(x => x.s === 200).length, 1)
expect('...a outra é recusada (409/400)', both.some(x => x.s === 409 || x.s === 400), true)
r = await call('ti', 'GET', '/api/printer-supplies')
expect('...e o saldo fica 0 (não −1)', qty((r.j || []).find(s => s.id === drum.id), 'sede'), 0)
expect('...com 1 troca só no histórico', ((await call('ti', 'GET', `/api/printer-supplies/${drum.id}/movements`)).j || []).filter(m => m.kind === 'troca').length, 1)

// ── Entrada com fornecedor, nota fiscal e valor (migração 0069) ──────────
r = await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 3, supplier: '  Distribuidora Alfa ', invoice: '001234', unit_cost: '1.189,90' })
expect('entrada com fornecedor/NF/valor aceita', r.s, 200)
let hist = (await call('ti', 'GET', `/api/printer-supplies/${toner.id}/movements?location=sede`)).j || []
const full = hist.find(m => m.invoice === '001234')
expect('...grava fornecedor sem espaços, NF e valor "1.189,90" = 1189.9', `${full?.supplier}|${full?.invoice}|${full?.unit_cost}`, 'Distribuidora Alfa|001234|1189.9')
expect('valor inválido recusado', (await call('ti', 'POST', `/api/printer-supplies/${toner.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 1, unit_cost: 'abc' })).s, 400)
expect('fornecedor aparece na lista de sugestões', ((await call('ti', 'GET', '/api/printer-supplies/suppliers')).j || []).includes('Distribuidora Alfa'), true)
// completar uma entrada antiga (a de 5 com "NF 123" na observação)
const old = hist.find(m => m.kind === 'entrada' && m.note === 'NF 123')
r = await call('ti', 'PATCH', `/api/printer-supplies/movements/${old.id}`, { supplier: 'Distribuidora Alfa', invoice: '123', unit_cost: '189,90', note: '' })
expect('quem registrou completa a entrada antiga', `${r.s}|${r.j?.invoice}|${r.j?.unit_cost}|${r.j?.note}`, '200|123|189.9|null')
expect('...sem mexer na quantidade nem no saldo', `${r.j?.delta}|${r.j?.balance_after}`, `${old.delta}|${old.balance_after}`)
expect('outra pessoa (não Super Admin) não completa', (await call('ana', 'PATCH', `/api/printer-supplies/movements/${old.id}`, { supplier: 'x' })).s, 403)
expect('Super Admin completa', (await call('admin', 'PATCH', `/api/printer-supplies/movements/${old.id}`, { supplier: 'Distribuidora Beta', invoice: '123', unit_cost: '189,90' })).j?.supplier, 'Distribuidora Beta')
expect('Auditor não completa', (await call('aud', 'PATCH', `/api/printer-supplies/movements/${old.id}`, { supplier: 'x' })).s, 403)
const swap = hist.find(m => m.kind === 'troca')
r = await call('ti', 'PATCH', `/api/printer-supplies/movements/${swap.id}`, { note: 'contador 45.210', supplier: 'ignorado' })
expect('troca: só a observação muda', `${r.j?.note}|${r.j?.supplier}`, 'contador 45.210|null')

// ── Editar e excluir ─────────────────────────────────────────────────────
r = await call('ti', 'PUT', `/api/printer-supplies/${toner.id}`, { name: 'Toner Ricoh SP377 preto (alto rendimento)', minimums: { clinicas: 1 } })
expect('edita nome e mínimo das CLÍNICAS', `${r.j?.name}|${r.j?.stocks?.clinicas?.min_quantity}|${r.j?.stocks?.sede?.min_quantity}`, 'Toner Ricoh SP377 preto (alto rendimento)|1|2')
expect('Analista não apaga do catálogo', (await call('ti', 'DELETE', `/api/printer-supplies/${toner.id}`)).s, 403)
r = await call('admin', 'DELETE', `/api/printer-supplies/${toner.id}`)
expect('Super Admin: item com histórico só é desativado', r.j?.deactivated, true)
expect('...e some da lista', ((await call('ti', 'GET', '/api/printer-supplies')).j || []).some(s => s.id === toner.id), false)
expect('...mas o histórico continua na exportação (10 do toner + 2 do cilindro)', (await call('admin', 'GET', '/api/printer-supplies/export')).j?.movements?.length, 12)

// ── G5 usa o estoque da SEDE (migração 0076) ─────────────────────────────
const pG5 = (await call('admin', 'POST', '/api/printers', { location: 'g5', model: 'Brother MFC-T4500DW' })).j
expect('estoque "G5" não existe mais', (await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'entrada', location: 'g5', quantity: 1 })).s, 400)
await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 2 })
r = await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1, printer_id: pG5.id, happened_at: '2026-12-31T14:35' })
expect('troca numa impressora do G5 sai do estoque da SEDE', `${r.s}|${qty(r.j, 'sede')}`, '200|1')
// ── Última troca com data/hora e impressora ──────────────────────────────
expect('última troca: data/hora de Brasília', r.j?.lastSwap?.sede?.at, '2026-12-31T14:35')
expect('...e em qual impressora', r.j?.lastSwap?.sede?.printer, 'Brother MFC-T4500DW')
expect('...prédio sem troca fica vazio', r.j?.lastSwap?.adm, undefined)
// ── Ordem manual (arrastar) ──────────────────────────────────────────────
const ink = (await call('ti', 'POST', '/api/printer-supplies', { name: 'Tinta teste', type: 'tinta' })).j
let ids = ((await call('ti', 'GET', '/api/printer-supplies')).j || []).map(s => s.id)
expect('insumo novo entra no fim da lista', ids[ids.length - 1], ink.id)
expect('Colaborador não muda a ordem', (await call('colab', 'PUT', '/api/printer-supplies/reorder', { ids: [ink.id, drum.id] })).s, 403)
expect('lista inválida recusada', (await call('ti', 'PUT', '/api/printer-supplies/reorder', { ids: 'x' })).s, 400)
// ── Quem só registra troca não recebe fornecedor/NF/valor (revisão 03/12) ─
await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 1, supplier: 'Fornecedor X', invoice: '999', unit_cost: '10' })
r = await call('ana2', 'GET', '/api/printer-supplies/export')
expect('exportação de quem só vê: sem fornecedor, NF e valor', (r.j?.movements || []).some(m => 'supplier' in m || 'unit_cost' in m || 'invoice' in m), false)
r = await call('ana2', 'GET', `/api/printer-supplies/${drum.id}/movements?location=sede`)
expect('histórico de quem só vê: sem fornecedor', (r.j || []).some(m => m.supplier), false)
expect('sugestão de fornecedores vazia pra quem só vê', JSON.stringify((await call('ana2', 'GET', '/api/printer-supplies/suppliers')).j), '[]')
expect('responsável continua vendo o fornecedor', ((await call('ti', 'GET', `/api/printer-supplies/${drum.id}/movements?location=sede`)).j || []).some(m => m.supplier === 'Fornecedor X'), true)
// ── Vazios (migração 0079) ───────────────────────────────────────────────
const emp = s => s?.empties?.sede || 0
await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'entrada', location: 'sede', quantity: 3 })
let before = emp(((await call('ti', 'GET', '/api/printer-supplies')).j || []).find(s => s.id === drum.id))
r = await call('colab', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'troca', location: 'sede', quantity: 1, printer_id: pSede.id })
expect('troca soma 1 vazio', emp(r.j) - before, 1)
r = await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'troca', location: 'sede', quantity: 2, printer_id: pSede.id })
expect('troca de 2 soma 2 vazios', emp(r.j) - before, 3)
expect('troca recusada (saldo) não soma vazio', emp(((await call('ti', 'GET', '/api/printer-supplies')).j || []).find(s => s.id === drum.id)) - before,
  ((await call('ti', 'POST', `/api/printer-supplies/${drum.id}/movements`, { kind: 'troca', location: 'sede', quantity: 99, printer_id: pSede.id })).s === 400) ? 3 : -1)
expect('Colaborador não dá baixa', (await call('colab', 'POST', `/api/printer-supplies/${drum.id}/empties`, { location: 'sede', kind: 'descartado', quantity: 1 })).s, 403)
expect('baixa maior que o guardado recusada', (await call('ti', 'POST', `/api/printer-supplies/${drum.id}/empties`, { location: 'sede', kind: 'recolhido', quantity: 99 })).s, 400)
expect('baixa sem destino recusada', (await call('ti', 'POST', `/api/printer-supplies/${drum.id}/empties`, { location: 'sede', kind: 'xx', quantity: 1 })).s, 400)
r = await call('ti', 'POST', `/api/printer-supplies/${drum.id}/empties`, { location: 'sede', kind: 'recolhido', quantity: 2, note: 'itprint levou' })
expect('recolhido pela itprint: tira 2', emp(r.j) - before, 1)
r = await call('ti', 'POST', `/api/printer-supplies/${drum.id}/empties`, { location: 'sede', kind: 'ajuste', quantity: 5 })
expect('ajuste de contagem: fica 5', emp(r.j), 5)
r = await call('colab', 'GET', `/api/printer-supplies/${drum.id}/empties?location=sede`)
expect('histórico dos vazios (Colaborador vê): troca, recolhido e ajuste', ['troca', 'recolhido', 'ajuste'].every(k => (r.j || []).some(m => m.kind === k)), true)
expect('...a troca mostra a impressora', (r.j || []).some(m => m.kind === 'troca' && m.printer_model === 'RICOH SP377SFNwX'), true)
expect('...e o saldo de vazios depois de cada um', (r.j || []).find(m => m.kind === 'ajuste')?.balance_after, 5)
expect('Analista muda a ordem', (await call('ti', 'PUT', '/api/printer-supplies/reorder', { ids: [ink.id, drum.id] })).s, 200)
ids = ((await call('ti', 'GET', '/api/printer-supplies')).j || []).map(s => s.id)
expect('...e a lista volta na ordem nova', ids.join(','), `${ink.id},${drum.id}`)

console.log(ok ? '\nTUDO OK' : '\nHOUVE FALHAS')
process.exit(ok ? 0 : 1)
