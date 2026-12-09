/**
 * Resource route: PDF cover logo (store-wide). POST multipart:
 *   intent=upload, file, alt   → upload a new logo
 *   intent=alt, alt            → change the alt text only
 *   intent=remove              → remove the logo
 */
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { authenticate } from "../shopify.server";
import { EMPTY_BRANDING, LOGO_TYPES, MAX_LOGO_BYTES, type Branding } from "../lib/branding";
import { loadBranding, saveBranding, uploadLogo } from "../lib/branding.server";
import { deleteShopifyFile } from "../lib/files.server";

export type BrandingResult = { ok: true; branding: Branding } | { ok: false; message: string };

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "");
  const alt = String(form.get("alt") || "").trim();

  try {
    if (intent === "upload") {
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) {
        return data<BrandingResult>({ ok: false, message: "Choose an image to upload." }, { status: 422 });
      }
      if (!LOGO_TYPES.includes(file.type)) {
        return data<BrandingResult>({ ok: false, message: "Use a PNG, JPG, WebP or GIF image." }, { status: 422 });
      }
      if (file.size > MAX_LOGO_BYTES) {
        return data<BrandingResult>({ ok: false, message: "The image must be 5 MB or smaller." }, { status: 422 });
      }
      if (!alt) {
        return data<BrandingResult>({ ok: false, message: "Enter alt text for the logo." }, { status: 422 });
      }
      return data<BrandingResult>({ ok: true, branding: await uploadLogo(admin, file, alt) });
    }

    const { branding, installationId } = await loadBranding(admin);
    if (intent === "alt") {
      if (!alt) {
        return data<BrandingResult>({ ok: false, message: "Enter alt text for the logo." }, { status: 422 });
      }
      const next = { ...branding, logo_alt: alt };
      await saveBranding(admin, installationId, next);
      return data<BrandingResult>({ ok: true, branding: next });
    }
    if (intent === "remove") {
      if (branding.logo_file_id) await deleteShopifyFile(admin, branding.logo_file_id);
      await saveBranding(admin, installationId, { ...EMPTY_BRANDING });
      return data<BrandingResult>({ ok: true, branding: { ...EMPTY_BRANDING } });
    }
  } catch (err) {
    return data<BrandingResult>({ ok: false, message: (err as Error).message }, { status: 500 });
  }
  return data<BrandingResult>({ ok: false, message: "Unknown action" }, { status: 400 });
};
