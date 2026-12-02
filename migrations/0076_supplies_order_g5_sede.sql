-- Estoque de insumos (02/12/2026, pedido do Luiz):
-- 1) ordem manual do catálogo (arrastar na tela) — `sort` menor aparece primeiro;
--    os existentes começam na ordem que já aparecia (tipo, nome).
-- 2) o prédio G5 passa a usar o estoque da SEDE: saldo do G5 somado ao da SEDE,
--    mínimo = o maior dos dois, e o histórico do G5 fica marcado como SEDE.
--    (As impressoras continuam com o prédio G5; a troca nelas sai do estoque da SEDE.)
ALTER TABLE printer_supplies ADD COLUMN sort INTEGER;
UPDATE printer_supplies SET sort = (
  SELECT COUNT(*) FROM printer_supplies p2
  WHERE p2.type < printer_supplies.type OR (p2.type = printer_supplies.type AND p2.name < printer_supplies.name)
);

INSERT INTO printer_supply_stock (supply_id, location, quantity, min_quantity)
  SELECT supply_id, 'sede', quantity, min_quantity FROM printer_supply_stock WHERE location = 'g5' AND 1
  ON CONFLICT(supply_id, location) DO UPDATE SET
    quantity = printer_supply_stock.quantity + excluded.quantity,
    min_quantity = MAX(printer_supply_stock.min_quantity, excluded.min_quantity),
    updated_at = datetime('now');
DELETE FROM printer_supply_stock WHERE location = 'g5';
UPDATE printer_supply_movements SET location = 'sede' WHERE location = 'g5';
UPDATE printer_supply_movements SET related_location = 'sede' WHERE related_location = 'g5';
