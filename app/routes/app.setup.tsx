import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { apiKey, authenticate } from "../shopify.server";

/** File name (without .liquid) of the app block in extensions/product-data-chart/blocks. */
const BLOCK_HANDLE = "product-data-chart";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const params = new URLSearchParams({
    template: "product",
    addAppBlockId: `${apiKey}/${BLOCK_HANDLE}`,
    target: "mainSection",
  });
  return {
    addBlockUrl: `https://${session.shop}/admin/themes/current/editor?${params}`,
  };
};

export default function Setup() {
  const { addBlockUrl } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Theme setup">
      <s-section heading="1. Add the block to your product template">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            The chart is rendered by the{" "}
            <s-text type="strong">Product Data Chart</s-text> app block. Click
            below to open the theme editor with the block added to the main
            product section, then position it and click Save.
          </s-paragraph>
          <s-button variant="primary" href={addBlockUrl} target="_blank">
            Add block in theme editor
          </s-button>
          <s-paragraph>
            Prefer to do it by hand? Theme editor → Products → Default product
            → Add block (or Add section → Apps) → Product Data Chart.
          </s-paragraph>
        </s-stack>
      </s-section>

      <s-section heading="2. Choose which chart(s) it shows">
        <s-unordered-list>
          <s-list-item>
            <s-text type="strong">Chart handle blank</s-text> — the block shows
            every enabled chart whose tag rule matches the product. One block
            covers hole saws, blades, bits, etc.
          </s-list-item>
          <s-list-item>
            <s-text type="strong">Chart handle set</s-text> — the block only
            shows that chart (still subject to its tag rule).
          </s-list-item>
        </s-unordered-list>
      </s-section>

      <s-section heading="3. How the storefront decides to show it">
        <s-ordered-list>
          <s-list-item>The chart must be enabled.</s-list-item>
          <s-list-item>
            One of the product&apos;s tags must match the chart&apos;s tag rule
            (case-insensitive). No tags in the rule = any product.
          </s-list-item>
          <s-list-item>
            The product must have a value in the chart&apos;s metafield.
          </s-list-item>
        </s-ordered-list>
        <s-paragraph>
          If any check fails, nothing is rendered — no empty heading or gap.
          In the theme editor you&apos;ll see a short note explaining why
          instead.
        </s-paragraph>
      </s-section>

      <s-section heading="Grouped charts: add the block to a page">
        <s-paragraph>
          Grouped charts list many products (one row per SKU, one table per
          group), so they go on a regular page, not a product page.
        </s-paragraph>
        <s-ordered-list>
          <s-list-item>
            In the theme editor, open the template picker, choose{" "}
            <s-text type="strong">Pages</s-text> and create a new template
            (e.g. &quot;rpm-chart&quot;).
          </s-list-item>
          <s-list-item>
            Click <s-text type="strong">Add block</s-text> (or Add section ▸
            Apps) and pick <s-text type="strong">Grouped Data Chart</s-text>.
            Enter the chart&apos;s handle and save.
          </s-list-item>
          <s-list-item>
            In Online Store ▸ Pages, create a page and set its theme template
            to the one you just made.
          </s-list-item>
        </s-ordered-list>
        <s-paragraph>
          The block also shows a &quot;Download all tables (PDF)&quot; link
          when the chart&apos;s PDF option is on (set the cover logo and title
          on the chart page). The tables and PDF are built by the app and
          refresh automatically within about 15 minutes of a product change. Use{" "}
          <s-text type="strong">Rebuild now</s-text> on the chart to update
          immediately. The block&apos;s &quot;Only show these groups&quot;
          setting lets one page show, say, just Bi-Metal.
        </s-paragraph>
      </s-section>

      <s-section slot="aside" heading="Data format">
        <s-paragraph>
          Each value in the multi-value text metafield is one column:
        </s-paragraph>
        <s-box padding="base" background="subdued" borderRadius="base">
          <pre style={{ margin: 0, fontSize: 12 }}>
            {`CERAMIC TILE: 175
TERRACOTTA / CLAY TILE: 100
MARBLE / GRANITE: 80`}
          </pre>
        </s-box>
        <s-paragraph>
          Text before the first delimiter becomes the header; text after it
          becomes the value.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
