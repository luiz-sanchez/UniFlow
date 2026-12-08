-- Inventário → Vida útil (ideia 3 da pesquisa de TI escolar, dez/2026).
-- Ninguém tem data de compra por aparelho; quase tudo foi comprado em lote. Então
-- a vida útil é por MODELO: tipo, ano de compra aproximado, anos de vida (vazio =
-- padrão do tipo, em routes/assetLife.js) e custo de reposição por unidade.
-- Os aparelhos vêm dos controles que já existem (impressoras, equipamentos de
-- empréstimo, kits Brain); os Chromebooks do Google usam o fim do suporte (AUE).
-- `key` = "<origem>|<modelo>" (ex.: "printer|RICOH M320F"). Módulo `inventory`.
CREATE TABLE asset_life_models (
  key TEXT PRIMARY KEY,
  type TEXT,                    -- chromebook | notebook | desktop | impressora | projetor | rede | kit | outro
  acquired_year INTEGER,
  life_years INTEGER,
  unit_cost REAL,
  updated_by TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
