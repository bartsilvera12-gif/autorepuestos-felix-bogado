"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";
import type { FacturaEmitidaItem } from "@/app/api/facturas-emitidas/route";

const inputClass =
  "w-full border border-slate-200 rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-[#0EA5E9] text-sm bg-white";
const labelClass = "block text-xs font-medium text-slate-500 mb-1";

const ESTADOS: { value: string; label: string }[] = [
  { value: "", label: "Todos" },
  { value: "aprobado", label: "Aprobada" },
  { value: "generado", label: "Pendiente (generada)" },
  { value: "firmado", label: "Pendiente (firmada)" },
  { value: "enviado", label: "Pendiente (enviada)" },
  { value: "en_proceso", label: "Pendiente (en proceso)" },
  { value: "rechazado", label: "Rechazada" },
  { value: "error_envio", label: "Error de envío" },
  { value: "cancelado", label: "Cancelada" },
];

function etiquetaEstado(e: string): { texto: string; clase: string } {
  switch (e) {
    case "aprobado":
      return { texto: "Aprobada", clase: "bg-emerald-100 text-emerald-900" };
    case "rechazado":
      return { texto: "Rechazada", clase: "bg-red-100 text-red-900" };
    case "cancelado":
      return { texto: "Cancelada", clase: "bg-slate-200 text-slate-600" };
    case "error_envio":
      return { texto: "Error de envío", clase: "bg-orange-100 text-orange-900" };
    case "generado":
    case "firmado":
    case "enviado":
    case "en_proceso":
      return { texto: "Pendiente", clase: "bg-amber-100 text-amber-900" };
    default:
      return { texto: e || "—", clase: "bg-slate-100 text-slate-700" };
  }
}

function formatFecha(iso: string) {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

function rangoMesActual(): { desde: string; hasta: string } {
  const hoy = new Date();
  const y = hoy.getFullYear();
  const m = String(hoy.getMonth() + 1).padStart(2, "0");
  const ultimo = new Date(y, hoy.getMonth() + 1, 0).getDate();
  return { desde: `${y}-${m}-01`, hasta: `${y}-${m}-${String(ultimo).padStart(2, "0")}` };
}

export default function FacturasEmitidasPage() {
  const inicial = useMemo(rangoMesActual, []);
  const [desde, setDesde] = useState(inicial.desde);
  const [hasta, setHasta] = useState(inicial.hasta);
  const [estado, setEstado] = useState("");
  const [cliente, setCliente] = useState("");
  const [items, setItems] = useState<FacturaEmitidaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const p = new URLSearchParams();
      if (desde) p.set("desde", desde);
      if (hasta) p.set("hasta", hasta);
      if (estado) p.set("estado", estado);
      const res = await fetchWithSupabaseSession(`/api/facturas-emitidas?${p.toString()}`);
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? json?.error ?? "No se pudo cargar el listado");
      }
      setItems(json.data.items as FacturaEmitidaItem[]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al cargar");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [desde, hasta, estado]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const filtrados = useMemo(() => {
    const t = cliente.trim().toLowerCase();
    if (!t) return items;
    return items.filter(
      (i) => i.cliente.toLowerCase().includes(t) || i.ruc.toLowerCase().includes(t)
    );
  }, [items, cliente]);

  const abrirKude = async (id: string, descargar: boolean) => {
    try {
      const res = await fetchWithSupabaseSession(
        `/api/facturas/${id}/sifen/kude${descargar ? "?download=1" : ""}`
      );
      if (!res.ok) {
        let msg = "No se pudo obtener el KuDE";
        try {
          const j = await res.json();
          msg = j?.error?.message ?? j?.error ?? msg;
        } catch {
          /* respuesta no JSON */
        }
        alert(msg);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (descargar) {
        const a = document.createElement("a");
        a.href = url;
        a.download = `KuDE-${id}.pdf`;
        a.click();
      } else {
        window.open(url, "_blank");
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Error al abrir el KuDE");
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Facturas emitidas</h1>
        <p className="text-sm text-slate-500">
          Facturas electrónicas con su estado ante SIFEN. Solo consulta: no modifica ventas ni caja.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white border border-slate-200 rounded-xl p-4">
        <div>
          <label className={labelClass} htmlFor="fe-desde">Desde</label>
          <input id="fe-desde" type="date" className={inputClass} value={desde} onChange={(e) => setDesde(e.target.value)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="fe-hasta">Hasta</label>
          <input id="fe-hasta" type="date" className={inputClass} value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="fe-estado">Estado SIFEN</label>
          <select id="fe-estado" className={inputClass} value={estado} onChange={(e) => setEstado(e.target.value)}>
            {ESTADOS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="fe-cliente">Cliente o RUC</label>
          <input
            id="fe-cliente"
            className={inputClass}
            placeholder="Buscar cliente o RUC"
            value={cliente}
            onChange={(e) => setCliente(e.target.value)}
          />
        </div>
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
            <tr>
              <th className="px-3 py-2 text-left">N° factura</th>
              <th className="px-3 py-2 text-left">Fecha de emisión</th>
              <th className="px-3 py-2 text-left">Cliente</th>
              <th className="px-3 py-2 text-left">RUC</th>
              <th className="px-3 py-2 text-left">Estab. / Punto</th>
              <th className="px-3 py-2 text-right">Importe total</th>
              <th className="px-3 py-2 text-left">Estado SIFEN</th>
              <th className="px-3 py-2 text-left">KuDE</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">Cargando…</td></tr>
            ) : filtrados.length === 0 ? (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">No hay facturas para los filtros elegidos.</td></tr>
            ) : (
              filtrados.map((i) => {
                const est = etiquetaEstado(i.estado_sifen);
                return (
                  <tr key={i.factura_id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium">
                      <Link href={`/facturas/${i.factura_id}`} className="text-[#0EA5E9] hover:underline">
                        {i.numero}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{formatFecha(i.fecha)}</td>
                    <td className="px-3 py-2">{i.cliente || "—"}</td>
                    <td className="px-3 py-2">{i.ruc || "—"}</td>
                    <td className="px-3 py-2">
                      {i.establecimiento ? `${i.establecimiento}-${i.punto_expedicion}` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {i.moneda === "USD"
                        ? `USD ${i.monto.toLocaleString("en-US")}`
                        : `Gs. ${Math.round(i.monto).toLocaleString("es-PY")}`}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold ${est.clase}`}>
                        {est.texto}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {i.estado_sifen === "aprobado" ? (
                        <>
                          <button type="button" className="text-[#0EA5E9] hover:underline mr-3" onClick={() => abrirKude(i.factura_id, false)}>
                            Ver KuDE
                          </button>
                          <button type="button" className="text-[#0EA5E9] hover:underline" onClick={() => abrirKude(i.factura_id, true)}>
                            Descargar
                          </button>
                        </>
                      ) : (
                        <span className="text-slate-400 text-xs">No disponible</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-400">{filtrados.length} factura(s)</p>
    </div>
  );
}
