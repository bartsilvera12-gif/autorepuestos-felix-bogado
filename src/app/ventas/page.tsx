"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import EdgeScrollArea from "@/components/ui/EdgeScrollArea";
import { FancySelect } from "@/components/ui/FancySelect";
import MobileFab from "@/components/ui/MobileFab";
import { getVentas } from "@/lib/ventas/storage";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";
import PedidosPendientesCaja from "./PedidosPendientesCaja";
import CajaControlPanel from "@/components/caja/CajaControlPanel";
import { esMismoDiaAsuncion } from "@/lib/fecha/asuncion";
import type { Venta, TipoVenta, TipoIvaVenta } from "@/lib/ventas/types";

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatGs(valor: number) {
  return `Gs. ${Math.round(valor).toLocaleString("es-PY")}`;
}

function formatFecha(iso: string) {
  try {
    const d    = new Date(iso);
    const dd   = String(d.getDate()).padStart(2, "0");
    const mm   = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    const hh   = String(d.getHours()).padStart(2, "0");
    const min  = String(d.getMinutes()).padStart(2, "0");
    return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
  } catch {
    return iso;
  }
}

// ── Constantes de estilo ───────────────────────────────────────────────────────

const inputFilterClass =
  "border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white focus:ring-2 focus:ring-[#0EA5E9] focus:outline-none";

const tipoVentaBadge: Record<TipoVenta, string> = {
  CONTADO: "bg-blue-50 text-blue-700",
  CREDITO: "bg-orange-50 text-orange-700",
};

const ivaLabel: Record<TipoIvaVenta, string> = {
  EXENTA: "Exenta",
  "5%":   "IVA 5%",
  "10%":  "IVA 10%",
};

// ── Métricas del día ──────────────────────────────────────────────────────────

function esDeHoy(iso: string): boolean {
  // Compara por día calendario de Paraguay (America/Asuncion), no por el TZ del
  // runtime: una venta hecha de noche PY se guarda con fecha UTC del día siguiente
  // y con `getDate()` local se contaría/descartaría mal.
  try {
    return esMismoDiaAsuncion(iso);
  } catch {
    return false;
  }
}

interface MetricasHoy {
  facturacion:       number;
  cantidadVentas:    number;
  ticketPromedio:    number;
  productosVendidos: number;  // suma de todas las cantidades en todos los ítems
}

function calcularMetricas(ventas: Venta[]): MetricasHoy {
  const deHoy            = ventas.filter((v) => esDeHoy(v.fecha));
  const facturacion      = deHoy.reduce((s, v) => s + v.total, 0);
  const cantidadVentas   = deHoy.length;
  const ticketPromedio   = cantidadVentas > 0 ? facturacion / cantidadVentas : 0;
  const productosVendidos = deHoy.reduce(
    (s, v) => s + v.items.reduce((si, i) => si + i.cantidad, 0),
    0
  );
  return { facturacion, cantidadVentas, ticketPromedio, productosVendidos };
}

// ── Tarjeta métrica ───────────────────────────────────────────────────────────

function MetricCard({
  label, value, sub, accent,
}: {
  label: string; value: string; sub?: string; accent?: boolean;
}) {
  return (
    <div className={`rounded-2xl border px-5 py-4 flex flex-col gap-1 shadow-sm ${
      accent
        ? "bg-[#4FAEB2] border-[#4FAEB2] ring-1 ring-[#4FAEB2]/25"
        : "bg-white border-[#4FAEB2]/30 ring-1 ring-[#4FAEB2]/10"
    }`}>
      <span className={`text-[10px] font-semibold uppercase tracking-[0.14em] ${
        accent ? "text-white/90" : "text-[#4FAEB2]"
      }`}>
        {label}
      </span>
      <span className={`text-2xl font-bold tabular-nums leading-tight ${
        accent ? "text-white" : "text-[#3F8E91]"
      }`}>
        {value}
      </span>
      {sub && <span className={`text-xs ${accent ? "text-white/80" : "text-slate-500"}`}>{sub}</span>}
    </div>
  );
}

// ── Helpers de fila ───────────────────────────────────────────────────────────

/** Muestra el primer producto de la venta y un badge con el resto. */
function ResumenProductos({ v }: { v: Venta }) {
  const primero = v.items[0];
  if (!primero) {
    return (
      <span className="text-xs text-gray-400">Sin líneas cargadas</span>
    );
  }
  const extra   = v.items.length - 1;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-medium text-gray-800 leading-tight">
        {primero.producto_nombre}
      </span>
      <div className="flex items-center gap-2 mt-0.5">
        <span className="font-mono text-xs text-gray-400">{primero.sku}</span>
        {extra > 0 && (
          <span className="bg-gray-100 text-gray-500 text-xs px-1.5 py-0.5 rounded-full font-medium">
            +{extra} más
          </span>
        )}
      </div>
    </div>
  );
}

/** Determina qué mostrar en la celda IVA cuando hay múltiples ítems. */
function ivaResumen(v: Venta): string {
  const tipos = [...new Set(v.items.map((i) => i.tipo_iva))];
  if (tipos.length === 1) return ivaLabel[tipos[0]];
  return "Mixto";
}

// ── Componente principal ───────────────────────────────────────────────────────

export default function VentasPage() {
  const [todas,      setTodas]      = useState<Venta[]>([]);
  const [busqueda,   setBusqueda]   = useState("");
  const [filtroTipo, setFiltroTipo] = useState<TipoVenta | "">("");
  const [filtroIva,  setFiltroIva]  = useState<TipoIvaVenta | "">("");
  const [cargandoLista, setCargandoLista] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  // Detalle de venta (modal al hacer click en la fila)
  const [detalleVenta, setDetalleVenta] = useState<Venta | null>(null);

  // Anulación de venta
  const [anularTarget, setAnularTarget] = useState<Venta | null>(null);
  const [anularMotivo, setAnularMotivo] = useState("");
  const [anularLoading, setAnularLoading] = useState(false);
  const [anularError, setAnularError] = useState<string | null>(null);

  // Factura electrónica desde la venta (crea la factura vinculada y abre su pantalla SIFEN/KuDE)
  const [facturarTarget, setFacturarTarget] = useState<Venta | null>(null);
  const [facturarLoading, setFacturarLoading] = useState(false);
  const [facturarError, setFacturarError] = useState<string | null>(null);
  const [clientesLista, setClientesLista] = useState<Array<{ id: string; nombre?: string | null; empresa?: string | null; ruc?: string | null }>>([]);
  const [clienteBusq, setClienteBusq] = useState("");
  const [facturarClienteId, setFacturarClienteId] = useState("");

  async function irAFactura(v: Venta, clienteId?: string, consumidorFinal?: boolean) {
    setFacturarLoading(true); setFacturarError(null);
    try {
      const body: Record<string, unknown> = {};
      if (clienteId) body.cliente_id = clienteId;
      if (consumidorFinal) body.consumidor_final = true;
      const r = await fetchWithSupabaseSession(`/api/ventas/${v.id}/factura`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j?.success && j.data?.factura_id) {
        window.location.href = `/facturas/${j.data.factura_id}`;
        return;
      }
      if (j?.code === "CLIENTE_REQUERIDO") {
        setFacturarTarget(v);
        if (clientesLista.length === 0) {
          const rc = await fetchWithSupabaseSession("/api/clientes");
          const jc = await rc.json().catch(() => ({}));
          if (rc.ok && Array.isArray(jc?.data)) setClientesLista(jc.data);
        }
        return;
      }
      throw new Error(j?.error ?? `Error ${r.status}`);
    } catch (e) {
      setFacturarTarget(v);
      setFacturarError(e instanceof Error ? e.message : "No se pudo preparar la factura.");
    } finally {
      setFacturarLoading(false);
    }
  }

  // Llegada desde el ticket de la venta (?facturar=<id>): abre directo el flujo de factura electrónica.
  const facturarAutoRef = useRef(false);
  useEffect(() => {
    if (facturarAutoRef.current || cargandoLista || todas.length === 0) return;
    const id = new URLSearchParams(window.location.search).get("facturar");
    if (!id) return;
    const v = todas.find((x) => x.id === id);
    if (!v) return;
    facturarAutoRef.current = true;
    void irAFactura(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todas, cargandoLista]);

  async function confirmarAnulacion() {
    if (!anularTarget) return;
    const motivo = anularMotivo.trim();
    if (motivo.length < 3) { setAnularError("El motivo es obligatorio (mínimo 3 caracteres)."); return; }
    setAnularLoading(true); setAnularError(null);
    try {
      const r = await fetch(`/api/ventas/${anularTarget.id}/anular`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ motivo }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.success) throw new Error(j?.error ?? `Error ${r.status}`);
      setAnularTarget(null); setAnularMotivo("");
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setAnularError(e instanceof Error ? e.message : "No se pudo anular la venta.");
    } finally {
      setAnularLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setCargandoLista(true);
    getVentas().then((data) => {
      if (cancelled) return;
      const ordenadas = [...data].sort((a, b) => {
        const ta = new Date(a.fecha).getTime();
        const tb = new Date(b.fecha).getTime();
        return tb - ta || b.numero_control.localeCompare(a.numero_control);
      });
      setTodas(ordenadas);
    }).finally(() => {
      if (!cancelled) setCargandoLista(false);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const metricas = calcularMetricas(todas);

  const filtradas = todas.filter((v) => {
    // Búsqueda global: número de control, nombre o SKU de cualquier ítem
    if (busqueda.trim() !== "") {
      const t = busqueda.toLowerCase().trim();
      const coincide =
        v.numero_control.toLowerCase().includes(t) ||
        v.items.some(
          (i) =>
            i.producto_nombre.toLowerCase().includes(t) ||
            i.sku.toLowerCase().includes(t)
        );
      if (!coincide) return false;
    }
    // Tipo de venta
    if (filtroTipo !== "" && v.tipo_venta !== filtroTipo) return false;
    // IVA: coincide si al menos un ítem tiene ese tipo
    if (filtroIva !== "" && !v.items.some((i) => i.tipo_iva === filtroIva))
      return false;
    return true;
  });

  const hayFiltros = busqueda || filtroTipo || filtroIva;

  return (
    <div className="space-y-8">

      <div>
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block h-1.5 w-1.5 rounded-full bg-[#4FAEB2]"
            style={{ boxShadow: "0 0 0 3px rgba(79, 174, 178, 0.18)" }}
          />
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#4FAEB2]">
            Zentra · Operaciones
          </p>
        </div>
        <h1 className="mt-1 text-lg font-semibold tracking-tight text-slate-900">Caja</h1>
        <p className="mt-0.5 text-xs text-slate-500">Cobro, facturación y cierre de pedidos</p>
      </div>

      <CajaControlPanel />

      <PedidosPendientesCaja />

      {/* ── Métricas del día ──────────────────────────────────────────────────── */}
      <div>
        <p className="text-xs text-gray-400 uppercase tracking-wide font-medium mb-3">
          Resumen de hoy —{" "}
          {new Date().toLocaleDateString("es-PY", {
            weekday: "long", day: "numeric", month: "long", year: "numeric",
            timeZone: "America/Asuncion",
          })}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Facturación de hoy"
            value={`Gs. ${metricas.facturacion.toLocaleString("es-PY")}`}
            sub="Total incl. IVA"
            accent
          />
          <MetricCard
            label="Ventas de hoy"
            value={String(metricas.cantidadVentas)}
            sub={metricas.cantidadVentas === 1 ? "orden registrada" : "órdenes registradas"}
          />
          <MetricCard
            label="Ticket promedio"
            value={
              metricas.ticketPromedio > 0
                ? `Gs. ${Math.round(metricas.ticketPromedio).toLocaleString("es-PY")}`
                : "—"
            }
            sub="Por orden de venta"
          />
          <MetricCard
            label="Unidades vendidas"
            value={String(metricas.productosVendidos)}
            sub="Unidades despachadas"
          />
        </div>
      </div>

      {/* ── Tabla de ventas ───────────────────────────────────────────────────── */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm ring-1 ring-[#4FAEB2]/15 sm:p-5 lg:p-6">

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Órdenes de venta</h2>
          <Link
            href="/ventas/nueva"
            className="bg-[#0EA5E9] hover:bg-[#0284C7] text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors shadow-sm"
          >
            + Nueva venta
          </Link>
        </div>

        {/* Filtros */}
        <div className="flex flex-wrap items-center gap-3 mb-5 pb-5 border-b border-gray-100">
          <input
            type="text"
            placeholder="Buscar por número, producto o SKU..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            className={`${inputFilterClass} min-w-0 flex-1 sm:min-w-64`}
          />
          <FancySelect
            value={filtroTipo}
            onChange={(v) => setFiltroTipo(v as TipoVenta | "")}
            ariaLabel="Filtrar por tipo de venta"
            className="w-44"
            size="sm"
            options={[
              { value: "", label: "Todos los tipos" },
              { value: "CONTADO", label: "Contado" },
              { value: "CREDITO", label: "Crédito" },
            ]}
          />
          <FancySelect
            value={filtroIva}
            onChange={(v) => setFiltroIva(v as TipoIvaVenta | "")}
            ariaLabel="Filtrar por IVA"
            className="w-44"
            size="sm"
            options={[
              { value: "", label: "Todos los IVA" },
              { value: "EXENTA", label: "Exenta" },
              { value: "5%", label: "IVA 5%" },
              { value: "10%", label: "IVA 10%" },
            ]}
          />
          {hayFiltros && (
            <button
              onClick={() => { setBusqueda(""); setFiltroTipo(""); setFiltroIva(""); }}
              className="text-sm text-gray-400 hover:text-gray-600 transition-colors px-2"
            >
              Limpiar filtros
            </button>
          )}
          <span className="ml-auto text-sm text-gray-400">
            {filtradas.length} de {todas.length} ventas
          </span>
        </div>

        {/* Tabla — min-w fuerza scroll horizontal en mobile; columnas secundarias
            (Items, Cant total, IVA, Pago) se ocultan progresivamente. */}
        <EdgeScrollArea>
          <table className="w-full min-w-[760px] lg:min-w-0 text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-sm font-semibold">
                <th className="py-3 pr-4 font-medium">Número</th>
                <th className="py-3 pr-4 font-medium">Productos</th>
                <th className="hidden py-3 pr-4 text-center font-medium lg:table-cell">Ítems</th>
                <th className="py-3 pr-4 font-medium text-right hidden lg:table-cell">Cant. total</th>
                <th className="py-3 pr-4 font-medium hidden lg:table-cell">IVA</th>
                <th className="py-3 pr-4 font-medium text-right">Total</th>
                <th className="hidden py-3 pr-4 font-medium lg:table-cell">Tipo</th>
                <th className="hidden py-3 pr-4 font-medium lg:table-cell">Pago</th>
                <th className="py-3 pr-4 font-medium">Fecha</th>
                <th className="py-3 font-medium text-center">Ticket</th>
              </tr>
            </thead>
            <tbody>
              {cargandoLista ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-sm text-slate-400">
                    <div className="inline-flex items-center gap-2">
                      <svg className="h-4 w-4 animate-spin text-[#4FAEB2]" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
                        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
                        <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                      </svg>
                      Cargando ventas…
                    </div>
                  </td>
                </tr>
              ) : filtradas.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-gray-400">
                    {todas.length === 0
                      ? "No hay ventas registradas"
                      : "Ninguna venta coincide con los filtros"}
                  </td>
                </tr>
              ) : (
                filtradas.map((v) => {
                  const cantTotal = v.items.reduce((s, i) => s + i.cantidad, 0);
                  return (
                    <tr
                      key={v.id}
                      className="border-b border-slate-200 last:border-0 hover:bg-[#4FAEB2]/[0.04] transition-colors cursor-pointer"
                      onClick={() => setDetalleVenta(v)}
                      title="Click para ver detalle"
                    >
                      <td className="py-4 pr-4 font-mono text-xs text-gray-500 align-middle">
                        {v.numero_control}
                      </td>
                      <td className="py-4 pr-4 align-middle">
                        <ResumenProductos v={v} />
                      </td>
                      <td className="hidden py-4 pr-4 text-center align-middle lg:table-cell">
                        <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-gray-100 text-xs font-semibold text-gray-600">
                          {v.items.length}
                        </span>
                      </td>
                      <td className="py-4 pr-4 text-right tabular-nums text-gray-700 align-middle hidden lg:table-cell">
                        {cantTotal}
                      </td>
                      <td className="py-4 pr-4 align-middle hidden lg:table-cell">
                        <span className="px-2 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700">
                          {ivaResumen(v)}
                        </span>
                      </td>
                      <td className="py-4 pr-4 text-right tabular-nums font-semibold text-gray-800 align-middle">
                        {formatGs(v.total)}
                      </td>
                      <td className="hidden py-4 pr-4 align-middle lg:table-cell">
                        <span className={`px-2 py-1 rounded-full text-xs font-semibold ${tipoVentaBadge[v.tipo_venta]}`}>
                          {v.tipo_venta === "CONTADO"
                            ? "Contado"
                            : `Crédito ${v.plazo_dias ?? ""}d`}
                        </span>
                      </td>
                      <td className="hidden py-4 pr-4 align-middle text-xs text-gray-600 lg:table-cell">
                        {v.metodo_pago === "tarjeta" ? "Tarjeta"
                          : v.metodo_pago === "transferencia" ? "Transfer."
                          : v.metodo_pago === "efectivo" ? "Efectivo"
                          : "—"}
                      </td>
                      <td className="py-4 pr-4 text-gray-500 text-xs tabular-nums align-middle">
                        {formatFecha(v.fecha)}
                      </td>
                      <td className="py-4 text-center align-middle">
                        {v.estado === "anulada" ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-red-200">
                            Anulada
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-center" onClick={(e) => e.stopPropagation()}>
                            <a
                              href={`/api/ventas/${v.id}/ticket?mode=comandas`}
                              target="_blank"
                              rel="noopener"
                              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 transition-colors"
                              title="Abrir comandas + ticket cliente"
                            >
                              Imprimir
                            </a>
                            <button
                              type="button"
                              onClick={() => { setFacturarClienteId(""); setClienteBusq(""); setFacturarError(null); void irAFactura(v); }}
                              disabled={facturarLoading}
                              className="inline-flex items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 transition-colors disabled:opacity-50"
                              title="Emitir factura electrónica e imprimir el KuDE (no vuelve a registrar la venta)"
                            >
                              Factura electrónica
                            </button>
                            {v.genera_nota_remision && (
                              <a
                                href={`/api/ventas/${v.id}/ticket?tipo=remision`}
                                target="_blank"
                                rel="noopener"
                                className="inline-flex items-center justify-center rounded-md border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100 transition-colors"
                                title="Nota de remisión (documento no fiscal)"
                              >
                                Nota remisión
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => { setAnularTarget(v); setAnularMotivo(""); setAnularError(null); }}
                              className="inline-flex items-center justify-center rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:border-red-300 hover:bg-red-50 transition-colors"
                              title="Anular venta (reversa stock y caja)"
                            >
                              Anular
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </EdgeScrollArea>

      </div>

      {/* FAB mobile: acceso 1-tap a "+ Nueva venta" desde cualquier scroll position */}
      <MobileFab href="/ventas/nueva" label="Nueva venta" />

      {detalleVenta && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setDetalleVenta(null)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] overflow-hidden rounded-xl bg-white shadow-xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabecera */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
              <div>
                <h3 className="text-lg font-semibold text-[#4FAEB2]">{detalleVenta.numero_control}</h3>
                <p className="text-xs text-slate-500">Detalle de la venta</p>
              </div>
              <button
                type="button"
                onClick={() => setDetalleVenta(null)}
                className="text-slate-400 hover:text-slate-700 transition-colors"
                aria-label="Cerrar"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </div>

            {/* Metadatos */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 px-6 py-4 border-b border-slate-100 text-xs">
              <div>
                <p className="text-slate-400 uppercase tracking-wide mb-1">Fecha y hora</p>
                <p className="text-slate-800 font-medium">{formatFecha(detalleVenta.fecha)}</p>
              </div>
              <div>
                <p className="text-slate-400 uppercase tracking-wide mb-1">Tipo</p>
                <p className="text-slate-800 font-medium">
                  {detalleVenta.tipo_venta === "CONTADO"
                    ? "Contado"
                    : `Crédito ${detalleVenta.plazo_dias ?? ""}d`}
                </p>
              </div>
              <div>
                <p className="text-slate-400 uppercase tracking-wide mb-1">Pago</p>
                <p className="text-slate-800 font-medium capitalize">
                  {detalleVenta.metodo_pago === "tarjeta" ? "Tarjeta"
                    : detalleVenta.metodo_pago === "transferencia" ? "Transferencia"
                    : detalleVenta.metodo_pago === "efectivo" ? "Efectivo"
                    : "—"}
                </p>
              </div>
              <div>
                <p className="text-slate-400 uppercase tracking-wide mb-1">Estado</p>
                <p className="text-slate-800 font-medium capitalize">
                  {detalleVenta.estado === "anulada" ? (
                    <span className="text-red-600">Anulada</span>
                  ) : "Completada"}
                </p>
              </div>
            </div>

            {/* Tabla de ítems */}
            <div className="flex-1 overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-slate-500 text-xs uppercase tracking-wide">
                  <tr>
                    <th className="text-left px-6 py-3 font-medium">Producto</th>
                    <th className="text-right px-4 py-3 font-medium">Cant.</th>
                    <th className="text-right px-4 py-3 font-medium">P. Unit.</th>
                    <th className="text-right px-4 py-3 font-medium">IVA</th>
                    <th className="text-right px-6 py-3 font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detalleVenta.items.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-8 text-center text-sm text-slate-400">
                        Sin líneas cargadas
                      </td>
                    </tr>
                  ) : detalleVenta.items.map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="px-6 py-3">
                        <p className="text-slate-800 font-medium">{it.producto_nombre}</p>
                        {it.sku && <p className="text-xs text-slate-400 font-mono">{it.sku}</p>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{it.cantidad}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatGs(it.precio_venta)}</td>
                      <td className="px-4 py-3 text-right text-xs text-slate-500">
                        {it.tipo_iva === "EXENTA" ? "Exenta" : `IVA ${it.tipo_iva}`}
                      </td>
                      <td className="px-6 py-3 text-right tabular-nums font-semibold text-slate-800">{formatGs(it.total_linea)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totales */}
            <div className="border-t border-slate-100 px-6 py-4 bg-slate-50/60">
              <div className="flex justify-end">
                <div className="w-64 space-y-1 text-sm">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal ({detalleVenta.items.length} ítem{detalleVenta.items.length === 1 ? "" : "s"}, {detalleVenta.items.reduce((s, i) => s + i.cantidad, 0)} u.)</span>
                    <span className="tabular-nums">{formatGs(detalleVenta.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>IVA</span>
                    <span className="tabular-nums">{formatGs(detalleVenta.monto_iva)}</span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-slate-200 text-base font-bold text-slate-900">
                    <span>Total</span>
                    <span className="tabular-nums">{formatGs(detalleVenta.total)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {facturarTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => { if (!facturarLoading) { setFacturarTarget(null); setFacturarError(null); } }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-base font-semibold text-slate-900">Factura electrónica — {facturarTarget.numero_control}</h3>
              <p className="mt-1 text-sm text-slate-600">
                Total: <strong>Gs. {Math.round(facturarTarget.total).toLocaleString("es-PY")}</strong>
              </p>
              <p className="mt-2 text-xs text-slate-500">
                Elegí el cliente de la factura. No se vuelve a registrar la venta, el stock ni la caja.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Cliente *</label>
              <input
                value={clienteBusq}
                onChange={(e) => setClienteBusq(e.target.value)}
                placeholder="Buscar cliente por nombre o RUC"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
              <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {clientesLista
                  .filter((c) => {
                    const q = clienteBusq.trim().toLowerCase();
                    if (!q) return true;
                    return `${c.nombre ?? ""} ${c.empresa ?? ""} ${c.ruc ?? ""}`.toLowerCase().includes(q);
                  })
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setFacturarClienteId(c.id)}
                      className={`block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${facturarClienteId === c.id ? "bg-emerald-50 font-semibold" : ""}`}
                    >
                      {c.empresa || c.nombre}{c.ruc ? ` · RUC ${c.ruc}` : ""}
                    </button>
                  ))}
              </div>
            </div>
            {facturarError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-md px-3 py-2">{facturarError}</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void irAFactura(facturarTarget, undefined, true)}
                disabled={facturarLoading}
                className="rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                title="Factura rápida sin identificar al receptor (CONSUMIDOR FINAL)"
              >
                Omitir — consumidor final
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { if (!facturarLoading) { setFacturarTarget(null); setFacturarError(null); } }}
                  disabled={facturarLoading}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Volver
                </button>
                <button
                  type="button"
                  onClick={() => void irAFactura(facturarTarget, facturarClienteId)}
                  disabled={facturarLoading || !facturarClienteId}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {facturarLoading ? "Preparando…" : "Continuar a la factura"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {anularTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => { if (!anularLoading) { setAnularTarget(null); setAnularError(null); } }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-base font-semibold text-slate-900">Anular venta {anularTarget.numero_control}</h3>
              <p className="mt-1 text-sm text-slate-600">
                Total: <strong>Gs. {Math.round(anularTarget.total).toLocaleString("es-PY")}</strong>
              </p>
              <p className="mt-2 text-xs text-slate-500">
                Se revertirá el stock de cada producto y, si la caja del turno sigue abierta, se descontará el monto cobrado.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Motivo de la anulación *</label>
              <textarea
                value={anularMotivo}
                onChange={(e) => setAnularMotivo(e.target.value)}
                placeholder="Ej. Error de carga, cliente devolvió, producto roto…"
                rows={3}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-red-500/30"
              />
            </div>
            {anularError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-md px-3 py-2">{anularError}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { if (!anularLoading) { setAnularTarget(null); setAnularError(null); } }}
                disabled={anularLoading}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Volver
              </button>
              <button
                type="button"
                onClick={confirmarAnulacion}
                disabled={anularLoading || anularMotivo.trim().length < 3}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {anularLoading ? "Anulando…" : "Sí, anular venta"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
