import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import {
  CHART_KEY,
  CHART_NAMESPACE,
  parseStore,
  type ChartStore,
} from "./charts";

/**
 * Chart definitions live in a JSON metafield on the app installation
 * (namespace "chart_manager", key "charts"). The theme app extension reads the
 * same metafield through `app.metafields.chart_manager.charts`, so the
 * storefront never has to call the app server.
 */

export type Admin = AdminApiContext;

export async function gql<T>(
  admin: Admin,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  // Shopify answers a request over the rate limit with a THROTTLED GraphQL error
  // (the client throws it). Wait for the cost bucket to refill and try again.
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await admin.graphql(query, { variables, tries: 3 });
      const json = (await res.json()) as { data?: T; errors?: unknown };
      if (!json.data) {
        throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`);
      }
      return json.data;
    } catch (err) {
      if (err instanceof Response || attempt >= 5 || !isThrottled(err)) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

function isThrottled(err: unknown): boolean {
  try {
    const e = err as { message?: string; body?: unknown };
    return /THROTTLED|Throttled/.test(`${e.message ?? ""} ${JSON.stringify(e.body ?? "")}`);
  } catch {
    return false;
  }
}

/** Reads a JSON metafield (namespace chart_manager) from the app installation. */
export async function loadAppJson(
  admin: Admin,
  key: string,
): Promise<{ value: string | null; installationId: string }> {
  const data = await gql<{
    currentAppInstallation: {
      id: string;
      metafield: { value: string } | null;
    };
  }>(
    admin,
    `#graphql
    query AppJsonMetafield($namespace: String!, $key: String!) {
      currentAppInstallation {
        id
        metafield(namespace: $namespace, key: $key) { value }
      }
    }`,
    { namespace: CHART_NAMESPACE, key },
  );
  return {
    value: data.currentAppInstallation.metafield?.value ?? null,
    installationId: data.currentAppInstallation.id,
  };
}

/** Writes a JSON metafield (namespace chart_manager) on the app installation. */
export async function saveAppJson(
  admin: Admin,
  installationId: string,
  key: string,
  value: unknown,
): Promise<void> {
  const data = await gql<{
    metafieldsSet: { userErrors: { field: string[]; message: string }[] };
  }>(
    admin,
    `#graphql
    mutation SaveAppJsonMetafield($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        userErrors { field message }
      }
    }`,
    {
      metafields: [
        {
          ownerId: installationId,
          namespace: CHART_NAMESPACE,
          key,
          type: "json",
          value: JSON.stringify(value),
        },
      ],
    },
  );
  const errs = data.metafieldsSet.userErrors;
  if (errs.length) {
    throw new Error(errs.map((e) => e.message).join("; "));
  }
}

export async function loadStore(
  admin: Admin,
): Promise<{ store: ChartStore; installationId: string }> {
  const { value, installationId } = await loadAppJson(admin, CHART_KEY);
  return { store: parseStore(value), installationId };
}

export async function saveStore(
  admin: Admin,
  installationId: string,
  store: ChartStore,
): Promise<void> {
  await saveAppJson(admin, installationId, CHART_KEY, store);
}

export interface ProductMetafieldDefinition {
  name: string;
  namespace: string;
  key: string;
  type: string;
}

/** Product metafield definitions (all types). */
export async function loadProductMetafieldDefinitions(
  admin: Admin,
): Promise<ProductMetafieldDefinition[]> {
  const data = await gql<{
    metafieldDefinitions: {
      nodes: { name: string; namespace: string; key: string; type: { name: string } }[];
    };
  }>(
    admin,
    `#graphql
    query ProductMetafieldDefinitions {
      metafieldDefinitions(first: 250, ownerType: PRODUCT) {
        nodes { name namespace key type { name } }
      }
    }`,
  );
  // All product metafield definitions; the editor filters per field
  // (DATA_METAFIELD_TYPES for the data, anything readable for grouping).
  return data.metafieldDefinitions.nodes
    .map((d) => ({
      name: d.name,
      namespace: d.namespace,
      key: d.key,
      type: d.type.name,
    }))
    .sort((a, b) =>
      // list types first: that's the expected storage format
      a.type === b.type
        ? a.name.localeCompare(b.name)
        : a.type.startsWith("list.")
          ? -1
          : 1,
    );
}

export interface PreviewProduct {
  id: string;
  title: string;
  tags: string[];
  metafield: { type: string; value: string } | null;
}

export async function loadPreviewProduct(
  admin: Admin,
  id: string,
  namespace: string,
  key: string,
): Promise<PreviewProduct | null> {
  const data = await gql<{ product: PreviewProduct | null }>(
    admin,
    `#graphql
    query ChartPreviewProduct($id: ID!, $namespace: String!, $key: String!) {
      product(id: $id) {
        id
        title
        tags
        metafield(namespace: $namespace, key: $key) { type value }
      }
    }`,
    { id, namespace, key },
  );
  return data.product;
}
