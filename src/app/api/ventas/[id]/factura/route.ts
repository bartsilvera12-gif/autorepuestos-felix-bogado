import { NextRequest, NextResponse } from "next/server";
import { getFacturasSupabaseFromAuth } from "@/lib/facturacion/facturas-service-client";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import { montosFacturaItemParaInsert, type TasaIvaItem } from "@/lib/facturacion/factura-item-montos";
import { obtenerSiguienteNumeroFacturaEmpresa } from "@/lib/facturacion/factura-suscripcion-servidor";
import { fechaMasDiasCalendario } from "@/lib/fechas/calendario";

/**
 * /api/ventas/[id]/factura
 *
 * GET  → devuelve la factura ya vinculada a la venta (o null) y su estado SIFEN.
 * POST → crea (una sola vez) la factura comercial de la venta, tomando cliente e ítems de la
 *        venta ya registrada. NO toca stock, caja ni la venta: solo genera `facturas` +
 *        `factura_items` con `venta_id`. La emisión SIFEN y el KuDE se hacen luego desde
 *        /facturas/[id] con el módulo existente. Es idempotente: si ya hay una, la devuelve.
 */

type VentaRow = {
  id: string;
  cliente_id: string | null;
  moneda: string | null;
  tipo_venta: string | null;
  plazo_dias: number | null;
  estado: string | null;
  fecha: string;
};

function tasaDesdeTipoIva(t: string | null | undefined): TasaIvaItem {
  const s = String(t ?? "").trim().toUpperCase();
  if (s === "EXENTA") return 0;
  if (s === "5%") return 5;
  return 10;
}

async function facturaVigenteDeVenta(
  supabase: NonNullable<Awaited<ReturnType<typeof getFacturasSupabaseFromAuth>>>["supabase"],
  empresaId: string,
  ventaId: string
) {
  const { data } = await supabase
    .from("facturas")
    .select("id, numero_factura, estado")
    .eq("empresa_id", empresaId)
    .eq("venta_id", ventaId)
    .is("anulado_at", null)
    .limit(1)
    .maybeSingle();
  return (data as { id: string; numero_factura: string; estado: string } | null) ?? null;
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getFacturasSupabaseFromAuth(request);
    if (!auth) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { id } = await ctx.params;
    const f = await facturaVigenteDeVenta(auth.supabase, auth.auth.empresa_id, id);
    if (!f) return NextResponse.json(successResponse({ factura: null }));
    const { data: fe } = await auth.supabase
      .from("factura_electronica")
      .select("estado_sifen")
      .eq("empresa_id", auth.auth.empresa_id)
      .eq("factura_id", f.id)
      .maybeSingle();
    return NextResponse.json(
      successResponse({
        factura: { ...f, estado_sifen: (fe as { estado_sifen?: string } | null)?.estado_sifen ?? null },
      })
    );
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getFacturasSupabaseFromAuth(request);
    if (!auth) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase } = auth;
    const empresaId = auth.auth.empresa_id;
    const { id } = await ctx.params;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }

    const existente = await facturaVigenteDeVenta(supabase, empresaId, id);
    if (existente) {
      return NextResponse.json(successResponse({ factura_id: existente.id, numero_factura: existente.numero_factura, existente: true }));
    }

    const { data: ventaData, error: errVenta } = await supabase
      .from("ventas")
      .select("id, cliente_id, moneda, tipo_venta, plazo_dias, estado, fecha")
      .eq("id", id)
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (errVenta) return NextResponse.json(errorResponse(errVenta.message), { status: 400 });
    if (!ventaData) return NextResponse.json(errorResponse("Venta no encontrada"), { status: 404 });
    const venta = ventaData as unknown as VentaRow;
    if (venta.estado === "anulada") {
      return NextResponse.json(errorResponse("La venta está anulada: no se puede facturar."), { status: 400 });
    }

    const bodyCliente = typeof body.cliente_id === "string" ? body.cliente_id.trim() : "";
    const consumidorFinal = body.consumidor_final === true;

    /**
     * Resolución del cliente para la factura:
     *   1) venta.cliente_id si está cargado.
     *   2) body.cliente_id si el usuario lo seleccionó en el modal.
     *   3) body.consumidor_final === true → resolver (o crear) el cliente genérico
     *      "CONSUMIDOR FINAL" de la empresa. Soporta ventas rápidas de mostrador
     *      donde el receptor no quiere/puede dejar sus datos. SIFEN acepta esto
     *      para consumidor final no identificado (DNIT).
     */
    let clienteId = venta.cliente_id || bodyCliente;

    if (!clienteId && consumidorFinal) {
      const { data: generico } = await supabase
        .from("clientes")
        .select("id")
        .eq("empresa_id", empresaId)
        .eq("nombre", "CONSUMIDOR FINAL")
        .limit(1)
        .maybeSingle();
      if (generico && typeof (generico as { id?: string }).id === "string") {
        clienteId = (generico as { id: string }).id;
      } else {
        const { data: nuevo, error: errNuevo } = await supabase
          .from("clientes")
          .insert([{ empresa_id: empresaId, nombre: "CONSUMIDOR FINAL", tipo_cliente: "persona" }])
          .select("id")
          .single();
        if (errNuevo || !nuevo) {
          return NextResponse.json(
            errorResponse(errNuevo?.message ?? "No se pudo crear el cliente genérico"),
            { status: 400 }
          );
        }
        clienteId = (nuevo as { id: string }).id;
      }
    }

    if (!clienteId) {
      return NextResponse.json(
        { ...errorResponse("Elegí el cliente al que se le emite la factura."), code: "CLIENTE_REQUERIDO" },
        { status: 400 }
      );
    }
    const { data: cli } = await supabase
      .from("clientes")
      .select("id")
      .eq("id", clienteId)
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (!cli) return NextResponse.json(errorResponse("Cliente no encontrado"), { status: 400 });

    const { data: itemsData, error: errItems } = await supabase
      .from("ventas_items")
      .select("producto_nombre, sku, cantidad, precio_venta, tipo_iva, total_linea")
      .eq("venta_id", id)
      .eq("empresa_id", empresaId);
    if (errItems) return NextResponse.json(errorResponse(errItems.message), { status: 400 });
    const items = (itemsData ?? []) as Array<{
      producto_nombre: string;
      sku: string;
      cantidad: number | string;
      precio_venta: number | string;
      tipo_iva: string;
      total_linea: number | string;
    }>;
    if (items.length === 0) {
      return NextResponse.json(errorResponse("La venta no tiene ítems."), { status: 400 });
    }

    const moneda = venta.moneda === "USD" ? "USD" : "GS";
    const lineas = items.map((it) => {
      const cant = Number(it.cantidad) > 0 ? Number(it.cantidad) : 1;
      const m = montosFacturaItemParaInsert({
        totalLinea: Number(it.total_linea),
        moneda,
        cantidad: cant,
        precioUnitario: Number(it.precio_venta),
        tasaIva: tasaDesdeTipoIva(it.tipo_iva),
      });
      return { it, cant, m };
    });
    const monto = lineas.reduce((s, l) => s + l.m.total, 0);

    const fechaYmd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Asuncion" }).format(new Date(venta.fecha));
    const esCredito = String(venta.tipo_venta).toUpperCase() === "CREDITO";
    const fechaVenc = esCredito ? fechaMasDiasCalendario(fechaYmd, Number(venta.plazo_dias) || 30) : fechaYmd;
    const numeroFactura = await obtenerSiguienteNumeroFacturaEmpresa(supabase, empresaId);

    const { data: fac, error: errFac } = await supabase
      .from("facturas")
      .insert([
        {
          empresa_id: empresaId,
          cliente_id: clienteId,
          venta_id: id,
          numero_factura: numeroFactura,
          fecha: fechaYmd,
          fecha_vencimiento: fechaVenc,
          monto,
          // Contado: la venta ya se cobró en caja → la factura nace saldada (no duplica cobros).
          saldo: esCredito ? monto : 0,
          estado: esCredito ? "Pendiente" : "Pagado",
          tipo: esCredito ? "credito" : "contado",
          moneda,
        },
      ])
      .select()
      .single();
    if (errFac || !fac?.id) {
      // Carrera con otro click: si el índice único frenó el insert, devolvemos la ya creada.
      const otra = await facturaVigenteDeVenta(supabase, empresaId, id);
      if (otra) {
        return NextResponse.json(successResponse({ factura_id: otra.id, numero_factura: otra.numero_factura, existente: true }));
      }
      return NextResponse.json(errorResponse(errFac?.message ?? "No se pudo crear la factura"), { status: 400 });
    }

    const { error: errIns } = await supabase.from("factura_items").insert(
      lineas.map((l) => ({
        factura_id: fac.id,
        empresa_id: empresaId,
        descripcion: l.it.producto_nombre,
        cantidad: l.cant,
        precio_unitario: l.m.precio_unitario,
        subtotal: l.m.subtotal,
        iva: l.m.iva,
        total: l.m.total,
      }))
    );
    if (errIns) {
      await supabase.from("facturas").delete().eq("id", fac.id).eq("empresa_id", empresaId);
      return NextResponse.json(errorResponse(`No se pudo registrar el detalle de la factura: ${errIns.message}`), { status: 400 });
    }

    return NextResponse.json(successResponse({ factura_id: fac.id as string, numero_factura: numeroFactura, existente: false }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
