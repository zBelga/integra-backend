-- ═══════════════════════════════════════════════════════════════════════
--  ÍNTEGRA — Segurança: múltiplos estoques de EPI
--  Cada estoque (ex.: "Estoque obra 075") tem seu próprio saldo, mínimos
--  e histórico de entradas e saídas.
--
--  COMO USAR: Supabase > SQL Editor > cole tudo > Run.
--  Pode rodar mais de uma vez: não duplica nada.
--  Rodar DEPOIS de criar-estoque-epi.sql.
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists epi_estoques (
  id          text primary key,
  empresa_id  text not null,
  nome        text not null,
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);
create index if not exists epi_estoques_empresa on epi_estoques (empresa_id);

alter table epi_estoque    add column if not exists estoque_id text;
alter table epi_movimentos add column if not exists estoque_id text;

drop index if exists epi_estoque_uk;
create unique index if not exists epi_estoque_item_uk on epi_estoque (empresa_id, estoque_id, epi_id);

create index if not exists epi_movimentos_estoque on epi_movimentos (empresa_id, estoque_id, epi_id, data);
