-- Time → Saída de pessoa (desligamento). Ideia 2 da pesquisa de TI escolar (dez/2026).
-- Quando alguém sai, a TI abre uma "saída": o UniFlow procura o que a pessoa tem
-- (empréstimos, kits Brain, Chromebooks, Cofre/VLANs, login, Escala) e vira uma
-- lista de passos. Passos com ação (devolver, tirar acesso, bloquear login) chamam
-- as rotas que já existem; os manuais (arquivar a conta Google...) só são marcados.
-- Módulo `team` (sem módulo novo): Time "editar" conduz, "ver" consulta.

CREATE TABLE offboardings (
  id TEXT PRIMARY KEY,
  person_name TEXT NOT NULL,
  person_email TEXT,
  user_id TEXT,                 -- usuário do UniFlow com esse e-mail, se existir
  last_day TEXT,                -- último dia (YYYY-MM-DD)
  glpi_ticket_id INTEGER,       -- chamado da fila Desligamento, se veio de lá
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'open', -- open | done
  created_by TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  finished_by TEXT,
  finished_at TEXT
);
CREATE INDEX idx_offboardings_status ON offboardings(status, created_at);
CREATE INDEX idx_offboardings_glpi ON offboardings(glpi_ticket_id);

CREATE TABLE offboarding_steps (
  id TEXT PRIMARY KEY,
  offboarding_id TEXT NOT NULL,
  code TEXT NOT NULL,           -- loan:<id> | brain:<id> | chromebook:<id> | vault | uniflow_login | shift:<id> | google_archive | custom:<uuid>
  label TEXT NOT NULL,
  detail TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  done_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_offboarding_steps_parent ON offboarding_steps(offboarding_id, sort);
CREATE UNIQUE INDEX idx_offboarding_steps_code ON offboarding_steps(offboarding_id, code);

-- Login bloqueado no UniFlow (a saída usa; Admin → Usuários mostra e desfaz).
ALTER TABLE users ADD COLUMN blocked_at TEXT;
