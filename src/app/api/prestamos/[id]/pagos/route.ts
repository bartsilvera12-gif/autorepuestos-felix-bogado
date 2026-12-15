import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

/**
 * POST /api/prestamos/[id]/pagos — registra un pago (parcial o total) separando
 * capital de interés. No genera movimientos de caja ni ingresos.
 */
export async function POST(request: NextRequest, ctxParams: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctxParams.params;
    if (!id) return NextResponse.json(errorResponse("id obligatorio"), { status: 400 });
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const capital = Number(body.monto_capital ?? 0);
    const interes = Number(body.monto_interes ?? 0);
    if (!Number.isFinite(capital) || !Number.isFinite(interes) || capital < 0 || interes < 0 || capital + interes <= 0) {
      return NextResponse.json(errorResponse("Ingresá un monto de capital y/o interés mayor a 0."), { status: 400 });
    }
    const fecha = typeof body.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha) ? body.fecha : null;
    if (!fecha) return NextResponse.json(errorResponse("Fecha inválida (usar YYYY-MM-DD)."), { status: 400 });
    const obs = typeof body.observaciones === "string" ? body.observaciones.trim() : "";

    const { data: prestamo } = await supabase
      .from("prestamos")
      .select("id, monto")
      .eq("id", id)
      .eq("empresa_id", auth.empresa_id)
      .maybeSingle();
    if (!prestamo) return NextResponse.json(errorResponse("Préstamo no encontrado."), { status: 404 });

    const { data: previos } = await supabase
      .from("prestamo_pagos")
      .select("monto_capital")
      .eq("prestamo_id", id)
      .eq("empresa_id", auth.empresa_id);
    const pagado = (previos ?? []).reduce((s: number, x: { monto_capital: number | string }) => s + Number(x.monto_capital ?? 0), 0);
    const saldo = Number(prestamo.monto) - pagado;
    if (capital > saldo + 0.005) {
      return NextResponse.json(
        errorResponse(`El capital (${Math.round(capital)}) supera el saldo pendiente (${Math.round(saldo)}).`),
        { status: 400 }
      );
    }

    const { data, error } = await supabase
      .from("prestamo_pagos")
      .insert({
        empresa_id: auth.empresa_id,
        prestamo_id: id,
        fecha,
        monto_capital: capital,
        monto_interes: interes,
        observaciones: obs || null,
      })
      .select()
      .single();
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });

    if (Math.abs(capital - saldo) < 0.005) {
      await supabase.from("prestamos").update({ estado: "pagado" }).eq("id", id).eq("empresa_id", auth.empresa_id);
    }
    return NextResponse.json(successResponse(data));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
