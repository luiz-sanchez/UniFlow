-- Saldo do histórico do Estoque de insumos (revisão de 03/12/2026):
-- 1) depois da junção SEDE + G5 (0076) as linhas que eram do G5 guardavam o saldo do G5;
-- 2) as trocas lançadas a partir do PrintWayy entraram com data passada e o saldo de hoje.
-- Recalcula o saldo depois de cada movimento, por insumo e prédio, de trás pra frente a
-- partir do saldo atual (o mais novo = saldo de hoje; cada anterior = o de depois menos o
-- movimento de depois). Empate de horário: vale a ordem de gravação (rowid).
UPDATE printer_supply_movements AS m SET balance_after = x.bal
FROM (
  SELECT m2.id,
    st.quantity - COALESCE(SUM(m2.delta) OVER (
      PARTITION BY m2.supply_id, m2.location
      ORDER BY m2.happened_at DESC, m2.created_at DESC, m2.rowid DESC
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS bal
  FROM printer_supply_movements m2
  JOIN printer_supply_stock st ON st.supply_id = m2.supply_id AND st.location = m2.location
) AS x
WHERE m.id = x.id;

-- Transferências antigas entre SEDE e G5 viraram "SEDE → SEDE": deixa isso dito na linha.
UPDATE printer_supply_movements
SET note = TRIM(COALESCE(note, '') || ' (transferência entre SEDE e G5, antes de os dois usarem o mesmo estoque)')
WHERE location = 'sede' AND related_location = 'sede' AND COALESCE(note, '') NOT LIKE '%antes de os dois usarem%';
