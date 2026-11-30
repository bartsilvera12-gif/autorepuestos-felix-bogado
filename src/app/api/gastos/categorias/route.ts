import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

/** GET /api/gastos/categorias — categorías de gastos de la empresa (activas e inactivas). */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { data, error } = await ctx.supabase
      .from("gasto_categorias")
      .select("id, nombre, activo")
      .eq("empresa_id", ctx.auth.empresa_id)
      .order("nombre", { ascending: true });
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    return NextResponse.json(successResponse(data ?? []));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

/** POST /api/gastos/categorias — crea una categoría { nombre }. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const nombre = typeof body.nombre === "string" ? body.nombre.trim().toUpperCase() : "";
    if (!nombre) return NextResponse.json(errorResponse("El nombre es obligatorio."), { status: 400 });

    const dup = await ctx.supabase
      .from("gasto_categorias")
      .select("id")
      .eq("empresa_id", ctx.auth.empresa_id)
      .eq("nombre", nombre)
      .maybeSingle();
    if (dup.data) return NextResponse.json(errorResponse("Ya existe una categoría con ese nombre."), { status: 400 });

    const { data, error } = await ctx.supabase
      .from("gasto_categorias")
      .insert({ empresa_id: ctx.auth.empresa_id, nombre, activo: true })
      .select("id, nombre, activo")
      .single();
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    return NextResponse.json(successResponse(data));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
