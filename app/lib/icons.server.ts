import { loadAppJson, saveAppJson, type Admin } from "./charts.server";
import { deleteShopifyFile, uploadFile } from "./files.server";
import { ICONS_KEY, parseIconStore, type IconStore } from "./icons";

export async function loadIconStore(
  admin: Admin,
): Promise<{ store: IconStore; installationId: string }> {
  const { value, installationId } = await loadAppJson(admin, ICONS_KEY);
  return { store: parseIconStore(value), installationId };
}

export async function saveIconStore(
  admin: Admin,
  installationId: string,
  store: IconStore,
): Promise<void> {
  await saveAppJson(admin, installationId, ICONS_KEY, store);
}

/** Uploads an icon image to Shopify Files. */
export async function uploadIconFile(
  admin: Admin,
  file: File,
): Promise<{ fileId: string; url: string }> {
  const { fileId, url } = await uploadFile(admin, file, file.name);
  return { fileId, url };
}

export { deleteShopifyFile };
