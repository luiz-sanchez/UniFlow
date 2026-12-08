-- Inventário → Consertos (ideia 4 da pesquisa de TI escolar, dez/2026).
-- O que liga tudo é o PATRIMÔNIO: o conserto, a garantia, os Incidentes Laboratórios
-- e os controles (Chromebooks, empréstimo, Brain). 3+ consertos/incidentes em 12 meses
-- = aparelho "problemático" (calculado na rota). Módulo `inventory`, sem departamento.
CREATE TABLE asset_repairs (
  id TEXT PRIMARY KEY,
  patrimony TEXT NOT NULL,
  device_label TEXT,            -- o que é (ex.: "Samsung Chromebook 4") — vem da busca ou digitado
  problem TEXT NOT NULL,        -- defeito
  internal INTEGER NOT NULL DEFAULT 0, -- 1 = conserto feito pela própria TI
  vendor TEXT,                  -- assistência / fornecedor
  sent_on TEXT,                 -- YYYY-MM-DD
  returned_on TEXT,
  cost REAL,                    -- R$
  under_warranty INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'na_assistencia', -- na_assistencia | pronto | sem_conserto
  glpi_ticket TEXT,
  incident_id TEXT,             -- lab_incidents.id, se veio de um incidente
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_by TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_asset_repairs_patrimony ON asset_repairs(patrimony, sent_on);
CREATE INDEX idx_asset_repairs_status ON asset_repairs(status, sent_on);
CREATE INDEX idx_asset_repairs_sent ON asset_repairs(sent_on);

CREATE TABLE asset_warranties (
  patrimony TEXT PRIMARY KEY,
  warranty_until TEXT NOT NULL, -- YYYY-MM-DD
  vendor TEXT,
  notes TEXT,
  updated_by TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);

-- busca da ficha pelos incidentes do mesmo patrimônio
CREATE INDEX IF NOT EXISTS idx_lab_incidents_patrimony ON lab_incidents(patrimony);
