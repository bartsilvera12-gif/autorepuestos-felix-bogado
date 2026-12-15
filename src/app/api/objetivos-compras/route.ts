import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

/**
 * Objetivos de compras (Finanzas > Objetivos).
 * GET    → lista de objetivos con lo comprado en su período (compras no anuladas).
 * POST   → crea un objetivo.
 * PUT    → modifica un objetivo (id en el body).
 * DELETE → elimina un objetivo (?id=).
 */

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function diaSiguiente(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function parseBody(body: Record<string, unknown>) {
  const monto = Number(body.monto_objetivo);
  if (!Number.isFinite(monto) || monto <= 0) return { error: "El monto del objetivo debe ser mayor a 0." };
  const desde = typeof body.fecha_desde === "string" ? body.fecha_desde : "";
  const hasta = typeof body.fecha_hasta === "string" ? body.fecha_hasta : "";
  if (!FECHA_RE.test(desde) || !FECHA_RE.test(hasta)) return { error: "Fechas inválidas (usar YYYY-MM-DD)." };
  if (hasta < desde) return { error: "La fecha 'hasta' no puede ser anterior a la fecha 'desde'." };
  const nombre = typeof body.nombre === "string" && body.nombre.trim() ? body.nombre.trim() : "Objetivo de compras";
  return { value: { nombre, monto_objetivo: monto, fecha_desde: desde, fecha_hasta: hasta } };
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;

    const { data, error } = await supabase
      .from("objetivos_compras")
      .select("id, nombre, monto_objetivo, fecha_desde, fecha_hasta, activo, finalizado_at, comprado_final, conteo_desde")
      .eq("empresa_id", auth.empresa_id)
      .order("fecha_desde", { ascending: false });
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });

    const hoy = new Date().toISOString().slice(0, 10);
    const items = [];
    for (const o of (data ?? []) as Array<{
      id: string; nombre: string; monto_objetivo: number | string;
      fecha_desde: string; fecha_hasta: string; activo: boolean;
      finalizado_at: string | null; comprado_final: number | string | null; conteo_desde: string | null;
    }>) {
      let comprado = 0;
      let offset = 0;
      const CHUNK = 1000;
      const cerradoManual = !!o.finalizado_at;
      const usaGuardado = cerradoManual && o.comprado_final != null;
      const inicioPeriodo = `${o.fecha_desde}T00:00:00-03:00`;
      const desdeConteo = o.conteo_desde && new Date(o.conteo_desde) > new Date(inicioPeriodo) ? o.conteo_desde : inicioPeriodo;
      const hastaConteo = o.finalizado_at ?? `${diaSiguiente(o.fecha_hasta)}T00:00:00-03:00`;
      if (usaGuardado) comprado = Number(o.comprado_final);
      for (let i = 0; i < 50 && !usaGuardado; i++) {
        const r = await supabase
          .from("compras")
          .select("total")
          .eq("empresa_id", auth.empresa_id)
          .neq("estado", "anulada")
          .gte("fecha", desdeConteo)
          .lt("fecha", hastaConteo)
          .range(offset, offset + CHUNK - 1);
        if (r.error) return NextResponse.json(errorResponse(r.error.message), { status: 400 });
        const batch = (r.data ?? []) as Array<{ total: number | string | null }>;
        for (const c of batch) comprado += Number(c.total ?? 0);
        if (batch.length < CHUNK) break;
        offset += CHUNK;
      }
      const meta = Number(o.monto_objetivo);
      items.push({
        id: o.id,
        nombre: o.nombre,
        monto_objetivo: meta,
        fecha_desde: o.fecha_desde,
        fecha_hasta: o.fecha_hasta,
        comprado,
        saldo_pendiente: Math.max(meta - comprado, 0),
        excedente: Math.max(comprado - meta, 0),
        porcentaje: meta > 0 ? (comprado / meta) * 100 : 0,
        vigente: !cerradoManual && o.fecha_desde <= hoy && hoy <= o.fecha_hasta,
        finalizado: cerradoManual || hoy > o.fecha_hasta,
        finalizado_at: o.finalizado_at,
        finalizado_manual: cerradoManual,
      });
    }
    return NextResponse.json(successResponse(items));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const p = parseBody(body);
    if (p.error || !p.value) return NextResponse.json(errorResponse(p.error ?? "Datos inválidos"), { status: 400 });
    // Si hay objetivos finalizados a mano dentro del período, el nuevo cuenta recién desde el último cierre.
    const { data: cerrados } = await supabase
      .from("objetivos_compras")
      .select("finalizado_at")
      .eq("empresa_id", auth.empresa_id)
      .not("finalizado_at", "is", null)
      .gte("finalizado_at", `${p.value.fecha_desde}T00:00:00-03:00`)
      .order("finalizado_at", { ascending: false })
      .limit(1);
    const conteo_desde = (cerrados?.[0] as { finalizado_at?: string } | undefined)?.finalizado_at ?? null;
    const { data, error } = await supabase
      .from("objetivos_compras")
      .insert({ empresa_id: auth.empresa_id, ...p.value, conteo_desde })
      .select()
      .single();
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    return NextResponse.json(successResponse(data));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return NextResponse.json(errorResponse("Falta el id del objetivo."), { status: 400 });
    const p = parseBody(body);
    if (p.error || !p.value) return NextResponse.json(errorResponse(p.error ?? "Datos inválidos"), { status: 400 });
    const { data, error } = await supabase
      .from("objetivos_compras")
      .update({ ...p.value, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("empresa_id", auth.empresa_id)
      .select()
      .single();
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    return NextResponse.json(successResponse(data));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

/** PATCH → finaliza un objetivo (id en el body): guarda fecha/hora de cierre y lo comprado hasta ese momento. */
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return NextResponse.json(errorResponse("Falta el id del objetivo."), { status: 400 });
    const { data: o, error: e0 } = await supabase
      .from("objetivos_compras")
      .select("fecha_desde, finalizado_at, conteo_desde")
      .eq("id", id)
      .eq("empresa_id", auth.empresa_id)
      .single();
    if (e0 || !o) return NextResponse.json(errorResponse("Objetivo no encontrado."), { status: 404 });
    const ob = o as { fecha_desde: string; finalizado_at: string | null; conteo_desde: string | null };
    if (ob.finalizado_at) return NextResponse.json(errorResponse("El objetivo ya está finalizado."), { status: 400 });
    const ahora = new Date().toISOString();
    const inicio = `${ob.fecha_desde}T00:00:00-03:00`;
    const desde = ob.conteo_desde && new Date(ob.conteo_desde) > new Date(inicio) ? ob.conteo_desde : inicio;
    let comprado = 0;
    let offset = 0;
    const CHUNK = 1000;
    for (let i = 0; i < 50; i++) {
      const r = await supabase
        .from("compras")
        .select("total")
        .eq("empresa_id", auth.empresa_id)
        .neq("estado", "anulada")
        .gte("fecha", desde)
        .lt("fecha", ahora)
        .range(offset, offset + CHUNK - 1);
      if (r.error) return NextResponse.json(errorResponse(r.error.message), { status: 400 });
      const batch = (r.data ?? []) as Array<{ total: number | string | null }>;
      for (const c of batch) comprado += Number(c.total ?? 0);
      if (batch.length < CHUNK) break;
      offset += CHUNK;
    }
    const { data, error } = await supabase
      .from("objetivos_compras")
      .update({ finalizado_at: ahora, comprado_final: comprado, updated_at: ahora })
      .eq("id", id)
      .eq("empresa_id", auth.empresa_id)
      .select()
      .single();
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    return NextResponse.json(successResponse(data));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return NextResponse.json(errorResponse("Falta el id del objetivo."), { status: 400 });
    const { error } = await supabase
      .from("objetivos_compras")
      .delete()
      .eq("id", id)
      .eq("empresa_id", auth.empresa_id);
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    return NextResponse.json(successResponse({ id }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
