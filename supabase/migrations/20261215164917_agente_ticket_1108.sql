-- Cambios de estructura aplicados por el Agente IA (ticket #1108, autorepuestos-felix-bogado). Ya están en la base.

-- Guardar fecha de cierre, resultado al cierre y desde cuándo contar compras en cada objetivo
alter table autorepuestosfelix.objetivos_compras add column if not exists finalizado_at timestamptz, add column if not exists comprado_final numeric, add column if not exists conteo_desde timestamptz;
