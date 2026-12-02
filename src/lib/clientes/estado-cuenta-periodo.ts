/**
 * Filtro por período del estado de cuenta (solo lectura; no toca saldos reales).
 * Saldo anterior = créditos emitidos antes de "desde" menos cobros hechos antes de "desde".
 * Saldo final = lo mismo pero hasta la fecha "hasta".
 */
export type Periodo = { desde: string | null; hasta: string | null };

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function leerPeriodo(sp: URLSearchParams): Periodo {
  const d = (sp.get("desde") ?? "").trim();
  const h = (sp.get("hasta") ?? "").trim();
  return { desde: RE_FECHA.test(d) ? d : null, hasta: RE_FECHA.test(h) ? h : null };
}

export function hayPeriodo(p: Periodo): boolean {
  return !!(p.desde || p.hasta);
}

export function dia(v: unknown): string {
  return v ? String(v).slice(0, 10) : "";
}

export function enPeriodo(fecha: unknown, p: Periodo): boolean {
  const f = dia(fecha);
  if (!f) return !hayPeriodo(p);
  if (p.desde && f < p.desde) return false;
  if (p.hasta && f > p.hasta) return false;
  return true;
}

type CxcRow = { id?: unknown; fecha_emision?: unknown; total?: unknown; estado?: unknown };
type CobroRow = { cuenta_por_cobrar_id?: unknown; fecha_pago?: unknown; monto?: unknown };

export function calcularSaldosPeriodo(cxc: CxcRow[], cobros: CobroRow[], p: Periodo) {
  const vigentes = cxc.filter((r) => r.estado !== "anulado");
  const ids = new Set(vigentes.map((r) => String(r.id)));
  const cobrosVig = cobros.filter((c) => !c.cuenta_por_cobrar_id || ids.has(String(c.cuenta_por_cobrar_id)));
  // saldo "antes" de una fecha (exclusive) o "hasta" una fecha (inclusive)
  const saldo = (limite: string, inclusive: boolean) => {
    const ok = (f: unknown) => {
      const x = dia(f);
      if (!x) return false;
      return inclusive ? x <= limite : x < limite;
    };
    const cred = vigentes.filter((r) => ok(r.fecha_emision)).reduce((a, r) => a + (Number(r.total) || 0), 0);
    const cob = cobrosVig.filter((c) => ok(c.fecha_pago)).reduce((a, c) => a + (Number(c.monto) || 0), 0);
    return cred - cob;
  };
  const saldoAnterior = p.desde ? saldo(p.desde, false) : 0;
  const creditos = vigentes.filter((r) => enPeriodo(r.fecha_emision, p)).reduce((a, r) => a + (Number(r.total) || 0), 0);
  const cobradoPeriodo = cobrosVig.filter((c) => enPeriodo(c.fecha_pago, p)).reduce((a, c) => a + (Number(c.monto) || 0), 0);
  const saldoFinal = p.hasta ? saldo(p.hasta, true) : saldoAnterior + creditos - cobradoPeriodo;
  return {
    desde: p.desde,
    hasta: p.hasta,
    saldo_anterior: Math.round(saldoAnterior),
    creditos_periodo: Math.round(creditos),
    cobrado_periodo: Math.round(cobradoPeriodo),
    saldo_final: Math.round(saldoFinal),
  };
}
