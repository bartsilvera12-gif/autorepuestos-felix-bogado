-- Cambios de estructura aplicados por el Agente IA (ticket #792, autorepuestos-felix-bogado). Ya están en la base.

-- Catálogo de categorías de gastos administrable
create table if not exists autorepuestosfelix.gasto_categorias (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, nombre text not null, activo boolean not null default true, created_at timestamptz not null default now());
grant TRIGGER, REFERENCES, TRUNCATE, INSERT, DELETE, UPDATE, SELECT on "autorepuestosfelix".gasto_categorias to anon;
grant DELETE, INSERT, SELECT, UPDATE, TRUNCATE, REFERENCES, TRIGGER on "autorepuestosfelix".gasto_categorias to authenticated;
grant INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT on "autorepuestosfelix".gasto_categorias to service_role;
alter table "autorepuestosfelix".gasto_categorias enable row level security;
create policy gasto_categorias_delete_1 on "autorepuestosfelix".gasto_categorias for delete to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy gasto_categorias_insert_2 on "autorepuestosfelix".gasto_categorias for insert to public with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy gasto_categorias_select_3 on "autorepuestosfelix".gasto_categorias for select to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy gasto_categorias_update_4 on "autorepuestosfelix".gasto_categorias for update to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id)) with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
