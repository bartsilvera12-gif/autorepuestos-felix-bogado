-- Cambios de estructura aplicados por el Agente IA (ticket #781, autorepuestos-felix-bogado). Ya están en la base.

-- Guardar los objetivos de compras por período para Finanzas > Objetivos
create table if not exists autorepuestosfelix.objetivos_compras (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, nombre text not null default 'Objetivo de compras', monto_objetivo numeric not null check (monto_objetivo > 0), fecha_desde date not null, fecha_hasta date not null, activo boolean not null default true, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
grant TRIGGER, REFERENCES, TRUNCATE, INSERT, DELETE, UPDATE, SELECT on "autorepuestosfelix".objetivos_compras to anon;
grant DELETE, INSERT, SELECT, UPDATE, TRUNCATE, REFERENCES, TRIGGER on "autorepuestosfelix".objetivos_compras to authenticated;
grant INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT on "autorepuestosfelix".objetivos_compras to service_role;
alter table "autorepuestosfelix".objetivos_compras enable row level security;
create policy objetivos_compras_delete_1 on "autorepuestosfelix".objetivos_compras for delete to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy objetivos_compras_insert_2 on "autorepuestosfelix".objetivos_compras for insert to public with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy objetivos_compras_select_3 on "autorepuestosfelix".objetivos_compras for select to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy objetivos_compras_update_4 on "autorepuestosfelix".objetivos_compras for update to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id)) with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
