-- Cambios de estructura aplicados por el Agente IA (ticket #1096, autorepuestos-felix-bogado). Ya están en la base.

-- Registrar préstamos recibidos (deudas) sin generar movimientos de caja
create table if not exists autorepuestosfelix.prestamos (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, prestamista text not null, monto numeric not null check (monto > 0), fecha date not null, fecha_vencimiento date, tasa_interes numeric not null default 0, observaciones text, estado text not null default 'activo', created_at timestamptz not null default now());
grant TRIGGER, REFERENCES, TRUNCATE, INSERT, DELETE, UPDATE, SELECT on "autorepuestosfelix".prestamos to anon;
grant DELETE, INSERT, SELECT, UPDATE, TRUNCATE, REFERENCES, TRIGGER on "autorepuestosfelix".prestamos to authenticated;
grant INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT on "autorepuestosfelix".prestamos to service_role;
alter table "autorepuestosfelix".prestamos enable row level security;
create policy prestamos_delete_1 on "autorepuestosfelix".prestamos for delete to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy prestamos_insert_2 on "autorepuestosfelix".prestamos for insert to public with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy prestamos_select_3 on "autorepuestosfelix".prestamos for select to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy prestamos_update_4 on "autorepuestosfelix".prestamos for update to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id)) with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));

-- Pagos de préstamos separando capital e interés
create table if not exists autorepuestosfelix.prestamo_pagos (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, prestamo_id uuid not null references autorepuestosfelix.prestamos(id), fecha date not null, monto_capital numeric not null default 0 check (monto_capital >= 0), monto_interes numeric not null default 0 check (monto_interes >= 0), observaciones text, created_at timestamptz not null default now());
grant TRIGGER, REFERENCES, TRUNCATE, INSERT, DELETE, UPDATE, SELECT on "autorepuestosfelix".prestamo_pagos to anon;
grant DELETE, INSERT, SELECT, UPDATE, TRUNCATE, REFERENCES, TRIGGER on "autorepuestosfelix".prestamo_pagos to authenticated;
grant INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT on "autorepuestosfelix".prestamo_pagos to service_role;
alter table "autorepuestosfelix".prestamo_pagos enable row level security;
create policy prestamo_pagos_delete_1 on "autorepuestosfelix".prestamo_pagos for delete to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy prestamo_pagos_insert_2 on "autorepuestosfelix".prestamo_pagos for insert to public with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy prestamo_pagos_select_3 on "autorepuestosfelix".prestamo_pagos for select to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy prestamo_pagos_update_4 on "autorepuestosfelix".prestamo_pagos for update to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id)) with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
