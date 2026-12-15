"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";

type Pago = {
  id: string;
  fecha: string;
  monto_capital: number | string;
  monto_interes: number | string;
  observaciones: string | null;
};

type Prestamo = {
  id: string;
  prestamista: string;
  monto: number | string;
  fecha: string;
  fecha_vencimiento: string | null;
  tasa_interes: number | string;
  observaciones: string | null;
  estado: string;
  total_pagado_capital: number;
  total_pagado_interes: number;
  saldo_pendiente: number;
  pagos: Pago[];
};

function fmtGs(v: number | string) {
  return `Gs. ${Math.round(Number(v)).toLocaleString("es-PY")}`;
}
function fmtFecha(iso: string | null) {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });

const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

export default function PrestamosPage() {
  const [items, setItems] = useState<Prestamo[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mostrarForm, setMostrarForm] = useState(false);
  const [prestamista, setPrestamista] = useState("");
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(hoy());
  const [vencimiento, setVencimiento] = useState("");
  const [interes, setInteres] = useState("");
  const [obs, setObs] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [pagoDe, setPagoDe] = useState<Prestamo | null>(null);
  const [pCapital, setPCapital] = useState("");
  const [pInteres, setPInteres] = useState("");
  const [pFecha, setPFecha] = useState(hoy());
  const [pObs, setPObs] = useState("");
  const [pagando, setPagando] = useState(false);
  const [pagoError, setPagoError] = useState<string | null>(null);
  const [verPagos, setVerPagos] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await fetchWithSupabaseSession("/api/prestamos", { cache: "no-store" });
      const j = await r.json();
      if (!j?.success) throw new Error(j?.error ?? "Error");
      setItems(j.data as Prestamo[]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron cargar los préstamos.");
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { void cargar(); }, [cargar]);

  async function guardarPrestamo() {
    setGuardando(true); setFormError(null);
    try {
      const r = await fetchWithSupabaseSession("/api/prestamos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prestamista, monto: Number(monto), fecha,
          fecha_vencimiento: vencimiento || null,
          tasa_interes: interes ? Number(interes) : 0,
          observaciones: obs,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.success) throw new Error(j?.error ?? `Error ${r.status}`);
      setPrestamista(""); setMonto(""); setVencimiento(""); setInteres(""); setObs("");
      setMostrarForm(false);
      await cargar();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  async function guardarPago() {
    if (!pagoDe) return;
    setPagando(true); setPagoError(null);
    try {
      const r = await fetchWithSupabaseSession(`/api/prestamos/${pagoDe.id}/pagos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          monto_capital: pCapital ? Number(pCapital) : 0,
          monto_interes: pInteres ? Number(pInteres) : 0,
          fecha: pFecha,
          observaciones: pObs,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.success) throw new Error(j?.error ?? `Error ${r.status}`);
      setPagoDe(null); setPCapital(""); setPInteres(""); setPObs("");
      await cargar();
    } catch (e) {
      setPagoError(e instanceof Error ? e.message : "No se pudo registrar el pago.");
    } finally {
      setPagando(false);
    }
  }

  const totalOriginal = items.reduce((s, p) => s + Number(p.monto), 0);
  const totalPagado = items.reduce((s, p) => s + p.total_pagado_capital, 0);
  const totalSaldo = items.reduce((s, p) => s + p.saldo_pendiente, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Zentra · Finanzas"
        title="Préstamos"
        description="Deudas por préstamos recibidos. No generan ingresos en caja."
        actions={
          <button
            type="button"
            onClick={() => setMostrarForm((v) => !v)}
            className="rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            {mostrarForm ? "Cancelar" : "Nuevo préstamo"}
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard compact label="Monto original" value={fmtGs(totalOriginal)} />
        <StatCard compact label="Total pagado (capital)" value={fmtGs(totalPagado)} />
        <StatCard compact label="Saldo pendiente" value={fmtGs(totalSaldo)} accent />
      </div>

      {mostrarForm && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-800">Registrar préstamo o deuda existente</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="text-sm text-slate-600">
              Prestamista o entidad financiera
              <input className={inputCls} value={prestamista} onChange={(e) => setPrestamista(e.target.value)} />
            </label>
            <label className="text-sm text-slate-600">
              Monto del préstamo
              <input type="number" min="0" className={inputCls} value={monto} onChange={(e) => setMonto(e.target.value)} />
            </label>
            <label className="text-sm text-slate-600">
              Fecha del préstamo
              <input type="date" className={inputCls} value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </label>
            <label className="text-sm text-slate-600">
              Fecha de vencimiento
              <input type="date" className={inputCls} value={vencimiento} onChange={(e) => setVencimiento(e.target.value)} />
            </label>
            <label className="text-sm text-slate-600">
              Interés (% anual, si corresponde)
              <input type="number" min="0" className={inputCls} value={interes} onChange={(e) => setInteres(e.target.value)} />
            </label>
            <label className="text-sm text-slate-600">
              Observaciones
              <input className={inputCls} value={obs} onChange={(e) => setObs(e.target.value)} />
            </label>
          </div>
          {formError && <p className="text-sm text-red-600">{formError}</p>}
          <button
            type="button"
            disabled={guardando || !prestamista.trim() || !(Number(monto) > 0)}
            onClick={guardarPrestamo}
            className="rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {guardando ? "Guardando…" : "Guardar préstamo"}
          </button>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        {cargando ? (
          <p className="animate-pulse text-slate-500">Cargando…</p>
        ) : error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-slate-400">Todavía no hay préstamos registrados.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead>
                <tr className="border-b text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Prestamista</th>
                  <th className="py-2.5 pr-4 font-medium">Fecha</th>
                  <th className="py-2.5 pr-4 font-medium">Vence</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Monto original</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Pagado (capital)</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Intereses pagados</th>
                  <th className="py-2.5 pr-4 text-right font-medium">Saldo</th>
                  <th className="py-2.5 font-medium" />
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <Fragment key={p.id}>
                    <tr className="border-b border-slate-100">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-slate-800">{p.prestamista}</div>
                        {p.observaciones && <div className="text-xs text-slate-400">{p.observaciones}</div>}
                      </td>
                      <td className="py-3 pr-4 text-xs tabular-nums">{fmtFecha(p.fecha)}</td>
                      <td className="py-3 pr-4 text-xs tabular-nums">{fmtFecha(p.fecha_vencimiento)}</td>
                      <td className="py-3 pr-4 text-right tabular-nums">{fmtGs(p.monto)}</td>
                      <td className="py-3 pr-4 text-right tabular-nums text-emerald-600">{fmtGs(p.total_pagado_capital)}</td>
                      <td className="py-3 pr-4 text-right tabular-nums">{fmtGs(p.total_pagado_interes)}</td>
                      <td className="py-3 pr-4 text-right font-semibold tabular-nums text-rose-600">{fmtGs(p.saldo_pendiente)}</td>
                      <td className="space-x-2 py-3 text-right whitespace-nowrap">
                        <button type="button" onClick={() => setVerPagos(verPagos === p.id ? null : p.id)} className="text-xs text-slate-500 underline">
                          Pagos ({p.pagos.length})
                        </button>
                        {p.saldo_pendiente > 0 && (
                          <button
                            type="button"
                            onClick={() => { setPagoDe(p); setPagoError(null); setPFecha(hoy()); }}
                            className="rounded-lg border border-[#4FAEB2] px-3 py-1 text-xs font-medium text-[#4FAEB2]"
                          >
                            Registrar pago
                          </button>
                        )}
                      </td>
                    </tr>
                    {verPagos === p.id && (
                      <tr key={`${p.id}-pagos`} className="bg-slate-50">
                        <td colSpan={8} className="px-4 py-3 text-xs text-slate-600">
                          {p.pagos.length === 0 ? "Sin pagos registrados." : (
                            <ul className="space-y-1">
                              {p.pagos.map((x) => (
                                <li key={x.id}>
                                  {fmtFecha(x.fecha)} — Capital {fmtGs(x.monto_capital)} · Interés {fmtGs(x.monto_interes)}
                                  {x.observaciones ? ` · ${x.observaciones}` : ""}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pagoDe && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-base font-semibold text-slate-800">Registrar pago — {pagoDe.prestamista}</h2>
            <p className="text-xs text-slate-500">Saldo pendiente: {fmtGs(pagoDe.saldo_pendiente)}</p>
            <label className="block text-sm text-slate-600">
              Pago de capital
              <input type="number" min="0" className={inputCls} value={pCapital} onChange={(e) => setPCapital(e.target.value)} />
            </label>
            <label className="block text-sm text-slate-600">
              Pago de interés
              <input type="number" min="0" className={inputCls} value={pInteres} onChange={(e) => setPInteres(e.target.value)} />
            </label>
            <label className="block text-sm text-slate-600">
              Fecha del pago
              <input type="date" className={inputCls} value={pFecha} onChange={(e) => setPFecha(e.target.value)} />
            </label>
            <label className="block text-sm text-slate-600">
              Observaciones del pago
              <input className={inputCls} value={pObs} onChange={(e) => setPObs(e.target.value)} />
            </label>
            {pagoError && <p className="text-sm text-red-600">{pagoError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPagoDe(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
                Cancelar
              </button>
              <button
                type="button"
                disabled={pagando || !(Number(pCapital) > 0 || Number(pInteres) > 0)}
                onClick={guardarPago}
                className="rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {pagando ? "Guardando…" : "Confirmar pago"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
