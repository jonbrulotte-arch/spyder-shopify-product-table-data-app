import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { loadStore } from "../lib/charts.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const { store } = await loadStore(admin);
  return { charts: store.charts };
};

export default function ChartsIndex() {
  const { charts } = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  return (
    <s-page heading="Product data charts">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/charts/new")}
      >
        Create product chart
      </s-button>
      <s-button
        slot="secondary-actions"
        onClick={() => navigate("/app/charts/new?type=grouped")}
      >
        Create grouped chart
      </s-button>

      {charts.length === 0 ? (
        <s-section>
          <s-stack direction="block" gap="base" alignItems="center">
            <s-heading>Create your first chart</s-heading>
            <s-paragraph>
              A chart reads a multi-value product metafield (for example{" "}
              <s-text type="strong">CERAMIC TILE: 175</s-text>), splits each
              entry into a header and a value, and shows the table on product
              pages whose tags match the chart&apos;s rule.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button
                variant="primary"
                onClick={() => navigate("/app/charts/new")}
              >
                Create product chart
              </s-button>
              <s-button onClick={() => navigate("/app/charts/new?type=grouped")}>
                Create grouped chart
              </s-button>
            </s-stack>
          </s-stack>
        </s-section>
      ) : (
        <s-section padding="none">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Name</s-table-header>
              <s-table-header>Type</s-table-header>
              <s-table-header>Handle</s-table-header>
              <s-table-header>Metafield</s-table-header>
              <s-table-header>Shown when tag…</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {charts.map((chart) => (
                <s-table-row key={chart.id}>
                  <s-table-cell>
                    <s-link href={`/app/charts/${chart.id}`}>
                      {chart.name}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>
                    {chart.type === "grouped" ? "Grouped (page)" : "Product page"}
                  </s-table-cell>
                  <s-table-cell>
                    <s-text type="address">{chart.handle}</s-text>
                  </s-table-cell>
                  <s-table-cell>
                    <s-text type="address">
                      {chart.namespace}.{chart.key}
                    </s-text>
                  </s-table-cell>
                  <s-table-cell>
                    {chart.tags.length === 0
                      ? chart.type === "grouped" ? "All products with data" : "Any product with data"
                      : `${chart.tag_match === "equals" ? "is" : "contains"} ${chart.tags
                          .map((t) => `“${t}”`)
                          .join(" or ")}`}
                  </s-table-cell>
                  <s-table-cell>
                    {chart.enabled ? (
                      <s-badge tone="success">Active</s-badge>
                    ) : (
                      <s-badge>Disabled</s-badge>
                    )}
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      )}

      <s-section slot="aside" heading="How it works">
        <s-ordered-list>
          <s-list-item>
            <s-text type="strong">Product charts</s-text> show one product&apos;s
            data on its own product page.
          </s-list-item>
          <s-list-item>
            <s-text type="strong">Grouped charts</s-text> list many products
            (one row per SKU), split into tables by two metafields, on a
            separate page.
          </s-list-item>
          <s-list-item>Create a chart and point it at a product metafield.</s-list-item>
          <s-list-item>Set the product tag that should turn the chart on.</s-list-item>
          <s-list-item>
            Add the <s-text type="strong">Product Data Chart</s-text> block to
            your product template. See{" "}
            <s-link href="/app/setup">Theme setup</s-link>.
          </s-list-item>
        </s-ordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
