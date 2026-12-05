-- Cambios de estructura aplicados por el Agente IA (ticket #990, autorepuestos-felix-bogado). Ya están en la base.

-- Permitir anular pagos a proveedores conservando el registro y el motivo.
ALTER TABLE autorepuestosfelix.compras_pagos ADD COLUMN IF NOT EXISTS estado text NOT NULL DEFAULT 'activo', ADD COLUMN IF NOT EXISTS monto_original numeric, ADD COLUMN IF NOT EXISTS anulado_at timestamptz, ADD COLUMN IF NOT EXISTS anulado_motivo text, ADD COLUMN IF NOT EXISTS anulado_por text;

-- Guardar el historial de ediciones y anulaciones de pagos a proveedores.
CREATE TABLE autorepuestosfelix.compras_pagos_historial (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL, pago_id uuid NOT NULL, numero_control text, proveedor_nombre text, accion text NOT NULL, monto_anterior numeric, monto_nuevo numeric, motivo text, usuario_nombre text, created_at timestamptz NOT NULL DEFAULT now());
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "autorepuestosfelix".compras_pagos_historial to authenticated;
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "autorepuestosfelix".compras_pagos_historial to service_role;
alter table "autorepuestosfelix".compras_pagos_historial enable row level security;
create policy compras_pagos_historial_delete_1 on "autorepuestosfelix".compras_pagos_historial for delete to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy compras_pagos_historial_insert_2 on "autorepuestosfelix".compras_pagos_historial for insert to public with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy compras_pagos_historial_select_3 on "autorepuestosfelix".compras_pagos_historial for select to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id));
create policy compras_pagos_historial_update_4 on "autorepuestosfelix".compras_pagos_historial for update to public using (autorepuestosfelix.puede_acceder_empresa(empresa_id)) with check (autorepuestosfelix.puede_acceder_empresa(empresa_id));
