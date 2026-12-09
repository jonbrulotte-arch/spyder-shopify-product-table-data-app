import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { loadIconStore } from "../lib/icons.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const { store } = await loadIconStore(admin);
  return { icons: store.icons };
};

export default function IconsIndex() {
  const { icons } = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  return (
    <s-page heading="Icons">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/icons/new")}
      >
        Add icon
      </s-button>

      {icons.length === 0 ? (
        <s-section>
          <s-stack direction="block" gap="base" alignItems="center">
            <s-heading>Add your first icon</s-heading>
            <s-paragraph>
              Upload an icon and list the table headers it belongs to (for
              example <s-text type="strong">CERAMIC TILE</s-text> and{" "}
              <s-text type="strong">PORCELAIN TILE</s-text>). Wherever a chart
              shows one of those headers, the icon appears above it.
            </s-paragraph>
            <s-button variant="primary" onClick={() => navigate("/app/icons/new")}>
              Add icon
            </s-button>
          </s-stack>
        </s-section>
      ) : (
        <s-section padding="none">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="inline">Icon</s-table-header>
              <s-table-header listSlot="primary">Name</s-table-header>
              <s-table-header listSlot="secondary">Used for headers</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {icons.map((icon) => (
                <s-table-row key={icon.id}>
                  <s-table-cell>
                    <s-thumbnail src={icon.url} alt={icon.name} size="small" />
                  </s-table-cell>
                  <s-table-cell>
                    <s-link href={`/app/icons/${icon.id}`}>{icon.name}</s-link>
                  </s-table-cell>
                  <s-table-cell>{icon.headers.join(", ")}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      )}

      <s-section slot="aside" heading="How icons are matched">
        <s-paragraph>
          A chart header gets an icon when it matches one of the icon&apos;s
          header values exactly, ignoring upper/lower case and extra spaces at
          the ends. Each header value can belong to only one icon.
        </s-paragraph>
        <s-paragraph>
          Icons show on every chart. Turn them off or resize them in the theme
          editor&apos;s block settings.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
