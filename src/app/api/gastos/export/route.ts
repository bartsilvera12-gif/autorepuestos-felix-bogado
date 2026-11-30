import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { membreteA4 } from "@/lib/documentos/membrete";
import { sheetFromRows, buildXlsxBufferSheets, xlsxResponseHeaders } from "@/lib/excel/export";

/**
 * GET /api/gastos/export?formato=xlsx|pdf&desde=YYYY-MM-DD&hasta=YYYY-MM-DD&categoria=NOMBRE
 * Reporte de gastos (detalle + total por categoría + total general). Solo lectura.
 */
function esc(v: unknown): string {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const fmtGs = (n: number) => "Gs. " + Math.round(n).toLocaleString("es-PY");
function fmtFecha(s: string) {
  const [y, m, d] = s.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : s;
}
const reYmd = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  const ctx = await getTenantSupabaseFromAuth(request);
  if (!ctx) return new NextResponse("No autorizado", { status: 401 });
  try {
    const sp = new URL(request.url).searchParams;
    const formato = sp.get("formato") === "pdf" ? "pdf" : "xlsx";
    const desde = reYmd.test(sp.get("desde") ?? "") ? (sp.get("desde") as string) : "";
    const hasta = reYmd.test(sp.get("hasta") ?? "") ? (sp.get("hasta") as string) : "";
    const categoria = (sp.get("categoria") ?? "").trim();

    let q = ctx.supabase
      .from("gastos")
      .select("fecha, categoria, descripcion, monto")
      .eq("empresa_id", ctx.auth.empresa_id)
      .order("fecha", { ascending: false });
    if (desde) q = q.gte("fecha", desde);
    if (hasta) q = q.lte("fecha", hasta);
    if (categoria) q = q.eq("categoria", categoria);
    const { data, error } = await q;
    if (error) return new NextResponse(error.message, { status: 400 });

    const rows = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      fecha: String(r.fecha ?? "").slice(0, 10),
      categoria: String(r.categoria ?? "") || "SIN CATEGORÍA",
      descripcion: String(r.descripcion ?? ""),
      monto: Number(r.monto) || 0,
    }));
    const porCat = new Map<string, { cantidad: number; total: number }>();
    for (const r of rows) {
      const c = porCat.get(r.categoria) ?? { cantidad: 0, total: 0 };
      c.cantidad += 1;
      c.total += r.monto;
      porCat.set(r.categoria, c);
    }
    const totales = [...porCat.entries()].map(([nombre, v]) => ({ nombre, ...v })).sort((a, b) => b.total - a.total);
    const totalGeneral = rows.reduce((a, r) => a + r.monto, 0);
    const periodo = `${desde ? fmtFecha(desde) : "inicio"} al ${hasta ? fmtFecha(hasta) : "hoy"}`;

    if (formato === "xlsx") {
      const buf = buildXlsxBufferSheets([
        sheetFromRows("Gastos", rows, [
          { header: "Fecha", value: (x) => fmtFecha(x.fecha), width: 12 },
          { header: "Categoría", value: (x) => x.categoria, width: 28 },
          { header: "Descripción", value: (x) => x.descripcion, width: 44 },
          { header: "Importe", value: (x) => x.monto, width: 16 },
        ]),
        sheetFromRows(
          "Total por categoría",
          [...totales, { nombre: "TOTAL GENERAL", cantidad: rows.length, total: totalGeneral }],
          [
            { header: "Categoría", value: (x) => x.nombre, width: 30 },
            { header: "Cantidad", value: (x) => x.cantidad, width: 10 },
            { header: "Total", value: (x) => x.total, width: 18 },
          ]
        ),
      ]);
      return new Response(new Uint8Array(buf), { status: 200, headers: xlsxResponseHeaders("reporte-gastos") });
    }

    const filas = rows
      .map(
        (r) =>
          `<tr><td>${fmtFecha(r.fecha)}</td><td>${esc(r.categoria)}</td><td>${esc(r.descripcion || "—")}</td><td class="r">${fmtGs(r.monto)}</td></tr>`
      )
      .join("");
    const filasCat = totales
      .map((t) => `<tr><td>${esc(t.nombre)}</td><td class="r">${t.cantidad}</td><td class="r">${fmtGs(t.total)}</td></tr>`)
      .join("");
    const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reporte de gastos</title>
<style>
  *{box-sizing:border-box} html,body{margin:0;padding:0}
  body{font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#1f2937;background:#f3f4f6}
  .page{width:210mm;min-height:297mm;margin:0 auto;background:#fff;padding:16mm 14mm}
  .head{border-bottom:3px solid #4FAEB2;padding-bottom:10px}
  .t{font-size:21px;font-weight:800} .s{color:#6b7280;font-size:12px;margin-top:3px}
  table{width:100%;border-collapse:collapse;margin-top:14px;font-size:12px}
  thead th{background:#4FAEB2;color:#fff;text-align:left;padding:6px 8px;font-size:10px;text-transform:uppercase}
  thead th.r{text-align:right} tbody td{padding:6px 8px;border-bottom:1px solid #eef2f4} td.r{text-align:right}
  h2{font-size:13px;margin:20px 0 0}
  .tot{margin-top:12px;text-align:right;font-size:15px;font-weight:800}
  .toolbar{position:sticky;top:0;background:#111827;padding:10px;text-align:center}
  .toolbar button{background:#4FAEB2;color:#fff;border:0;padding:8px 16px;border-radius:6px;font-size:14px;cursor:pointer}
  @media print{body{background:#fff}.toolbar{display:none}.page{width:auto;min-height:auto;margin:0;padding:10mm}@page{size:A4;margin:10mm}}
</style></head><body>
<div class="toolbar"><button onclick="window.print()">Imprimir / Guardar PDF</button></div>
<div class="page">
  ${membreteA4()}
  <div class="head"><div class="t">REPORTE DE GASTOS</div>
  <div class="s">Período: ${esc(periodo)} · Categoría: ${esc(categoria || "Todas")}</div></div>
  <h2>Total por categoría</h2>
  <table><thead><tr><th>Categoría</th><th class="r">Cantidad</th><th class="r">Total</th></tr></thead>
  <tbody>${filasCat || `<tr><td colspan="3" style="text-align:center">Sin gastos</td></tr>`}</tbody></table>
  <p class="tot">Total general: ${fmtGs(totalGeneral)}</p>
  <h2>Detalle</h2>
  <table><thead><tr><th>Fecha</th><th>Categoría</th><th>Descripción</th><th class="r">Importe</th></tr></thead>
  <tbody>${filas || `<tr><td colspan="4" style="text-align:center">Sin gastos en el período</td></tr>`}</tbody></table>
</div></body></html>`;
    return new NextResponse(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
  } catch (err) {
    console.error("[/api/gastos/export]", err instanceof Error ? err.message : err);
    return new NextResponse("No se pudo generar el reporte", { status: 500 });
  }
}
