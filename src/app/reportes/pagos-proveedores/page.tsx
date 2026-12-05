"use client";

import { useEffect, useMemo, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import ExportExcelButton from "@/components/ui/ExportExcelButton";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";

type Pago = {
  id: string;
  numero_control: string | null;
  proveedor_id: string | null;
  proveedor_nombre: string | null;
  monto: number;
  metodo_pago: string | null;
  referencia: string | null;
  fecha: string;
  estado?: string | null;
  monto_original?: number | string | null;
  anulado_motivo?: string | null;
};
type Proveedor = { id: string; nombre: string };

const METODO_LABEL: Record<string, string> = {
  efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta", cheque: "Cheque", otro: "Otro",
};
const inputCls = "rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white outline-none focus:ring-2 focus:ring-[#4FAEB2]/40";

function fmtGs(v: number) {
  return `Gs. ${Math.round(v).toLocaleString("es-PY")}`;
}
function fmtFecha(iso: string) {
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}
function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function primerDiaMes() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

export default function ReportePagosProveedoresPage() {
  const [desde, setDesde] = useState(primerDiaMes());
  const [hasta, setHasta] = useState(hoyISO());
  const [proveedorId, setProveedorId] = useState("");
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [total, setTotal] = useState(0);
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    let cancel = false;
    fetch("/api/proveedores", { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).catch(() => null)
      .then((j) => { if (!cancel && j?.success) setProveedores(j.data?.proveedores ?? []); });
    return () => { cancel = true; };
  }, []);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (desde) p.set("desde", desde);
    if (hasta) p.set("hasta", hasta);
    if (proveedorId) p.set("proveedor_id", proveedorId);
    return p.toString();
  }, [desde, hasta, proveedorId]);

  useEffect(() => {
    let cancel = false;
    setCargando(true);
    fetchWithSupabaseSession(`/api/reportes/pagos-proveedores?${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (cancel) return;
        if (j?.success) { setPagos(j.data?.pagos ?? []); setTotal(j.data?.total ?? 0); }
        else { setPagos([]); setTotal(0); }
      })
      .catch(() => { if (!cancel) { setPagos([]); setTotal(0); } })
      .finally(() => { if (!cancel) setCargando(false); });
    return () => { cancel = true; };
  }, [qs]);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Zentra · Reportes"
        title="Pagos a proveedores"
        description="Pagos realizados a proveedores, con filtros por proveedor y fechas"
        backHref="/reportes"
        backLabel="Reportes"
        actions={<ExportExcelButton url={`/api/reportes/pagos-proveedores?${qs}&format=xlsx`} />}
      />

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">Desde</span>
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">Hasta</span>
            <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">Proveedor</span>
            <select value={proveedorId} onChange={(e) => setProveedorId(e.target.value)} className={inputCls}>
              <option value="">Todos</option>
              {proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StatCard compact label="Total pagado" value={fmtGs(total)} accent hint="suma de los pagos filtrados" />
        <StatCard compact label="Cantidad de pagos" value={String(pagos.filter((p) => p.estado !== "anulado").length)} hint={`${pagos.filter((p) => p.estado === "anulado").length} anulado(s)`} />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left">Proveedor</th>
                <th className="px-4 py-3 text-left">Fecha del pago</th>
                <th className="px-4 py-3 text-left">Factura</th>
                <th className="px-4 py-3 text-left">Método de pago</th>
                <th className="px-4 py-3 text-left">Referencia</th>
                <th className="px-4 py-3 text-right">Importe abonado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cargando && <tr><td colSpan={6} className="py-12 text-center text-sm text-slate-400">Cargando…</td></tr>}
              {!cargando && pagos.length === 0 && (
                <tr><td colSpan={6} className="py-12 text-center text-sm text-slate-400">No hay pagos para los filtros seleccionados.</td></tr>
              )}
              {!cargando && pagos.map((p) => (
                <tr key={p.id} className={`hover:bg-slate-50 ${p.estado === "anulado" ? "text-slate-400 line-through" : ""}`}>
                  <td className="px-4 py-3 text-slate-800">
                    {p.proveedor_nombre ?? "—"}
                    {p.estado === "anulado" && (
                      <span className="ml-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700 no-underline" title={p.anulado_motivo ?? ""}>Anulado</span>
                    )}
                    {p.estado !== "anulado" && p.monto_original != null && (
                      <span className="ml-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700" title={`Importe original: ${fmtGs(Number(p.monto_original))}`}>Editado</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{fmtFecha(p.fecha)}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700">{p.numero_control ?? "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{METODO_LABEL[p.metodo_pago ?? ""] ?? p.metodo_pago ?? "—"}</td>
                  <td className="px-4 py-3 text-slate-500">{p.referencia ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900">{fmtGs(p.monto)}</td>
                </tr>
              ))}
            </tbody>
            {!cargando && pagos.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50/90">
                  <td colSpan={5} className="px-4 py-3 text-xs font-semibold text-slate-700">Total pagado</td>
                  <td className="px-4 py-3 text-right text-sm font-bold tabular-nums text-slate-900">{fmtGs(total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
