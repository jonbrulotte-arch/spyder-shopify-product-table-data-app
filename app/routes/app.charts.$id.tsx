import { useEffect, useMemo, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  data,
  redirect,
  useFetcher,
  useLoaderData,
  useNavigate,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  loadProductMetafieldDefinitions,
  loadStore,
  saveStore,
} from "../lib/charts.server";
import {
  DATA_METAFIELD_TYPES,
  formatHeader,
  matchesTags,
  metafieldEntries,
  newChart,
  newGroupedChart,
  normalizeChart,
  parseEntries,
  parseTagList,
  slugify,
  validateChart,
  type ChartConfig,
  type ValidationErrors,
} from "../lib/charts";
import type { loader as previewLoader } from "./app.preview";
import { loadIconStore } from "../lib/icons.server";
import { findIcon, type IconConfig } from "../lib/icons";
import {
  checkProducts,
  deleteGroupedData,
  loadGroupedData,
  loadGroupedReport,
  type ProductCheck,
  needsPdf,
  rebuildGroupedChart,
} from "../lib/grouped.server";
import { trimForPreview, type BuildReport, type GroupedPreview } from "../lib/grouped";
import { GroupedChartSettings, GroupedPreviewPanel } from "../components/GroupedChart";
import { NoData, ScrollRegion } from "../components/a11y";
import { BuildReportSection } from "../components/BuildReport";
import { PdfSettings } from "../components/PdfSettings";
import { runPdfJob } from "../lib/rebuild.server";
import { loadBranding, loadShopName } from "../lib/branding.server";
import { EMPTY_BRANDING } from "../lib/branding";

const SAMPLE_ENTRIES = [
  "CERAMIC TILE: 175",
  "TERRACOTTA / CLAY TILE: 100",
  "QUARTZ / ENGR STONE: 100",
  "PORCELAIN TILE: 100",
  "MARBLE / GRANITE: 80",
  "GLASS (NON-TEMPERED): 80",
  "CONCRETE (W/O REBAR): 80",
];

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const [{ store }, definitions, { store: iconStore }] = await Promise.all([
    loadStore(admin),
    loadProductMetafieldDefinitions(admin),
    loadIconStore(admin),
  ]);

  let chart: ChartConfig;
  if (params.id === "new") {
    const type = new URL(request.url).searchParams.get("type");
    chart = type === "grouped" ? newGroupedChart() : newChart();
  } else {
    const found = store.charts.find((c) => c.id === params.id);
    if (!found) throw new Response("Chart not found", { status: 404 });
    chart = found;
  }
  const isGrouped = chart.type === "grouped" && Boolean(chart.id);
  const [savedData, report] = isGrouped
    ? await Promise.all([loadGroupedData(admin, chart.id), loadGroupedReport(admin, chart.id)])
    : [null, null];
  const [{ branding }, shopName] =
    chart.type === "grouped"
      ? await Promise.all([loadBranding(admin), loadShopName(admin)])
      : [{ branding: EMPTY_BRANDING }, ""];
  return {
    chart,
    definitions,
    icons: iconStore.icons,
    built: trimForPreview(savedData),
    report,
    branding,
    shopName,
  };
};

type ActionResult =
  | {
      ok: true;
      built?: GroupedPreview | null;
      report?: BuildReport | null;
      checks?: ProductCheck[];
      warning?: string;
    }
  | { ok: false; errors: ValidationErrors; message?: string };

type Ctx = ActionFunctionArgs["context"];

/**
 * Builds + saves a grouped chart's tables; failures become a warning, not an
 * error. The PDF is queued to build after the response is sent, so its CPU
 * time never holds up (or, on a CPU limit, breaks) the merchant's request.
 */
async function rebuild(
  admin: Parameters<typeof rebuildGroupedChart>[0],
  chart: ChartConfig,
  installationId: string,
  shop: string,
  context: Ctx,
): Promise<{ built?: GroupedPreview | null; report?: BuildReport; warning?: string }> {
  try {
    const { data: built, report } = await rebuildGroupedChart(admin, chart, installationId);
    if (needsPdf(chart, built)) {
      context.cloudflare.ctx.waitUntil(runPdfJob(admin, shop, chart, installationId));
    }
    return { built: trimForPreview(built), report };
  } catch (err) {
    return { warning: `Saved, but building the tables failed: ${(err as Error).message}` };
  }
}

export const action = async ({ request, params, context }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const { store, installationId } = await loadStore(admin);
  const body = (await request.json()) as {
    intent: "save" | "delete" | "rebuild" | "check";
    chart?: Partial<ChartConfig>;
    term?: string;
  };

  if (body.intent === "check") {
    const existing = store.charts.find((c) => c.id === params.id);
    if (!existing) throw new Response("Chart not found", { status: 404 });
    try {
      const checks = await checkProducts(admin, existing, body.term ?? "");
      return data<ActionResult>({ ok: true, checks });
    } catch (err) {
      return data<ActionResult>(
        { ok: false, errors: {}, message: (err as Error).message },
        { status: 500 },
      );
    }
  }

  if (body.intent === "delete") {
    const removed = store.charts.find((c) => c.id === params.id);
    store.charts = store.charts.filter((c) => c.id !== params.id);
    await saveStore(admin, installationId, store);
    if (removed?.type === "grouped") await deleteGroupedData(admin, installationId, removed.id);
    return redirect("/app");
  }

  if (body.intent === "rebuild") {
    const existing = store.charts.find((c) => c.id === params.id);
    if (!existing) throw new Response("Chart not found", { status: 404 });
    const result = await rebuild(admin, existing, installationId, session.shop, context);
    if (!result.warning) return data<ActionResult>({ ok: true, ...result });
    return data<ActionResult>(
      { ok: false, errors: {}, message: result.warning.replace(/^Saved, but b/, "B") },
      { status: 500 },
    );
  }

  const isNew = params.id === "new";
  const chart = normalizeChart({
    ...body.chart,
    id: isNew ? crypto.randomUUID() : params.id,
    handle: body.chart?.handle || body.chart?.name || "",
    updated_at: new Date().toISOString(),
  });

  const errors = validateChart(chart, store.charts);
  if (Object.keys(errors).length) {
    return data<ActionResult>({ ok: false, errors }, { status: 422 });
  }

  if (isNew) {
    store.charts.push(chart);
  } else {
    const idx = store.charts.findIndex((c) => c.id === chart.id);
    if (idx === -1) throw new Response("Chart not found", { status: 404 });
    store.charts[idx] = chart;
  }

  try {
    await saveStore(admin, installationId, store);
  } catch (err) {
    return data<ActionResult>(
      { ok: false, errors: {}, message: (err as Error).message },
      { status: 500 },
    );
  }

  const result =
    chart.type === "grouped" ? await rebuild(admin, chart, installationId, session.shop, context) : {};

  if (isNew) {
    const qs = new URLSearchParams({ created: "1" });
    if ("warning" in result && result.warning) qs.set("warning", result.warning);
    return redirect(`/app/charts/${chart.id}?${qs}`);
  }
  return data<ActionResult>({ ok: true, ...result });
};

/* ------------------------------------------------------------------ */

type InputEvent = { currentTarget: unknown };
const val = (e: InputEvent) => (e.currentTarget as HTMLInputElement).value;

export default function ChartEditorRoute() {
  const loaderData = useLoaderData<typeof loader>();
  // Re-mount (fresh form state) when switching between charts.
  const { chart } = loaderData;
  return <ChartEditor key={chart.id || "new"} {...loaderData} />;
}

function ChartEditor({
  chart: initial,
  definitions,
  icons,
  built: initialBuilt,
  report: initialReport,
  branding,
  shopName,
}: ReturnType<typeof useLoaderData<typeof loader>>) {
  const isNew = !initial.id;
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const saver = useFetcher<ActionResult>();
  const preview = useFetcher<typeof previewLoader>();

  const [chart, setChart] = useState<ChartConfig>(initial);
  const [tagText, setTagText] = useState(initial.tags.join(", "));
  const [handleTouched, setHandleTouched] = useState(!isNew);
  const [sampleProductId, setSampleProductId] = useState<string | null>(null);
  const grouped = chart.type === "grouped";
  const rebuilder = useFetcher<ActionResult>();
  const latestBuilt =
    (rebuilder.data?.ok ? rebuilder.data.built : undefined) ??
    (saver.data?.ok ? saver.data.built : undefined) ??
    initialBuilt;
  const latestReport =
    (rebuilder.data?.ok ? rebuilder.data.report : undefined) ??
    (saver.data?.ok ? saver.data.report : undefined) ??
    initialReport;
  const dataDefinitions = definitions.filter((d) => DATA_METAFIELD_TYPES.includes(d.type));

  const createdWarning =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("warning")
      : null;

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("created")) {
      shopify.toast.show("Chart created");
    }
  }, [shopify]);

  useEffect(() => {
    if (saver.state === "idle" && saver.data) {
      if (saver.data.ok) shopify.toast.show(saver.data.warning ? "Chart saved, with a warning" : "Chart saved");
      else shopify.toast.show(saver.data.message || "Fix the errors and try again", { isError: true });
    }
  }, [saver.state, saver.data, shopify]);

  useEffect(() => {
    if (rebuilder.state === "idle" && rebuilder.data) {
      if (rebuilder.data.ok) shopify.toast.show(
          rebuilder.data.built?.pdf_pending ? "Tables rebuilt; PDF building in the background" : "Tables rebuilt",
        );
      else shopify.toast.show(rebuilder.data.message || "Rebuild failed", { isError: true });
    }
  }, [rebuilder.state, rebuilder.data, shopify]);

  const rebuildNow = () =>
    rebuilder.submit({ intent: "rebuild" }, { method: "POST", encType: "application/json" });

  // Re-fetch the sample product when the chosen metafield changes.
  useEffect(() => {
    if (!sampleProductId || !chart.namespace || !chart.key) return;
    const qs = new URLSearchParams({
      id: sampleProductId,
      namespace: chart.namespace,
      key: chart.key,
    });
    preview.load(`/app/preview?${qs}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleProductId, chart.namespace, chart.key]);

  const set = <K extends keyof ChartConfig>(key: K, value: ChartConfig[K]) =>
    setChart((c) => ({ ...c, [key]: value }));

  const errors: ValidationErrors =
    saver.data && !saver.data.ok ? saver.data.errors : {};
  const saving = saver.state !== "idle";

  const save = () => {
    const payload: ChartConfig = { ...chart, tags: parseTagList(tagText) };
    saver.submit(
      { intent: "save", chart: payload } as unknown as Record<string, string>,
      { method: "POST", encType: "application/json" },
    );
  };

  const remove = () => {
    if (!window.confirm(`Delete “${chart.name}”? Storefront blocks using it will stop showing.`)) return;
    saver.submit({ intent: "delete" }, { method: "POST", encType: "application/json" });
  };

  const pickSample = async () => {
    const selected = await shopify.resourcePicker({ type: "product", action: "select" });
    if (selected && selected.length) setSampleProductId(selected[0].id);
  };

  /* ---------- preview data ---------- */
  const product = sampleProductId ? preview.data?.product ?? null : null;
  const entries = useMemo(
    () =>
      product
        ? metafieldEntries(product.metafield?.type, product.metafield?.value)
        : SAMPLE_ENTRIES,
    [product],
  );
  const rows = useMemo(
    () => parseEntries(entries, chart.delimiter),
    [entries, chart.delimiter],
  );
  const tagsNow = parseTagList(tagText);
  const tagMatch = product
    ? matchesTags({ tags: tagsNow, tag_match: chart.tag_match }, product.tags)
    : null;

  const selectedDef = `${chart.namespace}.${chart.key}`;
  const knownDef = dataDefinitions.some((d) => `${d.namespace}.${d.key}` === selectedDef);
  const warning = (saver.data?.ok ? saver.data.warning : undefined) ?? createdWarning;

  return (
    <s-page
      heading={
        isNew ? (grouped ? "Create grouped chart" : "Create product chart") : chart.name || "Edit chart"
      }
    >
      <s-link slot="breadcrumb-actions" href="/app">
        Charts
      </s-link>
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={save}
        {...(saving ? { loading: true } : {})}
      >
        Save
      </s-button>
      {!isNew && (
        <s-button slot="secondary-actions" tone="critical" onClick={remove}>
          Delete chart
        </s-button>
      )}

      {saver.data && !saver.data.ok && saver.data.message && (
        <s-banner tone="critical" heading="Couldn't save chart">
          {saver.data.message}
        </s-banner>
      )}
      {warning && grouped && (
        <s-banner tone="warning" heading="Tables not rebuilt">
          {warning}
        </s-banner>
      )}

      {/* ---------------- Basics ---------------- */}
      <s-section heading="Chart">
        <s-stack direction="block" gap="base">
          <s-text-field
            label="Chart name"
            details="Only visible in this app"
            placeholder="Hole saw max RPM"
            value={chart.name}
            error={errors.name}
            onInput={(e) => {
              const name = val(e);
              setChart((c) => ({
                ...c,
                name,
                handle: handleTouched ? c.handle : slugify(name),
              }));
            }}
          />
          <s-text-field
            label="Handle"
            details="Used by the theme block to pick this chart. Lowercase letters, numbers and dashes."
            value={chart.handle}
            error={errors.handle}
            onInput={(e) => {
              setHandleTouched(true);
              set("handle", val(e));
            }}
            onChange={(e) => set("handle", slugify(val(e)))}
          />
          <s-text-field
            label="Storefront heading"
            details={
              grouped
                ? "Shown once above all the tables. Leave blank for no heading."
                : "Shown above the table. Leave blank for no heading."
            }
            value={chart.title}
            onInput={(e) => set("title", val(e))}
          />
          <s-checkbox
            label="Enabled"
            details="Disabled charts are never shown on the storefront."
            checked={chart.enabled}
            onChange={(e) =>
              set("enabled", (e.currentTarget as unknown as { checked: boolean }).checked)
            }
          />
        </s-stack>
      </s-section>

      {/* ---------------- Data source ---------------- */}
      <s-section heading="Data source">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Pick the product metafield that holds the data. Each value in the
            list should look like{" "}
            <s-text type="strong">HEADER{chart.delimiter || ": "}VALUE</s-text>.
            {grouped && " Each header becomes a column; each product becomes a row."}
          </s-paragraph>
          <s-select
            label="Product metafield"
            value={knownDef ? selectedDef : ""}
            onChange={(e) => {
              const v = val(e);
              if (!v) return;
              const [namespace, ...rest] = v.split(".");
              setChart((c) => ({ ...c, namespace, key: rest.join(".") }));
            }}
          >
            <s-option value="">Enter namespace and key manually</s-option>
            {dataDefinitions.map((d) => (
              <s-option key={`${d.namespace}.${d.key}`} value={`${d.namespace}.${d.key}`}>
                {`${d.name} — ${d.namespace}.${d.key} (${d.type})`}
              </s-option>
            ))}
          </s-select>
          <s-stack direction="inline" gap="base">
            <s-box inlineSize="48%">
              <s-text-field
                label="Namespace"
                value={chart.namespace}
                error={errors.namespace}
                onInput={(e) => set("namespace", val(e).trim())}
              />
            </s-box>
            <s-box inlineSize="48%">
              <s-text-field
                label="Key"
                value={chart.key}
                error={errors.key}
                onInput={(e) => set("key", val(e).trim())}
              />
            </s-box>
          </s-stack>
          <s-text-field
            label="Delimiter"
            details='Separates the header from the value in each entry. Default is ": " (colon + space). Only the first occurrence is used.'
            value={chart.delimiter}
            onInput={(e) => set("delimiter", val(e))}
          />
        </s-stack>
      </s-section>

      {grouped && (
        <GroupedChartSettings
          chart={chart}
          setChart={setChart}
          errors={errors}
          definitions={definitions}
          builtGroups={latestBuilt?.groups}
        />
      )}

      {/* ---------------- Visibility ---------------- */}
      <s-section heading={grouped ? "Which products to include" : "When to show it"}>
        <s-stack direction="block" gap="base">
          <s-text-field
            label="Product tags"
            details={
              grouped
                ? "Comma-separated. Active products with ANY matching tag become rows. Leave blank to include every product that has data. Matching ignores upper/lower case."
                : "Comma-separated. The chart shows if ANY tag matches. Leave blank to show on every product that has data. Matching ignores upper/lower case."
            }
            placeholder="Hole saw"
            value={tagText}
            onInput={(e) => setTagText(val(e))}
          />
          <s-choice-list
            label="Tag match"
            values={[chart.tag_match]}
            onChange={(e) =>
              set(
                "tag_match",
                ((e.currentTarget as unknown as { values: string[] }).values[0] ??
                  "contains") as ChartConfig["tag_match"],
              )
            }
          >
            <s-choice value="contains">
              Tag contains the text (e.g. “Hole saw” matches “Hole Saws - Diamond”)
            </s-choice>
            <s-choice value="equals">Tag is exactly the text</s-choice>
          </s-choice-list>
          <s-paragraph>
            <s-text color="subdued">
              {grouped
                ? "Products without data, or without a primary group value, are left out. “Tag is exactly” is faster on large catalogs: Shopify can search by it directly."
                : "Products with no data in the metafield never show the chart, whatever their tags."}
            </s-text>
          </s-paragraph>
        </s-stack>
      </s-section>

      {/* ---------------- Display ---------------- */}
      <s-section heading="Display">
        <s-stack direction="block" gap="base">
          {!grouped && (
          <s-select
            label="Layout"
            value={chart.layout}
            onChange={(e) => set("layout", val(e) as ChartConfig["layout"])}
          >
            <s-option value="horizontal">
              Horizontal — headers across the top, values beneath
            </s-option>
            <s-option value="vertical">
              Vertical — one row per header (two columns)
            </s-option>
          </s-select>
          )}
          {!grouped && chart.layout === "vertical" && (
            <s-stack direction="inline" gap="base">
              <s-box inlineSize="48%">
                <s-text-field
                  label="Label column heading"
                  value={chart.label_heading}
                  onInput={(e) => set("label_heading", val(e))}
                />
              </s-box>
              <s-box inlineSize="48%">
                <s-text-field
                  label="Value column heading"
                  value={chart.value_heading}
                  onInput={(e) => set("value_heading", val(e))}
                />
              </s-box>
            </s-stack>
          )}
          <s-select
            label="Header text"
            value={chart.header_case}
            onChange={(e) => set("header_case", val(e) as ChartConfig["header_case"])}
          >
            <s-option value="as_is">As stored (CERAMIC TILE)</s-option>
            <s-option value="title">Title case (Ceramic Tile)</s-option>
            <s-option value="upper">Uppercase (CERAMIC TILE)</s-option>
          </s-select>
          <s-text-field
            label="Value suffix"
            details='Appended to every value, e.g. " RPM". Include a leading space if you want one.'
            value={chart.value_suffix}
            onInput={(e) => set("value_suffix", val(e))}
          />
          <s-text-area
            label="Footnote"
            details="Optional small print under the table."
            rows={2}
            value={chart.footnote}
            onInput={(e) => set("footnote", val(e))}
          />
        </s-stack>
      </s-section>

      {grouped && (
        <PdfSettings
          chart={chart}
          setChart={setChart}
          branding={branding}
          shopName={shopName}
          pdf={latestBuilt?.pdf}
          pdfError={latestReport?.pdf_error}
          pdfPending={latestBuilt?.pdf_pending}
          isNew={isNew}
        />
      )}

      {grouped && !isNew && (
        <BuildReportSection chart={initial} report={latestReport} />
      )}

      {/* ---------------- Preview (aside) ---------------- */}
      {grouped ? (
        <s-section slot="aside" heading="Tables">
          <GroupedPreviewPanel
            chart={initial.id ? { ...chart, ...pickSaved(initial, latestBuilt) } : chart}
            built={latestBuilt}
            icons={icons}
            canRebuild={!isNew}
            rebuilding={rebuilder.state !== "idle"}
            onRebuild={rebuildNow}
          />
        </s-section>
      ) : (
      <s-section slot="aside" heading="Preview">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-button onClick={pickSample}>
              {sampleProductId ? "Change product" : "Preview a product"}
            </s-button>
            {sampleProductId && (
              <s-button variant="tertiary" onClick={() => setSampleProductId(null)}>
                Use sample data
              </s-button>
            )}
          </s-stack>

          {sampleProductId && preview.state === "loading" && <s-spinner />}

          {product ? (
            <s-stack direction="block" gap="small-200">
              <s-text type="strong">{product.title}</s-text>
              {tagMatch ? (
                <s-badge tone="success">Tag rule matches — chart will show</s-badge>
              ) : (
                <s-badge tone="warning">Tag rule doesn&apos;t match — chart hidden</s-badge>
              )}
              {!product.metafield && (
                <s-badge tone="critical">
                  No value in {chart.namespace}.{chart.key}
                </s-badge>
              )}
              <s-text color="subdued">
                Tags: {product.tags.length ? product.tags.join(", ") : "none"}
              </s-text>
            </s-stack>
          ) : (
            !sampleProductId && (
              <s-text color="subdued">Showing sample data.</s-text>
            )
          )}

          {rows.length > 0 && <ChartPreview chart={chart} rows={rows} icons={icons} />}
        </s-stack>
      </s-section>
      )}

      {!isNew && grouped && (
        <s-section slot="aside" heading="Add to your theme">
          <s-paragraph>
            Add the <s-text type="strong">Grouped Data Chart</s-text> app block
            to a page template and enter{" "}
            <s-text type="strong">{chart.handle}</s-text> as its chart handle.
          </s-paragraph>
          <s-button onClick={() => navigate("/app/setup")} variant="secondary">
            Theme setup
          </s-button>
        </s-section>
      )}

      {!isNew && !grouped && (
        <s-section slot="aside" heading="Add to your theme">
          <s-paragraph>
            Add the <s-text type="strong">Product Data Chart</s-text> app block
            to your product template. Leave its handle blank to show every
            matching chart, or enter{" "}
            <s-text type="strong">{chart.handle}</s-text> to show only this one.
          </s-paragraph>
          <s-button
            onClick={() => navigate("/app/setup")}
            variant="secondary"
          >
            Theme setup
          </s-button>
        </s-section>
      )}
    </s-page>
  );
}

/** The preview shows the saved build, so column headings come from the saved settings. */
function pickSaved(saved: ChartConfig, built: unknown): Partial<ChartConfig> {
  if (!built) return {};
  return {
    sku_label: saved.sku_label,
    diameter_label: saved.diameter_label,
    diameter_key: saved.diameter_key,
    header_case: saved.header_case,
    value_suffix: saved.value_suffix,
  };
}

function ChartPreview({
  chart,
  rows,
  icons,
}: {
  chart: ChartConfig;
  rows: { header: string; value: string }[];
  icons: IconConfig[];
}) {
  const cell: React.CSSProperties = {
    border: "1px solid #c9cccf",
    padding: "6px 10px",
    textAlign: "center",
    fontSize: 12,
  };
  const head: React.CSSProperties = { ...cell, background: "#f1f2f4", fontWeight: 600 };
  const hdr = (h: string) => formatHeader(h, chart.header_case);
  const v = (x: string) => (x ? `${x}${chart.value_suffix}` : <NoData />);
  const iconUrls = rows.map((r) => findIcon(r.header, icons)?.url ?? "");
  const hasIcons = iconUrls.some(Boolean);
  const iconCell: React.CSSProperties = { padding: "0 4px 4px", textAlign: "center", verticalAlign: "bottom" };
  const iconImg = (url: string, size = 28) =>
    url ? <img src={url} alt="" style={{ width: size, height: size, objectFit: "contain" }} /> : null;

  return (
    <ScrollRegion label={chart.title || chart.name || "Chart preview"}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <caption style={{ fontWeight: 600, marginBottom: 6, textAlign: "left", captionSide: "top" }}>
          {chart.title || chart.name || "Chart preview"}
        </caption>
        {chart.layout === "horizontal" ? (
          <tbody>
            {hasIcons && (
              <tr aria-hidden="true">
                {iconUrls.map((url, i) => (
                  <td key={i} style={iconCell}>
                    {iconImg(url)}
                  </td>
                ))}
              </tr>
            )}
            <tr>
              {rows.map((r, i) => (
                <th key={i} scope="col" style={head}>
                  {hdr(r.header)}
                </th>
              ))}
            </tr>
            <tr>
              {rows.map((r, i) => (
                <td key={i} style={cell}>
                  {v(r.value)}
                </td>
              ))}
            </tr>
          </tbody>
        ) : (
          <>
            {(chart.label_heading || chart.value_heading) && (
              <thead>
                <tr>
                  {hasIcons && <td style={iconCell} aria-hidden="true" />}
                  <th scope="col" style={head}>{chart.label_heading}</th>
                  <th scope="col" style={head}>{chart.value_heading}</th>
                </tr>
              </thead>
            )}
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {hasIcons && (
                    <td aria-hidden="true" style={{ ...iconCell, verticalAlign: "middle", padding: "2px 6px 2px 0" }}>
                      {iconImg(iconUrls[i], 22)}
                    </td>
                  )}
                  <th scope="row" style={{ ...head, textAlign: "left" }}>{hdr(r.header)}</th>
                  <td style={cell}>{v(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </>
        )}
      </table>
      {chart.footnote && (
        <div style={{ fontSize: 11, color: "#616161", marginTop: 6 }}>
          {chart.footnote}
        </div>
      )}
    </ScrollRegion>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
