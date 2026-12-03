-- Vazios: as trocas registradas ANTES da aba Vazios (0079) também viram vazio
-- (03/12/2026, pedido do Luiz: "tem que pegar os vazios das trocas").
-- Só trocas que ainda não geraram vazio (movement_id); saldo acumulado por insumo+prédio.

INSERT INTO printer_supply_empty_moves (id, supply_id, location, kind, delta, balance_after, movement_id, happened_at, note, created_by, created_at)
SELECT 'emp-' || m.id, m.supply_id, m.location, 'troca', 1,
       COALESCE((SELECT quantity FROM printer_supply_empties e WHERE e.supply_id = m.supply_id AND e.location = m.location), 0)
         + ROW_NUMBER() OVER (PARTITION BY m.supply_id, m.location ORDER BY m.happened_at, m.created_at, m.rowid),
       m.id, m.happened_at, 'Troca anterior à aba Vazios', m.created_by, m.created_at
FROM printer_supply_movements m
WHERE m.kind = 'troca'
  AND NOT EXISTS (SELECT 1 FROM printer_supply_empty_moves x WHERE x.movement_id = m.id);

-- Contagem = soma de todo o histórico de vazios (rodar de novo não dobra)
INSERT INTO printer_supply_empties (supply_id, location, quantity, updated_at)
SELECT supply_id, location, SUM(delta), datetime('now')
FROM printer_supply_empty_moves
GROUP BY supply_id, location
ON CONFLICT(supply_id, location) DO UPDATE SET quantity = excluded.quantity, updated_at = excluded.updated_at;
