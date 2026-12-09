import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { markRebuildPending } from "../lib/rebuild.server";

/** products/create, products/update, products/delete → schedule a grouped-chart rebuild. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  await markRebuildPending(shop);
  return new Response();
};
