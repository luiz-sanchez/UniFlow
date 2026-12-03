-- Estoque de insumos → "Vazios" (03/12/2026, pedido do Luiz): cada TROCA guarda 1
-- toner/tinta vazio na TI; a saída (recolhido pela itprint, devolvido ao fornecedor
-- ou descartado) é registrada com o destino. A contagem começa do zero (as trocas
-- de antes não entram — decisão do Luiz; se houver vazios guardados, "Ajustar").

-- Quantos vazios de cada insumo estão guardados em cada prédio
CREATE TABLE IF NOT EXISTS printer_supply_empties (
  supply_id TEXT NOT NULL,
  location TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (supply_id, location)
);

-- Histórico: troca (+), recolhido/devolvido/descartado (−), ajuste de contagem (±)
CREATE TABLE IF NOT EXISTS printer_supply_empty_moves (
  id TEXT PRIMARY KEY,
  supply_id TEXT NOT NULL,
  location TEXT NOT NULL,
  kind TEXT NOT NULL,              -- troca | recolhido | devolvido | descartado | ajuste
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  movement_id TEXT,                -- troca: o movimento do estoque que gerou o vazio
  happened_at TEXT NOT NULL,       -- horário de Brasília 'YYYY-MM-DDTHH:MM'
  note TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_supply_empty_moves ON printer_supply_empty_moves(supply_id, location, happened_at);
