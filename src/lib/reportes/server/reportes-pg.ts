/**
 * Agregados SQL server-side para el módulo Reportes (schema reservacaacupe).
 * Fase 1: Estado de cuenta + Proveedores. Solo lectura sobre
 * ventas / compras / gastos / proveedores. Mismo patrón de pool que compras-pg.
 *
 * `start`/`end` = límites timestamptz del mes (para ventas/compras, fecha tz).
 * `mesInicio` = "YYYY-MM-01" (para gastos.fecha que es DATE).
 *
 * NOTA — modelo de compras de Reserva (PLANO): una compra multiproducto son N
 * filas en `compras` que comparten `numero_control` (no hay tabla `compras_items`).
 * Por eso, para contar "compras" reales se agrupa/cuenta por `numero_control`,
 * mientras que los SUM(total) ya son correctos (suman los totales de línea).
 */
import { getChatPostgresPool, quoteSchemaTable } from "@/lib/supabase/chat-pg-pool";
import { assertAllowedChatDataSchema } from "@/lib/supabase/chat-data-schema";
import type {
  EstadoCuentaReporte,
  MovimientoEstadoCuenta,
  ProveedoresReporte,
  ProveedorReporteRow,
  ComprasReporte,
  CompraReporteRow,
  ItemCompradoRow,
  CompraProveedorTotal,
  CompraProductoTotal,
  VentasReporte,
  VentaReporteRow,
  ItemVendidoRow,
  VentaProductoTotal,
  TipoPrecioReporte,
  ConciliacionReporte,
  ConciliacionAgrupado,
  ConciliacionMovRow,
  ProductosMasVendidosReporte,
  ProductoMasVendidoRow,
  OrdenProductosMasVendidos,
} from "@/lib/reportes/types";

function pool() {
  const p = getChatPostgresPool();
  if (!p) throw new Error("Pool no disponible.");
  return p;
}

export interface MesBounds {
  mes: string;
  start: string;
  end: string;
  mesInicio: string; // YYYY-MM-01
  /** Rango personalizado (YYYY-MM-DD) para gastos; si falta, se usa el mes. */
  desde?: string;
  hasta?: string;
}

const num = (v: unknown): number => Number(v ?? 0) || 0;

// ── Estado de cuenta ─────────────────────────────────────────────────────────

export async function getEstadoCuenta(
  schemaRaw: string,
  empresaId: string,
  b: MesBounds
): Promise<EstadoCuentaReporte> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tVentas = quoteSchemaTable(schema, "ventas");
  const tCompras = quoteSchemaTable(schema, "compras");
  const tGastos = quoteSchemaTable(schema, "gastos");
  const tCajaMov = quoteSchemaTable(schema, "caja_movimientos");
  const p = pool();
  const gDesde = b.desde ?? b.mesInicio;
  const gHasta =
    b.hasta ??
    (() => {
      const [y, m] = b.mesInicio.split("-").map(Number);
      return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // último día del mes
    })();

  const ventasQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(total),0)::float8 AS total FROM ${tVentas}
      WHERE empresa_id=$1::uuid AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
        AND COALESCE(estado,'') <> 'anulada'`,
    [empresaId, b.start, b.end]
  );
  const comprasQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(total),0)::float8 AS total FROM ${tCompras}
      WHERE empresa_id=$1::uuid AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
        AND COALESCE(estado,'') <> 'anulada'`,
    [empresaId, b.start, b.end]
  );
  const gastosQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(monto),0)::float8 AS total FROM ${tGastos}
      WHERE empresa_id=$1::uuid AND fecha>=$2::date AND fecha < ($3::date + interval '1 day')`,
    [empresaId, gDesde, gHasta]
  );
  const porCobrarQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(total),0)::float8 AS total FROM ${tVentas}
      WHERE empresa_id=$1::uuid AND tipo_venta='CREDITO' AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
        AND COALESCE(estado,'') <> 'anulada'`,
    [empresaId, b.start, b.end]
  );
  const porPagarQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(total),0)::float8 AS total FROM ${tCompras}
      WHERE empresa_id=$1::uuid AND tipo_pago='credito' AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
        AND COALESCE(estado,'') <> 'anulada'`,
    [empresaId, b.start, b.end]
  );
  // Compras agrupadas por numero_control (modelo plano): una fila por compra real.
  const movsQ = p.query<MovimientoEstadoCuenta>(
    `SELECT fecha, tipo, referencia, descripcion, entrada, salida FROM (
        SELECT fecha, 'Venta'::text AS tipo, numero_control AS referencia,
               'Venta a cliente'::text AS descripcion, total::float8 AS entrada, 0::float8 AS salida
          FROM ${tVentas}
         WHERE empresa_id=$1::uuid AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
           AND COALESCE(estado,'') <> 'anulada'
        UNION ALL
        SELECT MIN(fecha) AS fecha, 'Compra'::text, numero_control,
               MIN(proveedor_nombre), 0::float8, SUM(total)::float8
          FROM ${tCompras}
         WHERE empresa_id=$1::uuid AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
           AND COALESCE(estado,'') <> 'anulada'
         GROUP BY numero_control
        UNION ALL
        SELECT fecha::timestamptz, 'Gasto'::text, COALESCE(categoria,''),
               COALESCE(descripcion,''), 0::float8, monto::float8
          FROM ${tGastos}
         WHERE empresa_id=$1::uuid AND fecha>=$4::date AND fecha < ($5::date + interval '1 day')
        UNION ALL
        SELECT COALESCE(fecha::timestamptz, created_at), 'Otros ingresos'::text, ''::text,
               concepto || COALESCE(' — ' || NULLIF(observacion,''), ''), monto::float8, 0::float8
          FROM ${tCajaMov}
         WHERE empresa_id=$1::uuid AND categoria='otros_ingresos' AND tipo='ingreso'
           AND COALESCE(fecha, (created_at AT TIME ZONE 'America/Asuncion')::date) >= $4::date
           AND COALESCE(fecha, (created_at AT TIME ZONE 'America/Asuncion')::date) < ($5::date + interval '1 day')
      ) m ORDER BY fecha ASC`,
    [empresaId, b.start, b.end, gDesde, gHasta]
  );
  const otrosQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(monto),0)::float8 AS total FROM ${tCajaMov}
      WHERE empresa_id=$1::uuid AND categoria='otros_ingresos' AND tipo='ingreso'
        AND COALESCE(fecha, (created_at AT TIME ZONE 'America/Asuncion')::date) >= $2::date
        AND COALESCE(fecha, (created_at AT TIME ZONE 'America/Asuncion')::date) < ($3::date + interval '1 day')`,
    [empresaId, gDesde, gHasta]
  );

  // Préstamos recibidos (deuda): no son ingresos por ventas ni tocan caja.
  // Saldo = deuda total vigente (todas las fechas); pagos y préstamos del período como movimientos informativos.
  const tPrest = quoteSchemaTable(schema, "prestamos");
  const tPrestPagos = quoteSchemaTable(schema, "prestamo_pagos");
  const prestSaldoQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(pr.monto - COALESCE(pg.cap,0)),0)::float8 AS total
       FROM ${tPrest} pr
       LEFT JOIN (SELECT prestamo_id, SUM(monto_capital) AS cap FROM ${tPrestPagos} GROUP BY prestamo_id) pg
         ON pg.prestamo_id = pr.id
      WHERE pr.empresa_id=$1::uuid`,
    [empresaId]
  );
  const prestPagosQ = p.query<{ total: number }>(
    `SELECT COALESCE(SUM(monto_capital + monto_interes),0)::float8 AS total FROM ${tPrestPagos}
      WHERE empresa_id=$1::uuid AND fecha>=$2::date AND fecha < ($3::date + interval '1 day')`,
    [empresaId, gDesde, gHasta]
  );
  const prestMovsQ = p.query<MovimientoEstadoCuenta>(
    `SELECT fecha, tipo, referencia, descripcion, entrada, salida FROM (
        SELECT pr.fecha::timestamptz AS fecha, 'Préstamo recibido'::text AS tipo, pr.prestamista AS referencia,
               ('Deuda registrada por Gs. ' || to_char(pr.monto,'FM999G999G999G990') || ' (no es ingreso ni entra a caja)')::text AS descripcion,
               0::float8 AS entrada, 0::float8 AS salida
          FROM ${tPrest} pr
         WHERE pr.empresa_id=$1::uuid AND pr.fecha>=$2::date AND pr.fecha < ($3::date + interval '1 day')
        UNION ALL
        SELECT pg.fecha::timestamptz, 'Pago de préstamo (capital)'::text, pr.prestamista,
               COALESCE(pg.observaciones,'')::text, 0::float8, pg.monto_capital::float8
          FROM ${tPrestPagos} pg JOIN ${tPrest} pr ON pr.id = pg.prestamo_id
         WHERE pg.empresa_id=$1::uuid AND pg.monto_capital > 0 AND pg.fecha>=$2::date AND pg.fecha < ($3::date + interval '1 day')
        UNION ALL
        SELECT pg.fecha::timestamptz, 'Pago de préstamo (interés)'::text, pr.prestamista,
               COALESCE(pg.observaciones,'')::text, 0::float8, pg.monto_interes::float8
          FROM ${tPrestPagos} pg JOIN ${tPrest} pr ON pr.id = pg.prestamo_id
         WHERE pg.empresa_id=$1::uuid AND pg.monto_interes > 0 AND pg.fecha>=$2::date AND pg.fecha < ($3::date + interval '1 day')
      ) m`,
    [empresaId, gDesde, gHasta]
  );

  const [ventas, compras, gastos, porCobrar, porPagar, movs, otros, prestSaldo, prestPagos, prestMovs] = await Promise.all([
    ventasQ, comprasQ, gastosQ, porCobrarQ, porPagarQ, movsQ, otrosQ, prestSaldoQ, prestPagosQ, prestMovsQ,
  ]);

  const ingresosVentas = num(ventas.rows[0]?.total);
  const comprasTotal = num(compras.rows[0]?.total);
  const gastosTotal = num(gastos.rows[0]?.total);

  return {
    mes: b.mes,
    ingresosVentas,
    compras: comprasTotal,
    gastos: gastosTotal,
    otrosIngresos: num(otros.rows[0]?.total),
    resultado: ingresosVentas - comprasTotal - gastosTotal,
    // Los pagos de préstamos no están en gastos ni en caja_movimientos: no se duplican.
    balanceFinanciero:
      ingresosVentas - comprasTotal - gastosTotal + num(otros.rows[0]?.total) - num(prestPagos.rows[0]?.total),
    porCobrar: num(porCobrar.rows[0]?.total),
    porPagar: num(porPagar.rows[0]?.total),
    deudaPrestamos: num(prestSaldo.rows[0]?.total),
    pagosPrestamos: num(prestPagos.rows[0]?.total),
    movimientos: [...movs.rows, ...prestMovs.rows]
      .sort((a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime())
      .map((m) => ({
      fecha: m.fecha,
      tipo: m.tipo,
      referencia: m.referencia,
      descripcion: m.descripcion,
      entrada: num(m.entrada),
      salida: num(m.salida),
    })),
  };
}

// ── Proveedores ──────────────────────────────────────────────────────────────

export async function getReporteProveedores(
  schemaRaw: string,
  empresaId: string,
  b: MesBounds
): Promise<ProveedoresReporte> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tProv = quoteSchemaTable(schema, "proveedores");
  const tC = quoteSchemaTable(schema, "compras");
  const p = pool();

  const totalProvQ = p.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${tProv} WHERE empresa_id=$1::uuid`, [empresaId]);
  const mesQ = p.query<{ proveedores: number; total: number }>(
    `SELECT count(DISTINCT proveedor_id)::int AS proveedores, COALESCE(SUM(total),0)::float8 AS total
       FROM ${tC} WHERE empresa_id=$1::uuid AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
         AND COALESCE(estado,'') <> 'anulada'`,
    [empresaId, b.start, b.end]);
  // Última compra: total de la compra agrupada por numero_control (modelo plano).
  const ultimaQ = p.query<{ numero_control: string; proveedor_nombre: string; total: number; fecha: string }>(
    `SELECT numero_control, MIN(proveedor_nombre) AS proveedor_nombre,
            SUM(total)::float8 AS total, MAX(fecha) AS fecha
       FROM ${tC} WHERE empresa_id=$1::uuid AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
         AND COALESCE(estado,'') <> 'anulada'
      GROUP BY numero_control
      ORDER BY MAX(fecha) DESC LIMIT 1`, [empresaId, b.start, b.end]);
  // Proveedores con sus métricas del mes (LEFT JOIN para incluir los sin compras).
  // `cantidad` = compras reales (numero_control distintos), no líneas.
  const provListQ = p.query<ProveedorReporteRow>(
    `SELECT pr.id, pr.nombre, pr.ruc, pr.telefono,
            COALESCE(cc.cantidad,0)::int AS cantidad,
            COALESCE(cc.total,0)::float8 AS total,
            cc.ultima_compra
       FROM ${tProv} pr
       LEFT JOIN (
         SELECT proveedor_id,
                count(DISTINCT numero_control)::int AS cantidad,
                SUM(total)::float8 AS total,
                MAX(fecha) AS ultima_compra
           FROM ${tC} WHERE empresa_id=$1::uuid AND fecha>=$2::timestamptz AND fecha<=$3::timestamptz
             AND COALESCE(estado,'') <> 'anulada'
          GROUP BY proveedor_id
       ) cc ON cc.proveedor_id = pr.id
      WHERE pr.empresa_id=$1::uuid
      ORDER BY COALESCE(cc.total,0) DESC, pr.nombre ASC`,
    [empresaId, b.start, b.end]);

  const [totalProv, mes, ultima, provList] = await Promise.all([totalProvQ, mesQ, ultimaQ, provListQ]);

  const conCompras = num(mes.rows[0]?.proveedores);
  const totalComprado = num(mes.rows[0]?.total);

  return {
    mes: b.mes,
    totalProveedores: num(totalProv.rows[0]?.n),
    conCompras,
    totalComprado,
    compraPromedio: conCompras > 0 ? totalComprado / conCompras : 0,
    ultimaCompra: ultima.rows[0] ? { ...ultima.rows[0], total: num(ultima.rows[0].total) } : null,
    proveedores: provList.rows.map((r) => ({ ...r, cantidad: num(r.cantidad), total: num(r.total) })),
  };
}

// ── Compras (modelo PLANO: N filas en `compras` por numero_control) ───────────

export async function getReporteCompras(
  schemaRaw: string,
  empresaId: string,
  b: MesBounds
): Promise<ComprasReporte> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tC = quoteSchemaTable(schema, "compras");
  const p = pool();
  // Excluir compras anuladas — mismo criterio que ventas (ver getReporteVentas).
  const per = `c.empresa_id=$1::uuid AND c.fecha>=$2::timestamptz AND c.fecha<=$3::timestamptz AND COALESCE(c.estado,'') <> 'anulada'`;
  const args = [empresaId, b.start, b.end];

  // Totales: compras distintas (numero_control), líneas (count *) y total (suma de líneas).
  const totQ = p.query<{ compras: number; items: number; total: number }>(
    `SELECT count(DISTINCT numero_control)::int AS compras, count(*)::int AS items,
            COALESCE(SUM(total),0)::float8 AS total
       FROM ${tC} c WHERE ${per}`, args);
  // Compra más alta: total agrupado por numero_control.
  const masAltaQ = p.query<{ numero_control: string; proveedor_nombre: string; total: number }>(
    `SELECT numero_control, MIN(proveedor_nombre) AS proveedor_nombre, SUM(total)::float8 AS total
       FROM ${tC} c WHERE ${per} GROUP BY numero_control ORDER BY total DESC LIMIT 1`, args);
  const provMayorQ = p.query<{ proveedor_nombre: string; total: number }>(
    `SELECT proveedor_nombre, SUM(total)::float8 AS total FROM ${tC} c WHERE ${per}
      GROUP BY proveedor_id, proveedor_nombre ORDER BY total DESC LIMIT 1`, args);
  const prodCantQ = p.query<{ producto_nombre: string; cantidad: number }>(
    `SELECT producto_nombre, SUM(cantidad)::float8 AS cantidad FROM ${tC} c WHERE ${per}
      GROUP BY producto_id, producto_nombre ORDER BY cantidad DESC LIMIT 1`, args);
  const prodGastoQ = p.query<{ producto_nombre: string; gasto: number }>(
    `SELECT producto_nombre, SUM(total)::float8 AS gasto FROM ${tC} c WHERE ${per}
      GROUP BY producto_id, producto_nombre ORDER BY gasto DESC LIMIT 1`, args);
  // Total por proveedor (lista).
  const porProvQ = p.query<CompraProveedorTotal>(
    `SELECT proveedor_nombre, count(DISTINCT numero_control)::int AS compras, SUM(total)::float8 AS total
       FROM ${tC} c WHERE ${per} GROUP BY proveedor_id, proveedor_nombre ORDER BY total DESC`, args);
  // Total por producto (lista).
  const porProdQ = p.query<CompraProductoTotal>(
    `SELECT producto_nombre, SUM(cantidad)::float8 AS cantidad, SUM(total)::float8 AS gasto
       FROM ${tC} c WHERE ${per} GROUP BY producto_id, producto_nombre ORDER BY gasto DESC`, args);
  // Detalle por compra (agrupado por numero_control). tiene_comprobante = bool_or sobre las líneas.
  const comprasQ = p.query<CompraReporteRow>(
    `SELECT numero_control, MIN(fecha) AS fecha, MIN(proveedor_nombre) AS proveedor_nombre,
            count(*)::int AS items_count, SUM(subtotal)::float8 AS subtotal,
            SUM(monto_iva)::float8 AS monto_iva, SUM(total)::float8 AS total,
            MIN(tipo_pago) AS tipo_pago, MIN(nro_timbrado) AS nro_timbrado,
            bool_or(comprobante_storage_path IS NOT NULL) AS tiene_comprobante
       FROM ${tC} c WHERE ${per}
      GROUP BY numero_control ORDER BY MIN(fecha) DESC, numero_control DESC`, args);
  // Detalle por línea (una fila de compras = una línea).
  const itemsQ = p.query<ItemCompradoRow>(
    `SELECT numero_control, fecha, proveedor_nombre, producto_nombre,
            cantidad::float8 AS cantidad, costo_unitario::float8 AS costo_unitario,
            total::float8 AS total_linea
       FROM ${tC} c WHERE ${per} ORDER BY fecha DESC, numero_control DESC`, args);

  const [tot, masAlta, provMayor, prodCant, prodGasto, porProv, porProd, compras, items] =
    await Promise.all([totQ, masAltaQ, provMayorQ, prodCantQ, prodGastoQ, porProvQ, porProdQ, comprasQ, itemsQ]);

  return {
    mes: b.mes,
    totalComprado: num(tot.rows[0]?.total),
    cantidad: num(tot.rows[0]?.compras),
    cantidadItems: num(tot.rows[0]?.items),
    compraMasAlta: masAlta.rows[0]
      ? { numero_control: masAlta.rows[0].numero_control, proveedor_nombre: masAlta.rows[0].proveedor_nombre, total: num(masAlta.rows[0].total) }
      : null,
    proveedorMayor: provMayor.rows[0] ? { proveedor_nombre: provMayor.rows[0].proveedor_nombre, total: num(provMayor.rows[0].total) } : null,
    productoMasComprado: prodCant.rows[0] ? { producto_nombre: prodCant.rows[0].producto_nombre, cantidad: num(prodCant.rows[0].cantidad) } : null,
    productoMayorGasto: prodGasto.rows[0] ? { producto_nombre: prodGasto.rows[0].producto_nombre, gasto: num(prodGasto.rows[0].gasto) } : null,
    porProveedor: porProv.rows.map((r) => ({ ...r, compras: num(r.compras), total: num(r.total) })),
    porProducto: porProd.rows.map((r) => ({ ...r, cantidad: num(r.cantidad), gasto: num(r.gasto) })),
    compras: compras.rows.map((c) => ({
      ...c,
      items_count: num(c.items_count),
      subtotal: num(c.subtotal),
      monto_iva: num(c.monto_iva),
      total: num(c.total),
      nro_timbrado: c.nro_timbrado || null,
      tiene_comprobante: c.tiene_comprobante === true,
    })),
    items: items.rows.map((i) => ({
      ...i,
      cantidad: num(i.cantidad),
      costo_unitario: num(i.costo_unitario),
      total_linea: num(i.total_linea),
    })),
  };
}

// ── Ventas (cabecera `ventas` + líneas `ventas_items`, desglose por tipo_precio) ─

/** Normaliza tipo_precio (null/'' → minorista). */
const TP_SQL = `COALESCE(NULLIF(vi.tipo_precio,''),'minorista')`;
function normTipoPrecio(v: unknown): TipoPrecioReporte {
  return v === "mayorista" || v === "distribuidor" || v === "costo" ? v : "minorista";
}

export async function getReporteVentas(
  schemaRaw: string,
  empresaId: string,
  b: MesBounds
): Promise<VentasReporte> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tV = quoteSchemaTable(schema, "ventas");
  const tVI = quoteSchemaTable(schema, "ventas_items");
  const tCli = quoteSchemaTable(schema, "clientes");
  const p = pool();
  // Excluir ventas anuladas — de lo contrario el reporte queda inflado y no cuadra
  // con el dashboard (que sí filtra estado='anulada' en tenant-tables).
  const perV = `v.empresa_id=$1::uuid AND v.fecha>=$2::timestamptz AND v.fecha<=$3::timestamptz AND COALESCE(v.estado,'') <> 'anulada'`;
  const args = [empresaId, b.start, b.end];

  // Totales de cabecera.
  const totQ = p.query<{ ventas: number; total: number }>(
    `SELECT count(*)::int AS ventas, COALESCE(SUM(total),0)::float8 AS total
       FROM ${tV} v WHERE ${perV}`, args);
  // Ítems / unidades.
  const itemsTotQ = p.query<{ items: number; unidades: number }>(
    `SELECT count(*)::int AS items, COALESCE(SUM(vi.cantidad),0)::float8 AS unidades
       FROM ${tVI} vi JOIN ${tV} v ON v.id=vi.venta_id WHERE ${perV}`, args);
  // Desglose por tipo_precio (null → minorista).
  const tipoPrecioQ = p.query<{ tipo_precio: string; items: number; total: number }>(
    `SELECT ${TP_SQL} AS tipo_precio, count(*)::int AS items, COALESCE(SUM(vi.total_linea),0)::float8 AS total
       FROM ${tVI} vi JOIN ${tV} v ON v.id=vi.venta_id WHERE ${perV}
      GROUP BY ${TP_SQL}`, args);
  // Total por producto.
  const porProdQ = p.query<VentaProductoTotal>(
    `SELECT vi.producto_nombre, SUM(vi.cantidad)::float8 AS cantidad, SUM(vi.total_linea)::float8 AS total
       FROM ${tVI} vi JOIN ${tV} v ON v.id=vi.venta_id WHERE ${perV}
      GROUP BY vi.producto_id, vi.producto_nombre ORDER BY total DESC`, args);
  // Detalle de ventas (con cliente opcional).
  const ventasQ = p.query<VentaReporteRow>(
    `SELECT v.id, v.numero_control, v.fecha, c.nombre AS cliente, v.metodo_pago,
            (SELECT count(*) FROM ${tVI} vi WHERE vi.venta_id=v.id)::int AS items_count,
            v.total::float8 AS total
       FROM ${tV} v
       LEFT JOIN ${tCli} c ON c.id=v.cliente_id AND c.empresa_id=v.empresa_id
      WHERE ${perV} ORDER BY v.fecha DESC, v.numero_control DESC`, args);
  // Detalle por línea.
  const itemsQ = p.query<ItemVendidoRow>(
    `SELECT v.numero_control, v.fecha, vi.producto_nombre,
            vi.cantidad::float8 AS cantidad, vi.precio_venta::float8 AS precio_venta,
            vi.subtotal::float8 AS subtotal, vi.monto_iva::float8 AS monto_iva,
            vi.total_linea::float8 AS total_linea, ${TP_SQL} AS tipo_precio
       FROM ${tVI} vi JOIN ${tV} v ON v.id=vi.venta_id WHERE ${perV}
      ORDER BY v.fecha DESC, v.numero_control DESC`, args);

  const [tot, itemsTot, tipoPrecio, porProd, ventas, items] = await Promise.all([
    totQ, itemsTotQ, tipoPrecioQ, porProdQ, ventasQ, itemsQ]);

  const cantidadVentas = num(tot.rows[0]?.ventas);
  const totalVendido = num(tot.rows[0]?.total);
  const porTipoPrecio: Record<TipoPrecioReporte, { items: number; total: number }> = {
    minorista: { items: 0, total: 0 },
    mayorista: { items: 0, total: 0 },
    distribuidor: { items: 0, total: 0 },
    costo: { items: 0, total: 0 },
  };
  for (const r of tipoPrecio.rows) {
    porTipoPrecio[normTipoPrecio(r.tipo_precio)] = { items: num(r.items), total: num(r.total) };
  }

  return {
    mes: b.mes,
    totalVendido,
    cantidadVentas,
    cantidadItems: num(itemsTot.rows[0]?.items),
    ticketPromedio: cantidadVentas > 0 ? totalVendido / cantidadVentas : 0,
    unidadesVendidas: num(itemsTot.rows[0]?.unidades),
    porTipoPrecio,
    porProducto: porProd.rows.map((r) => ({ ...r, cantidad: num(r.cantidad), total: num(r.total) })),
    ventas: ventas.rows.map((v) => ({
      ...v,
      cliente: v.cliente || null,
      metodo_pago: v.metodo_pago || null,
      items_count: num(v.items_count),
      total: num(v.total),
    })),
    items: items.rows.map((i) => ({
      ...i,
      cantidad: num(i.cantidad),
      precio_venta: num(i.precio_venta),
      subtotal: num(i.subtotal),
      monto_iva: num(i.monto_iva),
      total_linea: num(i.total_linea),
      tipo_precio: normTipoPrecio(i.tipo_precio),
    })),
  };
}

// ── Conciliación bancaria (ventas del mes + detalle de cobro) ─────────────────

export async function getReporteConciliacion(
  schemaRaw: string,
  empresaId: string,
  b: MesBounds
): Promise<ConciliacionReporte> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tV = quoteSchemaTable(schema, "ventas");
  const tD = quoteSchemaTable(schema, "ventas_pagos_detalle");
  const tCob = quoteSchemaTable(schema, "cobros_clientes");
  const tCli = quoteSchemaTable(schema, "clientes");
  const tCxc = quoteSchemaTable(schema, "cuentas_por_cobrar");
  const tEnt = quoteSchemaTable(schema, "entidades_bancarias");
  const p = pool();
  const args = [empresaId, b.start, b.end];

  // Conciliación = SOLO movimientos bancarios (no efectivo): no hay nada que conciliar
  // en efectivo. Incluye el cobro de ventas contado (ventas_pagos_detalle) y los cobros
  // de cuentas por cobrar (cobros_clientes). El efectivo se excluye en todos lados.
  // Cada movimiento trae su estado de conciliación (pendiente|aprobado|rechazado).
  const movsCTE = `WITH movs AS (
      SELECT d.id::text AS id, 'venta'::text AS tipo, v.fecha AS fecha,
             v.numero_control AS numero, c.nombre AS cliente, d.metodo_pago AS metodo,
             COALESCE(NULLIF(d.entidad_nombre_snapshot,''),'(sin entidad)') AS entidad,
             eb.codigo AS entidad_codigo,
             d.referencia AS referencia, d.titular AS titular, d.monto::float8 AS monto,
             d.conciliacion_estado AS estado
        FROM ${tD} d
        JOIN ${tV} v ON v.id=d.venta_id AND v.empresa_id=d.empresa_id
        LEFT JOIN ${tCli} c ON c.id=v.cliente_id AND c.empresa_id=v.empresa_id
        LEFT JOIN ${tEnt} eb ON eb.id=d.entidad_bancaria_id AND eb.empresa_id=d.empresa_id
       WHERE d.empresa_id=$1::uuid AND v.fecha>=$2::timestamptz AND v.fecha<=$3::timestamptz
         AND d.metodo_pago IS NOT NULL AND d.metodo_pago <> 'efectivo'
         AND COALESCE(v.estado,'') <> 'anulada'
      UNION ALL
      SELECT cc.id::text AS id, 'cobro'::text AS tipo, cc.fecha_pago AS fecha,
             COALESCE(vc.numero_control, cta.numero_venta) AS numero, c.nombre AS cliente, cc.metodo_pago AS metodo,
             COALESCE(NULLIF(cc.entidad_nombre_snapshot,''),'(sin entidad)') AS entidad,
             eb.codigo AS entidad_codigo,
             cc.referencia AS referencia, cc.titular AS titular, cc.monto::float8 AS monto,
             cc.conciliacion_estado AS estado
        FROM ${tCob} cc
        LEFT JOIN ${tV} vc ON vc.id=cc.venta_id AND vc.empresa_id=cc.empresa_id
        LEFT JOIN ${tCxc} cta ON cta.id=cc.cuenta_por_cobrar_id AND cta.empresa_id=cc.empresa_id
        LEFT JOIN ${tCli} c ON c.id=cc.cliente_id AND c.empresa_id=cc.empresa_id
        LEFT JOIN ${tEnt} eb ON eb.id=cc.entidad_bancaria_id AND eb.empresa_id=cc.empresa_id
       WHERE cc.empresa_id=$1::uuid AND cc.fecha_pago>=$2::timestamptz AND cc.fecha_pago<=$3::timestamptz
         AND cc.metodo_pago IS NOT NULL AND cc.metodo_pago <> 'efectivo'
         AND COALESCE(vc.estado,'') <> 'anulada'
         AND COALESCE(cta.estado,'') <> 'anulada'
    )`;

  const movsQ = p.query<ConciliacionMovRow>(
    `${movsCTE} SELECT id, tipo, fecha, numero, cliente, metodo AS metodo_pago, entidad, entidad_codigo, referencia, titular, monto, estado FROM movs ORDER BY (estado='pendiente') DESC, fecha DESC`, args);
  const totQ = p.query<{ cantidad: number; total: number }>(
    `${movsCTE} SELECT count(*)::int AS cantidad, COALESCE(SUM(monto),0)::float8 AS total FROM movs`, args);
  const porMetodoQ = p.query<ConciliacionAgrupado>(
    `${movsCTE} SELECT metodo AS clave, count(*)::int AS cantidad, COALESCE(SUM(monto),0)::float8 AS total
       FROM movs GROUP BY metodo ORDER BY total DESC`, args);
  const porEntidadQ = p.query<ConciliacionAgrupado>(
    `${movsCTE} SELECT entidad AS clave, count(*)::int AS cantidad, COALESCE(SUM(monto),0)::float8 AS total
       FROM movs GROUP BY entidad ORDER BY total DESC`, args);

  const [movs, tot, porMetodo, porEntidad] = await Promise.all([movsQ, totQ, porMetodoQ, porEntidadQ]);

  const estadoVal = (e: unknown): "pendiente" | "aprobado" | "rechazado" =>
    e === "aprobado" || e === "rechazado" ? e : "pendiente";
  const movimientos: ConciliacionMovRow[] = movs.rows.map((r) => ({
    id: r.id,
    tipo: r.tipo === "cobro" ? "cobro" : "venta",
    fecha: r.fecha,
    numero: r.numero || null,
    cliente: r.cliente || null,
    metodo_pago: r.metodo_pago || null,
    entidad: r.entidad || null,
    entidad_codigo: r.entidad_codigo || null,
    referencia: r.referencia || null,
    titular: r.titular || null,
    monto: num(r.monto),
    estado: estadoVal(r.estado),
  }));

  return {
    mes: b.mes,
    totalCobrado: num(tot.rows[0]?.total),
    cantidadOperaciones: num(tot.rows[0]?.cantidad),
    porMetodo: porMetodo.rows.map((r) => ({ clave: r.clave, cantidad: num(r.cantidad), total: num(r.total) })),
    porEntidad: porEntidad.rows.map((r) => ({ clave: r.clave, cantidad: num(r.cantidad), total: num(r.total) })),
    movimientos,
  };
}

// ── Productos más vendidos (ranking filtrable) ────────────────────────────────

export interface ProductosMasVendidosParams {
  /** Límites timestamptz del rango (Asunción) ya resueltos. */
  start: string;
  end: string;
  /** Eco de las fechas ingresadas (YYYY-MM-DD) para la salida. */
  desde: string | null;
  hasta: string | null;
  q: string | null;              // búsqueda por nombre de producto
  categoriaId: string | null;    // productos.categoria_principal_id
  proveedorId: string | null;    // productos.proveedor_principal_id
  orden: OrdenProductosMasVendidos;
  limite: number | null;         // top N (null = todos)
}

/**
 * Ranking de productos más vendidos en un rango de fechas, con filtros por
 * texto, categoría y proveedor. Ordena por monto o por unidades.
 *
 * JOIN a `productos` (INNER; FK ON DELETE RESTRICT garantiza existencia) para
 * resolver categoría/proveedor principal de cada producto. La categoría y el
 * proveedor se resuelven por las FKs directas `categoria_principal_id` /
 * `proveedor_principal_id`.
 */
export async function getReporteProductosMasVendidos(
  schemaRaw: string,
  empresaId: string,
  params: ProductosMasVendidosParams
): Promise<ProductosMasVendidosReporte> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tVI = quoteSchemaTable(schema, "ventas_items");
  const tV = quoteSchemaTable(schema, "ventas");
  const tProd = quoteSchemaTable(schema, "productos");
  const tCat = quoteSchemaTable(schema, "categorias_productos");
  const tProv = quoteSchemaTable(schema, "proveedores");
  const p = pool();

  // WHERE dinámico con args posicionales.
  const args: string[] = [empresaId, params.start, params.end];
  const where: string[] = [
    `v.empresa_id=$1::uuid`,
    `v.fecha>=$2::timestamptz`,
    `v.fecha<=$3::timestamptz`,
    `COALESCE(v.estado,'') <> 'anulada'`,
  ];
  if (params.q && params.q.trim()) {
    args.push(`%${params.q.trim()}%`);
    where.push(`vi.producto_nombre ILIKE $${args.length}`);
  }
  if (params.categoriaId) {
    args.push(params.categoriaId);
    where.push(`p.categoria_principal_id=$${args.length}::uuid`);
  }
  if (params.proveedorId) {
    args.push(params.proveedorId);
    where.push(`p.proveedor_principal_id=$${args.length}::uuid`);
  }

  const orderCol = params.orden === "unidades" ? "unidades" : "total";
  const limitSql =
    params.limite && params.limite > 0 ? `LIMIT ${Math.floor(params.limite)}` : "";

  const q = await p.query<ProductoMasVendidoRow>(
    `SELECT vi.producto_id::text AS producto_id,
            MAX(vi.producto_nombre) AS producto_nombre,
            MAX(vi.sku) AS sku,
            MAX(c.nombre) AS categoria_nombre,
            MAX(pr.nombre) AS proveedor_nombre,
            SUM(vi.cantidad)::float8 AS unidades,
            SUM(vi.total_linea)::float8 AS total,
            COUNT(DISTINCT v.id)::int AS ventas_count,
            MAX(p.stock_actual)::float8 AS stock_actual,
            MAX(p.costo_promedio)::float8 AS costo_unitario
       FROM ${tVI} vi
       JOIN ${tV} v ON v.id=vi.venta_id
       JOIN ${tProd} p ON p.id=vi.producto_id AND p.empresa_id=vi.empresa_id
       LEFT JOIN ${tCat} c ON c.id=p.categoria_principal_id
       LEFT JOIN ${tProv} pr ON pr.id=p.proveedor_principal_id
      WHERE ${where.join(" AND ")}
      GROUP BY vi.producto_id
      ORDER BY ${orderCol} DESC, producto_nombre ASC
      ${limitSql}`,
    args
  );

  // Nombres para eco de filtros (si vienen ids).
  let categoriaNombre: string | null = null;
  let proveedorNombre: string | null = null;
  if (params.categoriaId) {
    const r = await p.query<{ nombre: string }>(
      `SELECT nombre FROM ${tCat} WHERE id=$1::uuid AND empresa_id=$2::uuid LIMIT 1`,
      [params.categoriaId, empresaId]
    );
    categoriaNombre = r.rows[0]?.nombre ?? null;
  }
  if (params.proveedorId) {
    const r = await p.query<{ nombre: string }>(
      `SELECT nombre FROM ${tProv} WHERE id=$1::uuid AND empresa_id=$2::uuid LIMIT 1`,
      [params.proveedorId, empresaId]
    );
    proveedorNombre = r.rows[0]?.nombre ?? null;
  }

  const productos: ProductoMasVendidoRow[] = q.rows.map((r) => ({
    producto_id: r.producto_id,
    producto_nombre: r.producto_nombre,
    sku: r.sku || null,
    categoria_nombre: r.categoria_nombre || null,
    proveedor_nombre: r.proveedor_nombre || null,
    unidades: num(r.unidades),
    total: num(r.total),
    ventas_count: num(r.ventas_count),
    stock_actual: num(r.stock_actual),
    costo_unitario: num(r.costo_unitario),
    saldo_reponer: Math.max(num(r.unidades) - num(r.stock_actual), 0),
  }));

  return {
    filtros: {
      desde: params.desde,
      hasta: params.hasta,
      q: params.q && params.q.trim() ? params.q.trim() : null,
      categoriaId: params.categoriaId,
      categoriaNombre,
      proveedorId: params.proveedorId,
      proveedorNombre,
      orden: params.orden,
      limite: params.limite,
    },
    totalUnidades: productos.reduce((s, r) => s + r.unidades, 0),
    totalMonto: productos.reduce((s, r) => s + r.total, 0),
    cantidadProductos: productos.length,
    productos,
  };
}
