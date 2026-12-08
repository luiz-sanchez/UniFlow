-- Gestão → Apps aprovados (ideia 6 da pesquisa de TI escolar, 08/12/2026).
-- Catálogo dos apps/sites que podem ser usados com os alunos, com a análise de
-- privacidade (LGPD: dados de menores). Qualquer pessoa pede análise de um app
-- novo (entra "em análise"); a TI decide. Professores consultam pelo Portal.
CREATE TABLE IF NOT EXISTS app_catalog (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT,
  category TEXT NOT NULL DEFAULT 'outro',   -- ensino | avaliacao | comunicacao | produtividade | ia | outro
  audience TEXT,                             -- lista separada por vírgula: alunos,professores,administrativo
  min_age INTEGER,                           -- idade mínima de uso (termos do app)
  cost TEXT,                                 -- gratuito | freemium | pago
  status TEXT NOT NULL DEFAULT 'analise',    -- aprovado | restricoes | analise | nao_aprovado
  restrictions TEXT,                         -- restrição (aprovado com restrições) ou motivo (não aprovado)
  privacy TEXT,                              -- JSON: respostas sim/nao/nao_sei da análise
  description TEXT,                          -- para que serve
  reviewed_at TEXT,
  reviewed_by TEXT,
  review_due TEXT,                           -- revisar a análise até (AAAA-MM-DD)
  requested_by TEXT,                         -- quem pediu a análise (NULL = cadastrado pela TI)
  request_purpose TEXT,
  request_audience TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_by TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_app_catalog_status ON app_catalog(status, name);
CREATE INDEX IF NOT EXISTS idx_app_catalog_requested ON app_catalog(requested_by, created_at);
CREATE INDEX IF NOT EXISTS idx_app_catalog_review ON app_catalog(review_due);

-- Os apps do Google for Education que a escola já usa (editáveis pela tela).
INSERT OR IGNORE INTO app_catalog (id, name, url, category, audience, min_age, cost, status, restrictions, privacy, description, reviewed_at, review_due) VALUES
 ('app-classroom', 'Google Sala de Aula (Classroom)', 'https://classroom.google.com', 'ensino', 'alunos,professores', NULL, 'gratuito', 'aprovado',
  'Usar só com a conta da escola.', '{"students_data":"sim","minors":"sim","google_login":"sim","policy_pt":"sim","ads":"nao","delete_data":"sim","abroad":"sim"}',
  'Turmas, atividades, entregas e notas.', datetime('now'), date('now', '+1 year')),
 ('app-drive', 'Google Drive', 'https://drive.google.com', 'produtividade', 'alunos,professores,administrativo', NULL, 'gratuito', 'aprovado',
  'Usar só com a conta da escola. Não compartilhar arquivos de alunos com contas de fora.', '{"students_data":"sim","minors":"sim","google_login":"sim","policy_pt":"sim","ads":"nao","delete_data":"sim","abroad":"sim"}',
  'Guardar e compartilhar arquivos.', datetime('now'), date('now', '+1 year')),
 ('app-docs', 'Google Docs, Planilhas e Apresentações', 'https://docs.google.com', 'produtividade', 'alunos,professores,administrativo', NULL, 'gratuito', 'aprovado',
  'Usar só com a conta da escola.', '{"students_data":"sim","minors":"sim","google_login":"sim","policy_pt":"sim","ads":"nao","delete_data":"sim","abroad":"sim"}',
  'Textos, planilhas e slides feitos em grupo.', datetime('now'), date('now', '+1 year')),
 ('app-forms', 'Google Formulários', 'https://forms.google.com', 'avaliacao', 'alunos,professores,administrativo', NULL, 'gratuito', 'aprovado',
  'Usar só com a conta da escola. Não pedir CPF nem dados de saúde no formulário.', '{"students_data":"sim","minors":"sim","google_login":"sim","policy_pt":"sim","ads":"nao","delete_data":"sim","abroad":"sim"}',
  'Questionários, provas e pesquisas.', datetime('now'), date('now', '+1 year')),
 ('app-meet', 'Google Meet', 'https://meet.google.com', 'comunicacao', 'alunos,professores,administrativo', NULL, 'gratuito', 'aprovado',
  'Usar só com a conta da escola. Gravar aula só avisando a turma.', '{"students_data":"sim","minors":"sim","google_login":"sim","policy_pt":"sim","ads":"nao","delete_data":"sim","abroad":"sim"}',
  'Aulas e reuniões por vídeo.', datetime('now'), date('now', '+1 year'));

-- Módulo novo: nível para os cargos que já existem (sem isso só o Super Admin vê).
-- Professor fica "none": consulta pelo Portal do Professor (rota aberta a quem está logado).
UPDATE roles SET permissions = json_set(permissions, '$.apps', 'edit') WHERE id IN ('role-super-admin', 'role-gestor', 'role-analista', 'role-impressoras');
UPDATE roles SET permissions = json_set(permissions, '$.apps', 'view') WHERE id IN ('role-colaborador', 'role-auditor');
UPDATE roles SET permissions = json_set(permissions, '$.apps', 'none') WHERE id IN ('role-professor');
