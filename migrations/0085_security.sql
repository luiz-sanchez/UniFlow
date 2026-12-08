-- Gestão → Segurança (ideia 5 da pesquisa de TI escolar, 08/12/2026).
-- Três partes: checklist com prazos (o que a CISA recomenda para escolas + as
-- políticas PRC-TI), e-mails suspeitos reportados por qualquer pessoa e alertas
-- da Central de alertas do Google Admin. Módulo novo `security`.

-- Checklist. Item que se repete (every_months) volta sozinho: ao marcar como
-- feito, a vez fica no histórico e o prazo anda.
CREATE TABLE IF NOT EXISTS security_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  details TEXT,
  area TEXT NOT NULL DEFAULT 'outro',   -- acesso | backup | atualizacao | resposta | pessoas | outro
  policy TEXT,                          -- código da política (ex.: PRC-TI-013)
  owner_id TEXT,                        -- responsável (users.id)
  due_on TEXT,                          -- prazo AAAA-MM-DD
  every_months INTEGER,                 -- repete a cada N meses (NULL = uma vez só)
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | andamento | feito
  evidence TEXT,                        -- como foi feito (texto ou link)
  last_done_on TEXT,
  last_done_by TEXT,
  notified_due TEXT,                    -- prazo do último aviso de atraso (1 aviso por prazo)
  sort INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_by TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_security_tasks_due ON security_tasks(status, due_on);

CREATE TABLE IF NOT EXISTS security_task_log (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  done_on TEXT NOT NULL,
  done_by TEXT,
  evidence TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_security_task_log_task ON security_task_log(task_id, done_on);

-- E-mail suspeito reportado por qualquer pessoa logada; a TI responde.
CREATE TABLE IF NOT EXISTS phishing_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  sender TEXT,
  subject TEXT,
  received_on TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'novo',  -- novo | golpe | seguro | simulacao
  answer TEXT,
  answered_by TEXT,
  answered_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_phishing_reports_status ON phishing_reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_phishing_reports_reporter ON phishing_reports(reporter_id, created_at);

-- Simulações de phishing feitas FORA do UniFlow (só o resultado, digitado à mão).
CREATE TABLE IF NOT EXISTS phishing_campaigns (
  id TEXT PRIMARY KEY,
  held_on TEXT NOT NULL,
  name TEXT NOT NULL,
  recipients INTEGER,
  clicked INTEGER,
  reported INTEGER,
  notes TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_phishing_campaigns_held ON phishing_campaigns(held_on);

-- Cópia dos alertas da Central de alertas do Google (só leitura no Google).
CREATE TABLE IF NOT EXISTS google_alerts (
  alert_id TEXT PRIMARY KEY,
  type TEXT,
  source TEXT,
  severity TEXT,
  email TEXT,
  create_time TEXT,
  details TEXT,                         -- JSON do Google, cortado em 4 KB
  seen_at TEXT,
  seen_by TEXT,
  fetched_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_google_alerts_time ON google_alerts(create_time);

-- Itens iniciais (editáveis pela tela). Prazos a partir de hoje.
INSERT OR IGNORE INTO security_tasks (id, title, details, area, policy, due_on, every_months, sort) VALUES
 ('sec-mfa-admins', 'Verificação em 2 etapas em todo administrador do Google',
  'Conferir no Google Admin (Segurança → Verificação em duas etapas) que toda conta com cargo de administrador tem a verificação ligada. Anotar quantas contas foram conferidas.',
  'acesso', 'PRC-TI-013', date('now', '+30 days'), 6, 1),
 ('sec-backup-restore', 'Testar a restauração do backup',
  'Restaurar de verdade um arquivo ou sistema a partir do backup guardado fora da rede e anotar quanto tempo levou.',
  'backup', 'PRC-TI-014', date('now', '+30 days'), 3, 2),
 ('sec-backup-offline', 'Backup separado da rede',
  'Garantir que existe uma cópia que um ataque na rede não alcança (desconectada ou imutável).',
  'backup', 'PRC-TI-014', date('now', '+45 days'), 12, 3),
 ('sec-patch-kev', 'Aplicar primeiro as correções das falhas já exploradas',
  'Conferir servidores, firewall e equipamentos de rede contra a lista de falhas exploradas (CISA KEV) e aplicar as atualizações que faltam.',
  'atualizacao', 'PRC-TI-016', date('now', '+30 days'), 1, 4),
 ('sec-incident-plan', 'Plano de resposta a ataque escrito e revisado',
  'Revisar o plano (quem avisar, o que desligar, como restaurar) e deixar uma cópia impressa fora dos computadores.',
  'resposta', 'PRC-TI-011', date('now', '+60 days'), 12, 5),
 ('sec-admin-review', 'Revisar quem é administrador',
  'Listar quem é administrador no Google Admin, no GLPI e nos servidores; tirar quem não precisa mais.',
  'acesso', 'PRC-TI-013', date('now', '+60 days'), 6, 6),
 ('sec-vault-review', 'Revisar quem tem acesso ao Cofre de Senhas',
  'Abrir Cofre → "Quem tem acesso" e os cargos com o Cofre liberado; tirar quem não precisa mais.',
  'acesso', 'PRC-TI-013', date('now', '+60 days'), 6, 7);

-- Módulo novo: dá o nível aos cargos que já existem (sem isso só o Super Admin vê).
UPDATE roles SET permissions = json_set(permissions, '$.security', 'edit') WHERE id IN ('role-super-admin', 'role-gestor');
UPDATE roles SET permissions = json_set(permissions, '$.security', 'view') WHERE id IN ('role-analista', 'role-auditor', 'role-impressoras');
UPDATE roles SET permissions = json_set(permissions, '$.security', 'none') WHERE id IN ('role-colaborador', 'role-professor');
