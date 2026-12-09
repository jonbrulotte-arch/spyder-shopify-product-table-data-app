import { gql, loadAppJson, saveAppJson, type Admin } from "./charts.server";
import { BRANDING_KEY, parseBranding, type Branding } from "./branding";
import { deleteShopifyFile, uploadFile } from "./files.server";

export async function loadBranding(admin: Admin): Promise<{ branding: Branding; installationId: string }> {
  const { value, installationId } = await loadAppJson(admin, BRANDING_KEY);
  return { branding: parseBranding(value), installationId };
}

export async function saveBranding(admin: Admin, installationId: string, branding: Branding) {
  await saveAppJson(admin, installationId, BRANDING_KEY, branding);
}

export async function loadShopName(admin: Admin): Promise<string> {
  const data = await gql<{ shop: { name: string } }>(
    admin,
    `#graphql
    query ShopName { shop { name } }`,
  );
  return data.shop.name;
}

/** Uploads a new logo, then removes the previous one. */
export async function uploadLogo(admin: Admin, file: File, alt: string): Promise<Branding> {
  const { branding, installationId } = await loadBranding(admin);
  const uploaded = await uploadFile(admin, file, file.name, alt);
  const next: Branding = {
    ...branding,
    logo_file_id: uploaded.fileId,
    logo_url: uploaded.url,
    logo_png_url: uploaded.pngUrl || uploaded.url,
    logo_alt: alt,
  };
  await saveBranding(admin, installationId, next);
  if (branding.logo_file_id && branding.logo_file_id !== uploaded.fileId) {
    await deleteShopifyFile(admin, branding.logo_file_id);
  }
  return next;
}
