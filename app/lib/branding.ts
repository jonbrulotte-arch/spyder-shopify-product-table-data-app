/**
 * Store-wide PDF branding (the cover logo), saved in the app-installation
 * metafield `chart_manager.branding`. Shared by every chart's PDF.
 */
export const BRANDING_KEY = "branding";

export interface Branding {
  version: 1;
  /** Shopify Files ID of the uploaded logo. */
  logo_file_id: string;
  /** Original CDN URL (for display). */
  logo_url: string;
  /** PNG rendition, embedded in PDFs (PDFs can't use WebP/SVG). */
  logo_png_url: string;
  /** Alt text read by screen readers, e.g. "Spyder logo". */
  logo_alt: string;
}

export const EMPTY_BRANDING: Branding = {
  version: 1,
  logo_file_id: "",
  logo_url: "",
  logo_png_url: "",
  logo_alt: "",
};

export function parseBranding(json: string | null | undefined): Branding {
  if (!json) return { ...EMPTY_BRANDING };
  try {
    const v = JSON.parse(json) as Partial<Branding>;
    return {
      version: 1,
      logo_file_id: String(v.logo_file_id ?? ""),
      logo_url: String(v.logo_url ?? ""),
      logo_png_url: String(v.logo_png_url ?? ""),
      logo_alt: String(v.logo_alt ?? "").trim(),
    };
  } catch {
    return { ...EMPTY_BRANDING };
  }
}

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MAX_LOGO_BYTES = 5 * 1024 * 1024;
