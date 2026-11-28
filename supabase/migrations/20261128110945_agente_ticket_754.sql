-- Cambios de estructura aplicados por el Agente IA (ticket #754, autorepuestos-felix-bogado). Ya están en la base.

-- Vincular la factura electrónica con la venta que la originó para no duplicarla
alter table autorepuestosfelix.facturas add column if not exists venta_id uuid;

-- Una sola factura vigente por venta
create unique index if not exists facturas_venta_id_uniq on autorepuestosfelix.facturas (venta_id) where venta_id is not null and anulado_at is null;
