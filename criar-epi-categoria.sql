-- Categoria guardada em cada EPI do catálogo (Capacete, Óculos, Uniforme, Botas, Outros).
-- Quem não tem categoria gravada continua classificado pelo nome.
alter table epi_catalogo add column if not exists categoria text;
