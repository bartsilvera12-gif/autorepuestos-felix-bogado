import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import { sheetFromRows, buildXlsxBufferSheets, xlsxResponseHeaders } from "@/lib/excel/export";

/**
 * GET /api/reportes/pagos-proveedores?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&proveedor_id=UUID[&format=xlsx]
 * Pagos realizados a proveedores (tabla compras_pagos) con total.
 */
type Pago = {
  id: string;
  numero_control: string | null;
  proveedor_id: string | null;
  proveedor_nombre: string | null;
  monto: number | string;
  moneda: string | null;
  metodo_pago: string | null;
  referencia: string | null;
  fecha: string;
  estado?: string | null;
  monto_original?: number | string | null;
  anulado_motivo?: string | null;
};

const METODO_LABEL: Record<string, string> = {
  efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta", cheque: "Cheque", otro: "Otro",
};

function fmtFecha(iso: string) {
  const s = String(iso).slice(0, 10);
  const [y, m, d] = s.split("-");
  return d && m && y ? `${d}/${m}/${y}` : s;
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;

    const url = new URL(request.url);
    const desde = (url.searchParams.get("desde") ?? "").trim();
    const hasta = (url.searchParams.get("hasta") ?? "").trim();
    const proveedorId = (url.searchParams.get("proveedor_id") ?? "").trim();
    const re = /^\d{4}-\d{2}-\d{2}$/;

    let q = supabase
      .from("compras_pagos")
      .select("id, numero_control, proveedor_id, proveedor_nombre, monto, moneda, metodo_pago, referencia, fecha, estado, monto_original, anulado_motivo")
      .eq("empresa_id", auth.empresa_id)
      .order("fecha", { ascending: false })
      .range(0, 4999);
    if (re.test(desde)) q = q.gte("fecha", `${desde}T00:00:00-03:00`);
    if (re.test(hasta)) q = q.lte("fecha", `${hasta}T23:59:59.999-03:00`);
    if (proveedorId) q = q.eq("proveedor_id", proveedorId);

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const pagos = ((data ?? []) as unknown as Pago[]).map((p) => ({ ...p, monto: Number(p.monto) || 0 }));
    // Los pagos anulados quedan listados pero no suman al total.
    const total = pagos.reduce((s, p) => s + (p.estado === "anulado" ? 0 : p.monto), 0);
    const activos = pagos.filter((p) => p.estado !== "anulado").length;

    if (url.searchParams.get("format") === "xlsx") {
      const buf = buildXlsxBufferSheets([
        sheetFromRows("Pagos a proveedores", pagos, [
          { header: "Proveedor", value: (x) => x.proveedor_nombre ?? "", width: 30 },
          { header: "Fecha del pago", value: (x) => fmtFecha(x.fecha), width: 16 },
          { header: "Factura / N° control", value: (x) => x.numero_control ?? "", width: 24 },
          { header: "Importe abonado", value: (x) => Math.round(x.monto), width: 18 },
          { header: "Método de pago", value: (x) => METODO_LABEL[x.metodo_pago ?? ""] ?? x.metodo_pago ?? "", width: 16 },
          { header: "Referencia", value: (x) => x.referencia ?? "", width: 22 },
          { header: "Estado", value: (x) => (x.estado === "anulado" ? "Anulado" : x.monto_original != null ? "Editado" : "Activo"), width: 12 },
          { header: "Importe original", value: (x) => (x.monto_original != null ? Math.round(Number(x.monto_original)) : ""), width: 18 },
          { header: "Motivo anulación", value: (x) => x.anulado_motivo ?? "", width: 28 },
        ]),
        sheetFromRows("Resumen", [
          { concepto: "Desde", valor: desde || "—" },
          { concepto: "Hasta", valor: hasta || "—" },
          { concepto: "Cantidad de pagos", valor: activos },
          { concepto: "Pagos anulados", valor: pagos.length - activos },
          { concepto: "Total pagado", valor: Math.round(total) },
        ], [
          { header: "Concepto", value: (x) => x.concepto, width: 24 },
          { header: "Valor", value: (x) => x.valor, width: 20 },
        ]),
      ]);
      return new Response(new Uint8Array(buf), { status: 200, headers: xlsxResponseHeaders("pagos-a-proveedores") });
    }

    return NextResponse.json(successResponse({ pagos, total }));
  } catch (err) {
    console.error("[/api/reportes/pagos-proveedores]", err instanceof Error ? err.message : err);
    return NextResponse.json(errorResponse("No se pudo generar el reporte."), { status: 500 });
  }
}
