/**
 * Icon model + matching logic.
 *
 * Icons are stored as JSON in the app-installation metafield
 * `chart_manager.icons` and read by the theme block via `app.metafields`.
 * Matching is mirrored in extensions/product-data-chart/snippets/pdc-chart.liquid:
 * a header matches an icon when, after trimming and lower-casing, it equals one
 * of the icon's header values. Keep both in sync.
 */

export const ICONS_KEY = "icons";

export const ICON_MAX_BYTES = 2 * 1024 * 1024;
export const ICON_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
];

export interface IconConfig {
  id: string;
  /** Internal name shown in the app. */
  name: string;
  /** Public Shopify CDN URL of the image. */
  url: string;
  /** Shopify Files GID (MediaImage or GenericFile). */
  file_id: string;
  /** Header values this icon is shown for (matched case-insensitively). */
  headers: string[];
  updated_at: string;
}

export interface IconStore {
  version: 1;
  icons: IconConfig[];
}

/** The comparison key for a header / header value. */
export function headerKey(value: string): string {
  return value.trim().toLowerCase();
}

/** Splits a newline/comma separated list into clean, de-duplicated header values. */
export function parseHeaderList(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[\n,]/)) {
    const value = raw.trim();
    if (value && !seen.has(headerKey(value))) {
      seen.add(headerKey(value));
      out.push(value);
    }
  }
  return out;
}

export function normalizeIcon(input: Partial<IconConfig>): IconConfig {
  return {
    id: String(input.id ?? ""),
    name: String(input.name ?? "").trim(),
    url: String(input.url ?? ""),
    file_id: String(input.file_id ?? ""),
    headers: Array.isArray(input.headers)
      ? parseHeaderList(input.headers.map(String).join("\n"))
      : [],
    updated_at: String(input.updated_at ?? ""),
  };
}

export function parseIconStore(json: string | null | undefined): IconStore {
  if (!json) return { version: 1, icons: [] };
  try {
    const parsed = JSON.parse(json);
    const icons = Array.isArray(parsed?.icons) ? parsed.icons : [];
    return { version: 1, icons: icons.map(normalizeIcon) };
  } catch {
    return { version: 1, icons: [] };
  }
}

/** First icon (in list order) that lists this header. */
export function findIcon(
  header: string,
  icons: Pick<IconConfig, "headers" | "url">[],
): Pick<IconConfig, "headers" | "url"> | undefined {
  const key = headerKey(header);
  if (!key) return undefined;
  return icons.find(
    (icon) => icon.url && icon.headers.some((h) => headerKey(h) === key),
  );
}

export interface IconValidationErrors {
  name?: string;
  headers?: string;
  image?: string;
}

export function validateIcon(
  icon: IconConfig,
  others: IconConfig[],
  hasImage: boolean,
): IconValidationErrors {
  const errors: IconValidationErrors = {};
  if (!icon.name) errors.name = "Name is required";
  if (!hasImage) errors.image = "Upload an image";
  if (icon.headers.length === 0) {
    errors.headers = "Add at least one header value";
  } else {
    const taken = new Map<string, string>();
    for (const other of others) {
      if (other.id === icon.id) continue;
      for (const h of other.headers) taken.set(headerKey(h), other.name);
    }
    const clashes = icon.headers
      .filter((h) => taken.has(headerKey(h)))
      .map((h) => `“${h}” (used by ${taken.get(headerKey(h))})`);
    if (clashes.length) {
      errors.headers = `Already assigned to another icon: ${clashes.join(", ")}`;
    }
  }
  return errors;
}

export function validateIconFile(file: File): string | undefined {
  if (!ICON_MIME_TYPES.includes(file.type)) {
    return "Use a PNG, JPG, WebP, GIF or SVG image";
  }
  if (file.size > ICON_MAX_BYTES) return "Image must be 2 MB or smaller";
  if (file.size === 0) return "The file is empty";
  return undefined;
}
