-- Gestão → Ativos e riscos (ideia 7 da pesquisa de TI escolar, 08/12/2026).
-- Tudo de que a TI depende (servidores, rede, sistemas, contas, nuvem), com dono,
-- criticidade e os riscos de cada um. Usa o módulo `security` (sem módulo novo).
-- Nada de IP/senha aqui: segredo continua só no Cofre.

CREATE TABLE IF NOT EXISTS it_assets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'outro',     -- servidor | rede | sistema | conta | nuvem | outro
  location TEXT,                          -- onde fica (prédio, sala, "nuvem")
  owner_id TEXT,                          -- responsável (users.id)
  criticality INTEGER NOT NULL DEFAULT 2, -- 1 baixa | 2 média | 3 alta | 4 crítica
  personal_data TEXT,                     -- sim | nao | nao_sei (LGPD)
  backup TEXT,                            -- sim | nao | nao_se_aplica | nao_sei
  depends_on TEXT,                        -- do que depende (texto livre)
  link TEXT,
  notes TEXT,
  reviewed_on TEXT,                       -- última revisão AAAA-MM-DD (revisão anual)
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_by TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_it_assets_crit ON it_assets(criticality, name);

CREATE TABLE IF NOT EXISTS it_asset_risks (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  title TEXT NOT NULL,                    -- o que pode acontecer
  likelihood INTEGER NOT NULL DEFAULT 2,  -- chance 1..3
  impact INTEGER NOT NULL DEFAULT 2,      -- impacto 1..3
  status TEXT NOT NULL DEFAULT 'aberto',  -- aberto | tratando | aceito | resolvido
  treatment TEXT,                         -- o que fazer / o que foi feito
  owner_id TEXT,
  due_on TEXT,
  task_id TEXT,                           -- item do checklist da Segurança criado a partir dele
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_by TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_it_asset_risks_asset ON it_asset_risks(asset_id);
CREATE INDEX IF NOT EXISTS idx_it_asset_risks_status ON it_asset_risks(status);

-- Ativos iniciais (sem dado sensível); o Luiz completa pela tela.
INSERT OR IGNORE INTO it_assets (id, name, kind, location, criticality, personal_data, backup, depends_on, notes, reviewed_on) VALUES
 ('ita-workspace', 'Google Workspace (e-mail, Drive, Sala de Aula)', 'nuvem', 'Nuvem (Google)', 4, 'sim', 'nao_sei', 'Internet; contas de administrador',
  'Contas de todos os alunos, professores e funcionários.', date('now', '-3 hours')),
 ('ita-glpi', 'GLPI (chamados e inventário)', 'sistema', NULL, 3, 'sim', 'nao_sei', 'Servidor do GLPI; internet',
  'Chamados de toda a escola e inventário de equipamentos.', date('now', '-3 hours')),
 ('ita-uniflow', 'UniFlow (Cloudflare)', 'nuvem', 'Nuvem (Cloudflare)', 3, 'sim', 'sim', 'Google (login); GLPI',
  'Backup do banco: npm run backup (pasta UniFlow-backups).', date('now', '-3 hours')),
 ('ita-internet', 'Firewall e link de internet', 'rede', NULL, 4, 'nao', 'nao_se_aplica', 'Operadora de internet',
  'Sem internet param e-mail, Sala de Aula, GLPI e UniFlow.', date('now', '-3 hours'));

INSERT OR IGNORE INTO it_asset_risks (id, asset_id, title, likelihood, impact, status, treatment) VALUES
 ('itr-workspace-admin', 'ita-workspace', 'Conta de administrador invadida (senha vazada ou phishing)', 2, 3, 'tratando',
  'Verificação em 2 etapas para todos os administradores (item do checklist de Segurança).'),
 ('itr-internet-queda', 'ita-internet', 'Queda do link de internet durante as aulas', 2, 3, 'aberto',
  'Avaliar um segundo link de outra operadora.');
