"use client";

import { useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import {
  actualizarGastoCategoria,
  crearGastoCategoria,
  getGastoCategorias,
  type GastoCategoria,
} from "@/lib/gastos/categorias";

const fInput =
  "px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4FAEB2] bg-white";

export default function CategoriasGastosPage() {
  const [cats, setCats] = useState<GastoCategoria[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [editNombre, setEditNombre] = useState("");

  async function cargar() {
    try {
      setCats(await getGastoCategorias());
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron cargar las categorías.");
    } finally {
      setCargando(false);
    }
  }
  useEffect(() => {
    void cargar();
  }, []);

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await crearGastoCategoria(nuevo);
      setNuevo("");
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al crear");
    }
  }

  async function guardarEdicion(id: string) {
    setError(null);
    try {
      await actualizarGastoCategoria(id, { nombre: editNombre });
      setEditId(null);
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar");
    }
  }

  async function cambiarActivo(c: GastoCategoria) {
    setError(null);
    try {
      await actualizarGastoCategoria(c.id, { activo: !c.activo });
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al actualizar");
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        eyebrow="Zentra · Egresos"
        title="Categorías de gastos"
        description="Creá, editá y desactivá las categorías para clasificar tus gastos"
        backHref="/gastos"
        backLabel="Gastos"
      />

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3">{error}</div>
      )}

      <form onSubmit={crear} className="flex gap-2">
        <input
          value={nuevo}
          onChange={(e) => setNuevo(e.target.value)}
          placeholder="Nombre de la nueva categoría"
          className={`${fInput} flex-1`}
        />
        <button
          type="submit"
          disabled={!nuevo.trim()}
          className="rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#3F8E91] disabled:opacity-50"
        >
          Agregar categoría
        </button>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {cargando ? (
          <p className="py-10 text-center text-sm text-slate-400">Cargando…</p>
        ) : cats.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-400">Todavía no hay categorías.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-600">
                <th className="px-5 py-3 font-semibold">Categoría</th>
                <th className="px-5 py-3 font-semibold">Estado</th>
                <th className="px-5 py-3 font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {cats.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-3">
                    {editId === c.id ? (
                      <input
                        value={editNombre}
                        onChange={(e) => setEditNombre(e.target.value)}
                        className={`${fInput} w-full`}
                      />
                    ) : (
                      <span className={c.activo ? "text-slate-800 font-medium" : "text-slate-400 line-through"}>
                        {c.nombre}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-slate-600">{c.activo ? "Activa" : "Inactiva"}</td>
                  <td className="px-5 py-3">
                    <div className="inline-flex gap-1.5">
                      {editId === c.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => guardarEdicion(c.id)}
                            className="rounded-md bg-[#4FAEB2] px-3 py-1.5 text-xs font-medium text-white"
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditId(null)}
                            className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditId(c.id);
                              setEditNombre(c.nombre);
                            }}
                            className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => cambiarActivo(c)}
                            className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {c.activo ? "Desactivar" : "Activar"}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
