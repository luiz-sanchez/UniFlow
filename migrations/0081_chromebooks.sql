-- Inventário → Chromebooks (04/12/2026, pedido do Luiz, ideia da pesquisa de TI
-- escolar): cópia SÓ DE LEITURA da lista de aparelhos do Google Admin (Directory API
-- chromeosdevices). O UniFlow nunca muda nada no Google. A cópia é refeita ao abrir
-- a tela (se tiver mais de 12 h) ou no botão "Atualizar agora". Módulo `inventory`
-- (já existe), sem departamento.

CREATE TABLE IF NOT EXISTS chromebooks (
  device_id TEXT PRIMARY KEY,        -- deviceId do Google
  serial TEXT,                       -- serialNumber
  model TEXT,
  status TEXT,                       -- ACTIVE | DEPROVISIONED | DISABLED | INACTIVE | PRE_PROVISIONED...
  aue TEXT,                          -- fim do suporte (supportEndDate) 'YYYY-MM-DD'
  org_unit TEXT,                     -- orgUnitPath
  asset_id TEXT,                     -- annotatedAssetId ("ID do recurso" = patrimônio)
  location TEXT,                     -- annotatedLocation
  annotated_user TEXT,               -- annotatedUser
  notes TEXT,                        -- notes do Admin
  last_user TEXT,                    -- 1º de recentUsers
  recent_users TEXT,                 -- JSON com até 5 e-mails
  last_sync TEXT,                    -- lastSync (último contato do aparelho com o Google)
  os_version TEXT,
  mac TEXT,
  sync_run TEXT,                     -- rodada que viu o aparelho (os que sumirem do Google são apagados)
  synced_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chromebooks_serial ON chromebooks(serial);
CREATE INDEX IF NOT EXISTS idx_chromebooks_asset ON chromebooks(asset_id);
CREATE INDEX IF NOT EXISTS idx_chromebooks_aue ON chromebooks(aue);
CREATE INDEX IF NOT EXISTS idx_chromebooks_run ON chromebooks(sync_run);
