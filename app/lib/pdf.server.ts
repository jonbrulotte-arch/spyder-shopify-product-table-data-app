/**
 * Renders a grouped chart's PDF and publishes it to Shopify Files, replacing
 * the previous version in place so its link keeps working.
 */
import interBold from "./pdf/fonts/Inter-Bold.ttf?inline";
import interRegular from "./pdf/fonts/Inter-Regular.ttf?inline";
import { pdfTitle, type ChartConfig } from "./charts";
import type { Admin } from "./charts.server";
import type { Branding } from "./branding";
import { replaceFile } from "./files.server";
import type { GroupedData, GroupedPdf } from "./grouped";
import { renderGroupedPdf, type PdfLogo } from "./pdf/grouped-pdf";

const fromDataUrl = (url: string) => {
  const b64 = url.slice(url.indexOf(",") + 1);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

let fonts: { regular: Uint8Array; bold: Uint8Array } | null = null;
const loadFonts = () => (fonts ??= { regular: fromDataUrl(interRegular), bold: fromDataUrl(interBold) });

/** Logo bytes for the cover, or null (the PDF is still built without one). */
async function fetchLogo(branding: Branding): Promise<PdfLogo | null> {
  const url = branding.logo_png_url || branding.logo_url;
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Sniff the real format: PNG starts 89 50 4E 47, JPEG FF D8.
    const type = bytes[0] === 0x89 && bytes[1] === 0x50 ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : null;
    if (!type) return null;
    return { bytes, type, alt: branding.logo_alt || "Logo" };
  } catch (err) {
    console.warn("Could not load PDF logo", err);
    return null;
  }
}

export async function renderChartPdf(
  chart: ChartConfig,
  data: GroupedData,
  branding: Branding,
): Promise<Uint8Array> {
  return renderGroupedPdf({
    chart,
    data,
    title: pdfTitle(chart),
    subtitle: chart.pdf_subtitle,
    accent: chart.pdf_accent,
    logo: await fetchLogo(branding),
    fonts: loadFonts(),
  });
}

export async function publishChartPdf(
  admin: Admin,
  chart: ChartConfig,
  data: GroupedData,
  branding: Branding,
  previous: GroupedPdf | undefined,
): Promise<GroupedPdf> {
  const bytes = await renderChartPdf(chart, data, branding);
  const filename = `${chart.handle || "chart"}.pdf`;
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
  const file = await replaceFile(admin, previous?.file_id, previous?.url, blob, filename, pdfTitle(chart));
  return {
    url: file.url,
    file_id: file.fileId,
    size: bytes.length,
    built_at: new Date().toISOString(),
  };
}
