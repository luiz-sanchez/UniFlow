-- Fila de duplicatas do GLPI: com "solucionar automaticamente" ligado, o cron de
-- 1 minuto pergunta "quais ainda faltam solucionar?" (resolve_state IS NULL).
-- Sem índice o D1 lia a tabela inteira (883 linhas, todas já resolvidas) a cada
-- minuto ≈ 1 milhão de linhas/dia, 64% de todas as leituras (estudo de 23/11/2026).
-- Índice parcial: só guarda as pendentes → fila vazia = 0 linhas lidas.
CREATE INDEX IF NOT EXISTS idx_glpi_duplicate_tickets_pending
  ON glpi_duplicate_tickets(glpi_ticket_id) WHERE resolve_state IS NULL;
