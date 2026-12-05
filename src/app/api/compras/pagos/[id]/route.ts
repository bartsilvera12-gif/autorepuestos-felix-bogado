import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

/**
 * Pagos a proveedores — corrección de un pago.
 *
 * PATCH  /api/compras/pagos/[id]   Body: { monto, motivo? }
 *   Corrige el importe. El nuevo importe no puede superar el saldo del documento
 *   (total de la compra − otros pagos activos). Guarda el historial.
 *
 * DELETE /api/compras/pagos/[id]   Body: { motivo }  (motivo obligatorio, mín. 3)
 *   Anula el pago (no lo borra): queda con estado "anulado", motivo y usuario,
 *   y deja de contar en el saldo. No toca la compra original.
 */

type PagoRow = {
  id: string;
  numero_control: string;
  proveedor_nombre: string | null;
  monto: number | string;
  estado: string | null;
  monto_original: number | string | null;
};

async function cargarPago(
  sb: NonNullable<Awaited<ReturnType<typeof getTenantSupabaseFromAuth>>>["supabase"],
  empresaId: string,
  id: string
) {
  const q = await sb
    .from("compras_pagos")
    .select("id, numero_control, proveedor_nombre, monto, estado, monto_original")
    .eq("empresa_id", empresaId)
    .eq("id", id)
    .maybeSingle();
  return { error: q.error, pago: (q.data ?? null) as unknown as PagoRow | null };
}

export async function PATCH(
  request: NextRequest,
  ctxParams: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctxParams.params;
    if (!id) return NextResponse.json(errorResponse("id obligatorio"), { status: 400 });
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase: sb, auth } = ctx;

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(errorResponse("JSON inválido."), { status: 400 });
    }
    const monto = Number(body.monto);
    if (!Number.isFinite(monto) || monto <= 0) {
      return NextResponse.json(errorResponse("El importe debe ser mayor a 0."), { status: 400 });
    }
    const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";

    const { error, pago } = await cargarPago(sb, auth.empresa_id, id);
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    if (!pago) return NextResponse.json(errorResponse("Pago no encontrado."), { status: 404 });
    if (pago.estado === "anulado") {
      return NextResponse.json(errorResponse("El pago está anulado y no se puede editar."), { status: 409 });
    }

    // Saldo disponible = total de la compra − otros pagos activos del mismo documento.
    const cQ = await sb
      .from("compras")
      .select("total")
      .eq("empresa_id", auth.empresa_id)
      .eq("numero_control", pago.numero_control)
      .neq("estado", "anulada");
    if (cQ.error) return NextResponse.json(errorResponse(cQ.error.message), { status: 400 });
    const totalDoc = ((cQ.data ?? []) as Array<{ total: number | string | null }>)
      .reduce((s, c) => s + Number(c.total ?? 0), 0);
    const oQ = await sb
      .from("compras_pagos")
      .select("id, monto")
      .eq("empresa_id", auth.empresa_id)
      .eq("numero_control", pago.numero_control)
      .neq("estado", "anulado")
      .neq("id", id);
    if (oQ.error) return NextResponse.json(errorResponse(oQ.error.message), { status: 400 });
    const otros = ((oQ.data ?? []) as Array<{ monto: number | string }>)
      .reduce((s, p) => s + Number(p.monto ?? 0), 0);
    const maximo = Math.max(totalDoc - otros, 0);
    if (monto > maximo + 0.005) {
      return NextResponse.json(
        errorResponse(`El importe (Gs. ${Math.round(monto).toLocaleString("es-PY")}) supera el saldo disponible del documento (Gs. ${Math.round(maximo).toLocaleString("es-PY")}).`),
        { status: 400 }
      );
    }

    const montoAnterior = Number(pago.monto);
    if (Math.abs(montoAnterior - monto) < 0.005) {
      return NextResponse.json(errorResponse("El importe es igual al actual."), { status: 400 });
    }

    const upd = await sb
      .from("compras_pagos")
      .update({
        monto,
        monto_original: pago.monto_original ?? montoAnterior,
        updated_at: new Date().toISOString(),
      })
      .eq("empresa_id", auth.empresa_id)
      .eq("id", id);
    if (upd.error) return NextResponse.json(errorResponse(upd.error.message), { status: 400 });

    await sb.from("compras_pagos_historial").insert({
      empresa_id: auth.empresa_id,
      pago_id: id,
      numero_control: pago.numero_control,
      proveedor_nombre: pago.proveedor_nombre,
      accion: "edicion",
      monto_anterior: montoAnterior,
      monto_nuevo: monto,
      motivo: motivo || null,
      usuario_nombre: auth.user?.email ?? null,
    });

    return NextResponse.json(successResponse({ editado: true, monto }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "No se pudo editar el pago.";
    return NextResponse.json(errorResponse(msg), { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  ctxParams: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctxParams.params;
    if (!id) return NextResponse.json(errorResponse("id obligatorio"), { status: 400 });

    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase: sb, auth } = ctx;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      /* sin body */
    }
    const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
    if (motivo.length < 3) {
      return NextResponse.json(errorResponse("El motivo de anulación es obligatorio (mínimo 3 caracteres)."), { status: 400 });
    }

    const { error, pago } = await cargarPago(sb, auth.empresa_id, id);
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    if (!pago) return NextResponse.json(errorResponse("Pago no encontrado."), { status: 404 });
    if (pago.estado === "anulado") {
      return NextResponse.json(errorResponse("El pago ya está anulado."), { status: 409 });
    }

    const ahora = new Date().toISOString();
    const upd = await sb
      .from("compras_pagos")
      .update({
        estado: "anulado",
        anulado_at: ahora,
        anulado_motivo: motivo,
        anulado_por: auth.user?.email ?? null,
        updated_at: ahora,
      })
      .eq("empresa_id", auth.empresa_id)
      .eq("id", id);
    if (upd.error) return NextResponse.json(errorResponse(upd.error.message), { status: 400 });

    await sb.from("compras_pagos_historial").insert({
      empresa_id: auth.empresa_id,
      pago_id: id,
      numero_control: pago.numero_control,
      proveedor_nombre: pago.proveedor_nombre,
      accion: "anulacion",
      monto_anterior: Number(pago.monto),
      monto_nuevo: null,
      motivo,
      usuario_nombre: auth.user?.email ?? null,
    });

    return NextResponse.json(successResponse({ anulado: true }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "No se pudo anular el pago.";
    return NextResponse.json(errorResponse(msg), { status: 500 });
  }
}
