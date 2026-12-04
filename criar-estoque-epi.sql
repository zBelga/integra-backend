-- ═══════════════════════════════════════════════════════════════════════
--  ÍNTEGRA — Segurança: Estoque de EPI
--  Saldo e estoque mínimo por EPI do catálogo, mais o histórico de
--  entradas e saídas (lançadas à mão).
--
--  COMO USAR: Supabase > SQL Editor > cole tudo > Run.
--  Pode rodar mais de uma vez: não duplica nada.
--
--  O QUE CRIA
--    epi_estoque     — saldo atual e estoque mínimo de cada EPI
--    epi_movimentos  — histórico de entradas e saídas
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists epi_estoque (
  id          text primary key,
  empresa_id  text not null,
  epi_id      text not null,
  saldo       integer not null default 0,
  minimo      integer not null default 0,
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);
create unique index if not exists epi_estoque_uk on epi_estoque (empresa_id, epi_id);

create table if not exists epi_movimentos (
  id                 text primary key,
  empresa_id         text not null,
  epi_id             text not null,
  tipo               text not null check (tipo in ('entrada', 'saida')),
  quantidade         integer not null check (quantidade > 0),
  data               date not null,
  colaborador_nome   text default '',
  observacao         text default '',
  lancado_por        text default '',
  created_at         timestamptz default now()
);
create index if not exists epi_movimentos_epi on epi_movimentos (empresa_id, epi_id, data);
