import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/prestamos
 * Préstamos recibidos (deudas) con total pagado (capital e interés) y saldo.
 * No toca caja: un préstamo es una deuda, no un ingreso por ventas.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;

    const { data: prestamos, error } = await supabase
      .from("prestamos")
      .select("*")
      .eq("empresa_id", auth.empresa_id)
      .order("fecha", { ascending: false });
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });

    const { data: pagos, error: e2 } = await supabase
      .from("prestamo_pagos")
      .select("*")
      .eq("empresa_id", auth.empresa_id)
      .order("fecha", { ascending: false });
    if (e2) return NextResponse.json(errorResponse(e2.message), { status: 400 });

    const lista = (prestamos ?? []).map((p: Record<string, unknown>) => {
      const susPagos = (pagos ?? []).filter((x: Record<string, unknown>) => x.prestamo_id === p.id);
      const capital = susPagos.reduce((s: number, x: Record<string, unknown>) => s + Number(x.monto_capital ?? 0), 0);
      const interes = susPagos.reduce((s: number, x: Record<string, unknown>) => s + Number(x.monto_interes ?? 0), 0);
      return {
        ...p,
        total_pagado_capital: capital,
        total_pagado_interes: interes,
        saldo_pendiente: Math.max(0, Number(p.monto) - capital),
        pagos: susPagos,
      };
    });
    return NextResponse.json(successResponse(lista));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

/** POST /api/prestamos — registra un préstamo nuevo o una deuda existente. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const prestamista = typeof body.prestamista === "string" ? body.prestamista.trim() : "";
    if (!prestamista) return NextResponse.json(errorResponse("El prestamista es obligatorio."), { status: 400 });
    const monto = Number(body.monto);
    if (!Number.isFinite(monto) || monto <= 0) {
      return NextResponse.json(errorResponse("El monto debe ser mayor a 0."), { status: 400 });
    }
    const fecha = typeof body.fecha === "string" && FECHA_RE.test(body.fecha) ? body.fecha : null;
    if (!fecha) return NextResponse.json(errorResponse("Fecha inválida (usar YYYY-MM-DD)."), { status: 400 });
    const venc = typeof body.fecha_vencimiento === "string" && FECHA_RE.test(body.fecha_vencimiento) ? body.fecha_vencimiento : null;
    const tasa = Number(body.tasa_interes ?? 0);
    if (!Number.isFinite(tasa) || tasa < 0) {
      return NextResponse.json(errorResponse("El interés no puede ser negativo."), { status: 400 });
    }
    const obs = typeof body.observaciones === "string" ? body.observaciones.trim() : "";

    const { data, error } = await supabase
      .from("prestamos")
      .insert({
        empresa_id: auth.empresa_id,
        prestamista,
        monto,
        fecha,
        fecha_vencimiento: venc,
        tasa_interes: tasa,
        observaciones: obs || null,
      })
      .select()
      .single();
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    return NextResponse.json(successResponse(data));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
