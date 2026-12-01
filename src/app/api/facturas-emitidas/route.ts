import { NextRequest, NextResponse } from "next/server";
import { getFacturasSupabaseFromAuth } from "@/lib/facturacion/facturas-service-client";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

export type FacturaEmitidaItem = {
  factura_id: string;
  numero: string;
  fecha: string;
  cliente: string;
  ruc: string;
  establecimiento: string;
  punto_expedicion: string;
  monto: number;
  moneda: string;
  estado_sifen: string;
  cdc: string | null;
  venta_id: string | null;
};

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/facturas-emitidas?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&estado=aprobado
 * Solo lectura: lista las facturas con documento electrónico (factura_electronica).
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getFacturasSupabaseFromAuth(request);
    if (!ctx) {
      return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    }
    const { auth, supabase } = ctx;
    const sp = request.nextUrl.searchParams;
    const desde = sp.get("desde")?.trim() ?? "";
    const hasta = sp.get("hasta")?.trim() ?? "";
    const estado = sp.get("estado")?.trim() ?? "";

    let q = supabase
      .from("factura_electronica")
      .select(
        "id, estado_sifen, cdc, facturas!inner(id, numero_factura, fecha, monto, moneda, venta_id, clientes(nombre, empresa, nombre_contacto, ruc))"
      )
      .eq("empresa_id", auth.empresa_id)
      .order("created_at", { ascending: false })
      .limit(1000);
    if (FECHA_RE.test(desde)) q = q.gte("facturas.fecha", desde);
    if (FECHA_RE.test(hasta)) q = q.lte("facturas.fecha", hasta);
    if (estado) q = q.eq("estado_sifen", estado);

    const { data, error } = await q;
    if (error) {
      return NextResponse.json(errorResponse(error.message), { status: 400 });
    }

    const items: FacturaEmitidaItem[] = [];
    for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
      const rawF = row.facturas;
      const f = (Array.isArray(rawF) ? rawF[0] : rawF) as Record<string, unknown> | null;
      if (!f) continue;
      const rawC = f.clientes;
      const c = (Array.isArray(rawC) ? rawC[0] : rawC) as Record<string, unknown> | null;
      const cdc = row.cdc == null ? null : String(row.cdc);
      // CDC: 2 tipo doc + 8 RUC + 1 DV + 3 establecimiento + 3 punto + 7 número
      const cdcOk = cdc != null && /^\d{44}$/.test(cdc);
      items.push({
        factura_id: String(f.id),
        numero: String(f.numero_factura ?? ""),
        fecha: String(f.fecha ?? ""),
        cliente: String(c?.nombre ?? c?.empresa ?? c?.nombre_contacto ?? ""),
        ruc: String(c?.ruc ?? ""),
        establecimiento: cdcOk ? cdc!.slice(11, 14) : "",
        punto_expedicion: cdcOk ? cdc!.slice(14, 17) : "",
        monto: Number(f.monto ?? 0),
        moneda: String(f.moneda ?? "PYG"),
        estado_sifen: String(row.estado_sifen ?? ""),
        cdc,
        venta_id: f.venta_id == null ? null : String(f.venta_id),
      });
    }
    items.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));

    return NextResponse.json(successResponse({ items }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Error";
    return NextResponse.json(errorResponse(msg), { status: 500 });
  }
}
