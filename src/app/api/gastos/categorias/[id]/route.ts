import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

/**
 * PATCH /api/gastos/categorias/[id] — { nombre?, activo? }.
 * Si cambia el nombre, los gastos ya cargados con esa categoría pasan al nombre nuevo.
 */
export async function PATCH(request: NextRequest, ctxParams: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctxParams.params;
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    const actual = await supabase
      .from("gasto_categorias")
      .select("id, nombre")
      .eq("empresa_id", auth.empresa_id)
      .eq("id", id)
      .maybeSingle();
    if (!actual.data) return NextResponse.json(errorResponse("Categoría no encontrada."), { status: 404 });
    const nombreAnterior = String((actual.data as { nombre: string }).nombre);

    const update: Record<string, unknown> = {};
    let nombreNuevo: string | null = null;
    if (body.nombre !== undefined) {
      nombreNuevo = typeof body.nombre === "string" ? body.nombre.trim().toUpperCase() : "";
      if (!nombreNuevo) return NextResponse.json(errorResponse("El nombre es obligatorio."), { status: 400 });
      if (nombreNuevo !== nombreAnterior) {
        const dup = await supabase
          .from("gasto_categorias")
          .select("id")
          .eq("empresa_id", auth.empresa_id)
          .eq("nombre", nombreNuevo)
          .maybeSingle();
        if (dup.data) return NextResponse.json(errorResponse("Ya existe una categoría con ese nombre."), { status: 400 });
      }
      update.nombre = nombreNuevo;
    }
    if (body.activo !== undefined) update.activo = Boolean(body.activo);
    if (Object.keys(update).length === 0) {
      return NextResponse.json(errorResponse("Sin campos para actualizar."), { status: 400 });
    }

    const { data, error } = await supabase
      .from("gasto_categorias")
      .update(update)
      .eq("empresa_id", auth.empresa_id)
      .eq("id", id)
      .select("id, nombre, activo")
      .single();
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });

    if (nombreNuevo && nombreNuevo !== nombreAnterior) {
      await supabase
        .from("gastos")
        .update({ categoria: nombreNuevo })
        .eq("empresa_id", auth.empresa_id)
        .eq("categoria", nombreAnterior);
    }
    return NextResponse.json(successResponse(data));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
