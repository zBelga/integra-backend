-- ═══════════════════════════════════════════════════════════════════════
--  ÍNTEGRA — Separa o Gerador de documentos da Segurança (EPI)
--  Quem podia ver "seguranca.epis" passa a ver também
--  "gerador.documentos" (mesmas permissões e extras). Quem já tem
--  "gerador.documentos" não é alterado. Pode rodar mais de uma vez.
--
--  COMO USAR: Supabase > SQL Editor > cole tudo > Run.
-- ═══════════════════════════════════════════════════════════════════════
insert into cargos_telas (id, empresa_id, cargo_id, modulo, tela, ver, criar, editar, excluir, extras, created_at, updated_at)
select 'ct-gerador-' || s.cargo_id, s.empresa_id, s.cargo_id, 'gerador', 'documentos', s.ver, s.criar, s.editar, s.excluir, s.extras, now(), now()
from cargos_telas s
where s.modulo = 'seguranca' and s.tela = 'epis'
  and not exists (
    select 1 from cargos_telas g
    where g.cargo_id = s.cargo_id and g.modulo = 'gerador' and g.tela = 'documentos'
  );
