import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { loadPreviewProduct } from "../lib/charts.server";

/** Resource route used by the chart editor's live preview. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const namespace = url.searchParams.get("namespace");
  const key = url.searchParams.get("key");
  if (!id || !namespace || !key) {
    return { product: null };
  }
  const product = await loadPreviewProduct(admin, id, namespace, key);
  return { product };
};
