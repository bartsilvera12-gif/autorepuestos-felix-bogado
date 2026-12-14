/**
 * KuDE en formato ticket térmico 58 mm (pdf-lib). Misma factura/XML, solo cambia la distribución.
 * Blanco y negro, una sola columna, página continua (alto calculado según el contenido).
 */
import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import type { BuildKudePdfInput } from "./kude-pdf";

const PAGE_W = 164.4; // 58 mm
const MARGIN = 6;
const INNER_W = PAGE_W - MARGIN * 2;
const BLACK = rgb(0, 0, 0);

function formatMonto(nStr: string, moneda: string): string {
  const n = Number.parseFloat(String(nStr).replace(",", "."));
  if (!Number.isFinite(n)) return String(nStr);
  if (moneda === "PYG" || moneda === "GS") return Math.round(n).toLocaleString("es-PY");
  return n.toLocaleString("es-PY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Parte el texto por ancho real (pt), cortando palabras largas si hace falta. */
function wrapByWidth(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return [""];
  const out: string[] = [];
  let line = "";
  const push = () => {
    if (line) out.push(line);
    line = "";
  };
  for (const word of t.split(" ")) {
    let w = word;
    while (font.widthOfTextAtSize(w, size) > maxW) {
      let cut = w.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxW) cut--;
      push();
      out.push(w.slice(0, cut));
      w = w.slice(cut);
    }
    const cand = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(cand, size) <= maxW) {
      line = cand;
    } else {
      push();
      line = w;
    }
  }
  push();
  return out;
}

function readDefaultLogo(): Uint8Array | null {
  const p = path.join(process.cwd(), "public", "logo-neura.png");
  try {
    if (fs.existsSync(p)) return new Uint8Array(fs.readFileSync(p));
  } catch {
    /* ignore */
  }
  return null;
}

export async function buildKudePdf58mmBuffer(input: BuildKudePdfInput): Promise<Buffer> {
  const { parsed, numeroFactura, dProtAut, qrUrl, branding } = input;

  const qrPng = await QRCode.toBuffer(qrUrl, {
    type: "png",
    width: 400,
    margin: 1,
    errorCorrectionLevel: "M",
  });

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`KuDE 58mm — Factura ${numeroFactura}`);
  pdfDoc.setAuthor("Neura ERP");
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const qrImg = await pdfDoc.embedPng(new Uint8Array(qrPng));

  /**
   * Logo: solo si la empresa configuró uno propio. Sin logo custom, el ticket
   * va sin imagen — eliminamos el fallback a logo Neura para no mostrar marca
   * de terceros en el documento tributario.
   */
  let logoImg: PDFImage | null = null;
  const logoCandidates: Uint8Array[] = [];
  if (branding?.logoBytes && branding.logoBytes.length > 0) logoCandidates.push(branding.logoBytes);
  for (const b of logoCandidates) {
    try {
      const isJpg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
      logoImg = isJpg ? await pdfDoc.embedJpg(b) : await pdfDoc.embedPng(b);
      break;
    } catch {
      logoImg = null;
    }
  }

  const moneda = parsed.monedaCodigo;
  const nroDoc = `${parsed.timbrado.dEst}-${parsed.timbrado.dPunExp}-${parsed.timbrado.dNumDoc}`;
  const ruc = `${parsed.emisor.dRucEm}-${parsed.emisor.dDVEmi}`;

  /** Recorre el layout; con `page` null solo mide el alto. */
  const layout = (page: PDFPage | null, pageH: number): number => {
    let top = MARGIN;
    const text = (s: string, size: number, f: PDFFont, align: "left" | "center" = "left") => {
      const w = f.widthOfTextAtSize(s, size);
      if (page) {
        const x = align === "center" ? MARGIN + (INNER_W - w) / 2 : MARGIN;
        page.drawText(s, { x, y: pageH - (top + size), size, font: f, color: BLACK });
      }
      top += size + 2;
    };
    const para = (s: string, size: number, f: PDFFont, align: "left" | "center" = "left") => {
      for (const ln of wrapByWidth(s, f, size, INNER_W)) text(ln, size, f, align);
    };
    const pair = (l: string, r: string, size: number, f: PDFFont) => {
      if (page) {
        const w = f.widthOfTextAtSize(r, size);
        page.drawText(l, { x: MARGIN, y: pageH - (top + size), size, font: f, color: BLACK });
        page.drawText(r, { x: MARGIN + INNER_W - w, y: pageH - (top + size), size, font: f, color: BLACK });
      }
      top += size + 2;
    };
    const rule = () => {
      top += 1;
      if (page) {
        page.drawLine({
          start: { x: MARGIN, y: pageH - top },
          end: { x: MARGIN + INNER_W, y: pageH - top },
          thickness: 0.5,
          color: BLACK,
        });
      }
      top += 3;
    };

    if (logoImg) {
      const lw = Math.min(70, INNER_W);
      const lh = logoImg.height * (lw / logoImg.width);
      if (page) {
        page.drawImage(logoImg, { x: MARGIN + (INNER_W - lw) / 2, y: pageH - (top + lh), width: lw, height: lh });
      }
      top += lh + 4;
    }

    /**
     * Nombre comercial del KuDE: si la empresa configuró `kude_nombre_comercial`
     * se usa ese; sino se cae al `dNomEmi` del XML (razón social fiscal real).
     */
    para(
      (branding?.nombreComercial && branding.nombreComercial.trim().length > 0
        ? branding.nombreComercial.trim()
        : parsed.emisor.dNomEmi),
      8,
      bold,
      "center"
    );
    para(`RUC: ${ruc}`, 7, font, "center");
    if (parsed.emisor.dDirEmi) para(parsed.emisor.dDirEmi, 6.5, font, "center");
    if (parsed.emisor.dTelEmi) para(`Tel.: ${parsed.emisor.dTelEmi}`, 6.5, font, "center");
    rule();
    para("FACTURA ELECTRÓNICA", 8, bold, "center");
    para(`Timbrado Nº: ${parsed.timbrado.dNumTim}`, 7, font, "center");
    para(`Vigencia: ${parsed.timbrado.dFeIniT}`, 7, font, "center");
    para(`Nº: ${nroDoc}`, 8, bold, "center");
    rule();
    para(`Fecha: ${parsed.dFeEmiDE}`, 7, font);
    para(`Condición: ${parsed.operacion.condicionVenta}`, 7, font);
    para(`Moneda: ${parsed.monedaDescripcion || moneda} (${moneda})`, 7, font);
    para(`${parsed.receptor.docLabel}: ${parsed.receptor.docValue}`, 7, font);
    para(`Cliente: ${parsed.receptor.nombre || "—"}`, 7, font);
    if (parsed.receptor.direccion) para(`Dir.: ${parsed.receptor.direccion}`, 6.5, font);
    if (parsed.receptor.telefono) para(`Tel.: ${parsed.receptor.telefono}`, 6.5, font);
    rule();
    para("DETALLE", 7.5, bold, "center");
    for (const it of parsed.items) {
      para(`${it.codigo} ${it.descripcion}`.trim(), 7, font);
      const iva =
        parseFloat(it.montoGrav10) > 0 ? "10%" : parseFloat(it.montoGrav5) > 0 ? "5%" : "Ex";
      pair(
        `${it.cantidad || "—"} x ${formatMonto(it.precioUnit, moneda)} (${iva})`,
        formatMonto(it.totalLinea, moneda),
        7,
        font
      );
      top += 1;
    }
    rule();
    pair("Subtotal Exentas", formatMonto(parsed.totales.dSubExe, moneda), 7, font);
    pair("Subtotal 5%", formatMonto(parsed.totales.dSub5, moneda), 7, font);
    pair("Subtotal 10%", formatMonto(parsed.totales.dSub10, moneda), 7, font);
    pair("TOTAL", formatMonto(parsed.totales.dTotOpe, moneda), 8.5, bold);
    pair("TOTAL EN GUARANÍES", formatMonto(parsed.totales.dTotGralOpe, moneda), 7, bold);
    rule();
    para("LIQUIDACIÓN DEL IVA", 7, bold);
    pair("IVA 5%", formatMonto(parsed.totales.dIVA5, moneda), 7, font);
    pair("IVA 10%", formatMonto(parsed.totales.dIVA10, moneda), 7, font);
    pair("TOTAL IVA", formatMonto(parsed.totales.dTotIVA, moneda), 7, bold);
    rule();

    const qs = 110;
    if (page) {
      page.drawImage(qrImg, { x: MARGIN + (INNER_W - qs) / 2, y: pageH - (top + qs), width: qs, height: qs });
    }
    top += qs + 4;
    para("Consulte la validez en e-kuatia (SET) con el QR o el CDC:", 6.5, font, "center");
    const cdcGrouped = parsed.cdc.replace(/(\d{4})(?=\d)/g, "$1 ");
    para(`CDC: ${cdcGrouped}`, 7, bold, "center");
    if (dProtAut) para(`dProtAut: ${dProtAut}`, 6.5, font, "center");
    top += 2;
    para("ESTE DOCUMENTO ES UNA REPRESENTACIÓN GRÁFICA DE UN DOCUMENTO ELECTRÓNICO (XML)", 6, bold, "center");
    para(`Ref. ERP: ${numeroFactura}`, 6, font, "center");

    return top + MARGIN;
  };

  const height = Math.max(200, Math.ceil(layout(null, 0)));
  const page = pdfDoc.addPage([PAGE_W, height]);
  layout(page, height);

  return Buffer.from(await pdfDoc.save());
}
