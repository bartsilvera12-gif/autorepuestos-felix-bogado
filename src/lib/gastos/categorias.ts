import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";

export type GastoCategoria = { id: string; nombre: string; activo: boolean };

async function leer<T>(res: Response): Promise<T> {
  const j = (await res.json().catch(() => ({}))) as { success?: boolean; data?: T; error?: string };
  if (!res.ok || !j.success) throw new Error(j.error ?? `Error ${res.status}`);
  return j.data as T;
}

export async function getGastoCategorias(): Promise<GastoCategoria[]> {
  const res = await fetchWithSupabaseSession("/api/gastos/categorias", { cache: "no-store" });
  return leer<GastoCategoria[]>(res);
}

export async function crearGastoCategoria(nombre: string): Promise<GastoCategoria> {
  const res = await fetchWithSupabaseSession("/api/gastos/categorias", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nombre }),
  });
  return leer<GastoCategoria>(res);
}

export async function actualizarGastoCategoria(
  id: string,
  cambios: { nombre?: string; activo?: boolean }
): Promise<GastoCategoria> {
  const res = await fetchWithSupabaseSession(`/api/gastos/categorias/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cambios),
  });
  return leer<GastoCategoria>(res);
}
