"use client";

import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";

type Objetivo = {
  id: string;
  nombre: string;
  monto_objetivo: number;
  fecha_desde: string;
  fecha_hasta: string;
  comprado: number;
  saldo_pendiente: number;
  excedente: number;
  porcentaje: number;
  vigente: boolean;
  finalizado: boolean;
  finalizado_at: string | null;
  finalizado_manual: boolean;
};

function fmtGs(v: number) {
  return `Gs. ${Math.round(v).toLocaleString("es-PY")}`;
}
function fmtFecha(f: string) {
  const [y, m, d] = f.split("-");
  return `${d}/${m}/${y}`;
}
function hoyISO() {
  return new Date().toISOString().slice(0, 10);
}
function inicioMesISO() {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1)).toISOString().slice(0, 10);
}
function finMesISO() {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth() + 1, 0)).toISOString().slice(0, 10);
}

function alerta(o: Objetivo): { texto: string; clase: string } | null {
  if (o.porcentaje >= 100) {
    return o.porcentaje > 100
      ? { texto: `Objetivo superado: compraste ${fmtGs(o.excedente)} más que la meta.`, clase: "border-emerald-300 bg-emerald-50 text-emerald-800" }
      : { texto: "¡Objetivo alcanzado! Llegaste al 100% de la meta de compras.", clase: "border-emerald-300 bg-emerald-50 text-emerald-800" };
  }
  if (o.porcentaje >= 90) return { texto: `Falta poco: llevás el ${o.porcentaje.toFixed(1)}% del objetivo.`, clase: "border-amber-300 bg-amber-50 text-amber-800" };
  if (o.porcentaje >= 75) return { texto: `Buen avance: llevás el ${o.porcentaje.toFixed(1)}% del objetivo.`, clase: "border-sky-300 bg-sky-50 text-sky-800" };
  if (o.porcentaje >= 50) return { texto: `Llegaste a la mitad del objetivo (${o.porcentaje.toFixed(1)}%).`, clase: "border-slate-300 bg-slate-50 text-slate-700" };
  return null;
}

export default function ObjetivosPage() {
  const [items, setItems] = useState<Objetivo[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formAbierto, setFormAbierto] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [nombre, setNombre] = useState("");
  const [monto, setMonto] = useState("");
  const [desde, setDesde] = useState(inicioMesISO());
  const [hasta, setHasta] = useState(finMesISO());
  const [guardando, setGuardando] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const r = await fetchWithSupabaseSession("/api/objetivos-compras", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok || !j?.success) throw new Error(j?.error ?? "No se pudieron cargar los objetivos");
      setItems(j.data as Objetivo[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de red");
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { void cargar(); }, [cargar]);

  function abrirNuevo() {
    setEditId(null); setNombre(""); setMonto(""); setDesde(inicioMesISO()); setHasta(finMesISO());
    setFormError(null); setFormAbierto(true);
  }
  function abrirEditar(o: Objetivo) {
    setEditId(o.id); setNombre(o.nombre); setMonto(String(o.monto_objetivo));
    setDesde(o.fecha_desde); setHasta(o.fecha_hasta); setFormError(null); setFormAbierto(true);
  }

  async function guardar() {
    const m = Number(monto.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(m) || m <= 0) { setFormError("Ingresá un monto mayor a 0."); return; }
    setGuardando(true); setFormError(null);
    try {
      const r = await fetchWithSupabaseSession("/api/objetivos-compras", {
        method: editId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: editId, nombre, monto_objetivo: m, fecha_desde: desde, fecha_hasta: hasta }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.success) throw new Error(j?.error ?? `Error ${r.status}`);
      setFormAbierto(false);
      await cargar();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setGuardando(false);
    }
  }

  async function finalizar(o: Objetivo) {
    if (!window.confirm(`¿Finalizar el objetivo "${o.nombre}"? Se guarda el resultado actual y las compras posteriores no se le suman.`)) return;
    const r = await fetchWithSupabaseSession("/api/objetivos-compras", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: o.id }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.success) { setError(j?.error ?? "No se pudo finalizar"); return; }
    await cargar();
  }

  async function eliminar(o: Objetivo) {
    if (!window.confirm(`¿Eliminar el objetivo "${o.nombre}"?`)) return;
    const r = await fetchWithSupabaseSession(`/api/objetivos-compras?id=${encodeURIComponent(o.id)}`, { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.success) { setError(j?.error ?? "No se pudo eliminar"); return; }
    await cargar();
  }

  const principal = items.find((o) => o.vigente) ?? items[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Zentra · Finanzas"
        title="Objetivos"
        description="Objetivos de compras por período: cuánto llevás comprado y cuánto falta (no cuenta las compras anuladas)"
      />

      {principal && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard compact label="Objetivo de compras" value={fmtGs(principal.monto_objetivo)} accent
            hint={`${fmtFecha(principal.fecha_desde)} al ${fmtFecha(principal.fecha_hasta)}`} />
          <StatCard compact label="Total comprado" value={fmtGs(principal.comprado)} hint="compras vigentes del período" />
          <StatCard compact label="Saldo pendiente" value={fmtGs(principal.saldo_pendiente)} hint="para alcanzar el objetivo" />
          <StatCard compact label="Cumplimiento" value={`${principal.porcentaje.toFixed(1)}%`} hint={principal.nombre} />
        </div>
      )}

      <div className="flex justify-end">
        <button onClick={abrirNuevo}
          className="rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-medium text-white hover:opacity-90">
          Nuevo objetivo
        </button>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
      {cargando && <p className="text-sm text-slate-500">Cargando objetivos…</p>}
      {!cargando && items.length === 0 && !error && (
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          Todavía no cargaste ningún objetivo de compras. Tocá «Nuevo objetivo» para empezar.
        </p>
      )}

      <div className="space-y-4">
        {items.map((o) => {
          const al = alerta(o);
          const pct = Math.min(o.porcentaje, 100);
          return (
            <div key={o.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-slate-800">{o.nombre}</h3>
                  <p className="text-xs text-slate-500">
                    {fmtFecha(o.fecha_desde)} al {fmtFecha(o.fecha_hasta)}
                    {o.vigente ? " · En curso" : o.finalizado ? " · Finalizado" : " · Próximo"}
                    {o.finalizado_at ? ` el ${new Date(o.finalizado_at).toLocaleString("es-PY", { timeZone: "America/Asuncion" })}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  {!o.finalizado_at && (
                    <button onClick={() => void finalizar(o)} className="rounded-md border border-amber-200 px-3 py-1 text-sm text-amber-700 hover:bg-amber-50">Finalizar objetivo</button>
                  )}
                  <button onClick={() => abrirEditar(o)} className="rounded-md border border-slate-200 px-3 py-1 text-sm hover:bg-slate-50">Modificar</button>
                  <button onClick={() => void eliminar(o)} className="rounded-md border border-rose-200 px-3 py-1 text-sm text-rose-700 hover:bg-rose-50">Eliminar</button>
                </div>
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
                <div className={`h-full ${o.porcentaje >= 100 ? "bg-emerald-500" : "bg-[#4FAEB2]"}`} style={{ width: `${pct}%` }} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div><span className="block text-xs text-slate-500">Objetivo</span>{fmtGs(o.monto_objetivo)}</div>
                <div><span className="block text-xs text-slate-500">Comprado</span>{fmtGs(o.comprado)}</div>
                <div><span className="block text-xs text-slate-500">Falta</span>{fmtGs(o.saldo_pendiente)}</div>
                <div><span className="block text-xs text-slate-500">Cumplimiento</span>{o.porcentaje.toFixed(1)}%</div>
              </div>
              {al && <div className={`rounded-lg border px-3 py-2 text-sm ${al.clase}`}>{al.texto}</div>}
            </div>
          );
        })}
      </div>

      {formAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-lg font-semibold">{editId ? "Modificar objetivo" : "Nuevo objetivo de compras"}</h3>
            <label className="block text-sm">
              Nombre
              <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. Compras de diciembre"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm">
              Monto objetivo (Gs.)
              <input value={monto} onChange={(e) => setMonto(e.target.value)} inputMode="numeric" placeholder="10000000"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm">
                Desde
                <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              </label>
              <label className="block text-sm">
                Hasta
                <input type="date" value={hasta} min={desde || hoyISO()} onChange={(e) => setHasta(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              </label>
            </div>
            {formError && <p className="text-sm text-rose-600">{formError}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setFormAbierto(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm">Cancelar</button>
              <button onClick={() => void guardar()} disabled={guardando}
                className="rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {guardando ? "Guardando…" : "Guardar objetivo"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
