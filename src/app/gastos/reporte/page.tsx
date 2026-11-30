"use client";

import { useEffect, useMemo, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import ExportExcelButton from "@/components/ui/ExportExcelButton";
import { getGastos, type Gasto } from "@/lib/gastos/actions";
import { getGastoCategorias, type GastoCategoria } from "@/lib/gastos/categorias";

const fInput =
  "px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4FAEB2] bg-white";
const fLabel = "block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1";

const formatGs = (v: number) => `Gs. ${Math.round(v).toLocaleString("es-PY")}`;
function formatFecha(s: string) {
  const [y, m, d] = s.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : s;
}

export default function ReporteGastosPage() {
  const [gastos, setGastos] = useState<Gasto[]>([]);
  const [cats, setCats] = useState<GastoCategoria[]>([]);
  const [cargando, setCargando] = useState(true);
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [categoria, setCategoria] = useState("");

  useEffect(() => {
    Promise.all([getGastos().catch(() => []), getGastoCategorias().catch(() => [])])
      .then(([g, c]) => {
        setGastos(g);
        setCats(c);
      })
      .finally(() => setCargando(false));
  }, []);

  const filtrados = useMemo(
    () =>
      gastos.filter(
        (g) =>
          (!desde || g.fecha.slice(0, 10) >= desde) &&
          (!hasta || g.fecha.slice(0, 10) <= hasta) &&
          (!categoria || g.categoria === categoria)
      ),
    [gastos, desde, hasta, categoria]
  );

  const { porCategoria, total } = useMemo(() => {
    const m = new Map<string, { cantidad: number; total: number }>();
    let t = 0;
    for (const g of filtrados) {
      const k = g.categoria || "SIN CATEGORÍA";
      const c = m.get(k) ?? { cantidad: 0, total: 0 };
      c.cantidad += 1;
      c.total += g.monto;
      t += g.monto;
      m.set(k, c);
    }
    return {
      porCategoria: [...m.entries()].map(([nombre, v]) => ({ nombre, ...v })).sort((a, b) => b.total - a.total),
      total: t,
    };
  }, [filtrados]);

  const nombresCat = useMemo(() => {
    const set = new Set(cats.map((c) => c.nombre));
    for (const g of gastos) if (g.categoria) set.add(g.categoria);
    return [...set].sort();
  }, [cats, gastos]);

  const qs = new URLSearchParams();
  if (desde) qs.set("desde", desde);
  if (hasta) qs.set("hasta", hasta);
  if (categoria) qs.set("categoria", categoria);
  const exportUrl = (f: "xlsx" | "pdf") => `/api/gastos/export?${new URLSearchParams([...qs, ["formato", f]]).toString()}`;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Zentra · Egresos"
        title="Reporte de gastos"
        description="Gastos por categoría y período"
        backHref="/gastos"
        backLabel="Gastos"
        actions={
          <>
            <ExportExcelButton url={exportUrl("xlsx")} />
            <a
              href={exportUrl("pdf")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 px-3 py-2 rounded-lg"
            >
              Exportar PDF
            </a>
          </>
        }
      />

      <div className="flex flex-wrap gap-3 bg-white border border-slate-200 rounded-xl p-4">
        <div>
          <label className={fLabel}>Desde</label>
          <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={fInput} />
        </div>
        <div>
          <label className={fLabel}>Hasta</label>
          <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className={fInput} />
        </div>
        <div>
          <label className={fLabel}>Categoría</label>
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={fInput}>
            <option value="">Todas las categorías</option>
            {nombresCat.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>

      {cargando ? (
        <p className="text-slate-500 animate-pulse">Cargando…</p>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 lg:col-span-1">
              <h2 className="text-base font-semibold text-slate-800 mb-1">Total general de gastos</h2>
              <p className="text-2xl font-bold text-slate-900 tabular-nums">{formatGs(total)}</p>
              <p className="text-xs text-slate-500 mt-1">{filtrados.length} gastos</p>
              <h2 className="text-base font-semibold text-slate-800 mt-6 mb-3">Total por categoría</h2>
              {porCategoria.length === 0 ? (
                <p className="text-sm text-slate-400">Sin datos.</p>
              ) : (
                <table className="w-full text-sm">
                  <tbody>
                    {porCategoria.map((c) => (
                      <tr key={c.nombre} className="border-b border-slate-100 last:border-0">
                        <td className="py-2 pr-2 text-slate-700">
                          {c.nombre}
                          <span className="text-xs text-slate-400"> ({total > 0 ? Math.round((c.total / total) * 100) : 0}%)</span>
                        </td>
                        <td className="py-2 text-right tabular-nums font-semibold text-slate-800">{formatGs(c.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 lg:col-span-2 overflow-x-auto">
              <h2 className="text-base font-semibold text-slate-800 mb-3">Detalle</h2>
              {filtrados.length === 0 ? (
                <p className="text-sm text-slate-400">No hay gastos en el período.</p>
              ) : (
                <table className="w-full min-w-[520px] text-left text-sm">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="py-2.5 pr-4 font-medium">Fecha</th>
                      <th className="py-2.5 pr-4 font-medium">Categoría</th>
                      <th className="py-2.5 pr-4 font-medium">Descripción</th>
                      <th className="py-2.5 font-medium text-right">Importe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtrados.map((g) => (
                      <tr key={g.id} className="border-b border-slate-100 last:border-0">
                        <td className="py-2.5 pr-4 text-slate-600 tabular-nums">{formatFecha(g.fecha)}</td>
                        <td className="py-2.5 pr-4 text-slate-700">{g.categoria || "—"}</td>
                        <td className="py-2.5 pr-4 text-slate-600">{g.descripcion || "—"}</td>
                        <td className="py-2.5 text-right tabular-nums font-semibold text-slate-800">{formatGs(g.monto)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
