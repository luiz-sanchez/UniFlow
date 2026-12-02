-- Estoque de insumos vira módulo próprio, `supplies` (02/12/2026, pedido do Luiz):
-- o responsável pelas impressoras administra o estoque; colaboradores e analistas
-- só registram trocas. Ver = consultar + registrar troca · Editar = entradas,
-- ajustes, transferências, cadastro e ordem.

-- Cargos existentes: Super Admin e Gestor administram; Professor não vê;
-- todo o resto (Analista, Colaborador, Auditor, cargos criados no Admin) registra troca.
UPDATE roles SET permissions = json_set(permissions, '$.supplies',
  CASE WHEN id IN ('role-super-admin', 'role-gestor') THEN 'edit'
       WHEN id = 'role-professor' THEN 'none'
       ELSE 'view' END);

-- Cargo novo: Responsável de Impressoras = o mesmo acesso do Analista + administra
-- Impressoras e o Estoque. Quem vai ter o cargo: Admin → Usuários.
INSERT INTO roles (id, name, description, system_role, scope, permissions, is_locked, order_index)
SELECT 'role-impressoras', 'Responsável de Impressoras',
  'Mesmo acesso do Analista e administra o Estoque de insumos (entradas, ajustes, transferências e cadastro)',
  system_role, scope, json_set(json_set(permissions, '$.supplies', 'edit'), '$.printers', 'edit'), 0, order_index
FROM roles WHERE id = 'role-analista' AND NOT EXISTS (SELECT 1 FROM roles WHERE id = 'role-impressoras');

-- Departamento que não vê Impressoras também não vê o Estoque (o teto valia pelo módulo antigo).
UPDATE departments SET module_limits = json_set(module_limits, '$.supplies', 'none')
WHERE module_limits IS NOT NULL AND json_extract(module_limits, '$.printers') = 'none';
