/**
 * Grouped chart diagnostics: which products the last build left out (or
 * included with gaps) and why, plus a lookup that explains any one product.
 */
import { useMemo, useState } from "react";
import { useFetcher } from "react-router";
import type { ChartConfig } from "../lib/charts";
import {
  ISSUE_LABELS,
  SKIP_CODES,
  type BuildReport,
  type IssueCode,
  type ProductIssue,
} from "../lib/grouped";
import type { ProductCheck } from "../lib/grouped.server";
import { SrOnly } from "./a11y";

const val = (e: Event) => (e.currentTarget as HTMLInputElement).value;
const PAGE = 50;
const adminProductUrl = (id: string) => `shopify://admin/products/${id}`;

type CheckResult =
  | { ok: true; checks?: ProductCheck[] }
  | { ok: false; message?: string };

export function BuildReportSection({
  chart,
  report,
}: {
  chart: ChartConfig;
  report: BuildReport | null | undefined;
}) {
  return (
    <>
      <s-section heading="Build report">
        {report ? (
          <ReportBody report={report} />
        ) : (
          <s-paragraph>
            No report yet. Click <s-text type="strong">Rebuild now</s-text> to
            build the tables and list any products that were left out.
          </s-paragraph>
        )}
      </s-section>
      <ProductChecker chart={chart} />
    </>
  );
}

function ReportBody({ report }: { report: BuildReport }) {
  const [filter, setFilter] = useState<"all" | "skipped" | "warned" | IssueCode>("skipped");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);

  const codes = (Object.keys(report.counts) as IssueCode[]).sort(
    (a, b) => Number(SKIP_CODES.includes(b)) - Number(SKIP_CODES.includes(a)),
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.issues.filter((i) => {
      if (filter === "skipped" && !i.skipped) return false;
      if (filter === "warned" && i.skipped) return false;
      if (filter !== "all" && filter !== "skipped" && filter !== "warned" &&
        !i.problems.some((p) => p.code === filter)) return false;
      if (q && !i.sku.toLowerCase().includes(q) && !i.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [report.issues, filter, search]);

  return (
    <s-stack direction="block" gap="base">
      <s-paragraph>
        Last build {new Date(report.built_at).toLocaleString()}:{" "}
        <s-text type="strong">{report.fetched}</s-text> active products read,{" "}
        <s-text type="strong">{report.tag_matched}</s-text> matched the tag rule,{" "}
        <s-text type="strong">{report.included}</s-text> in the tables,{" "}
        <s-text type="strong">{report.skipped}</s-text> left out
        {report.warned > 0 && (
          <>
            , <s-text type="strong">{report.warned}</s-text> included with gaps
          </>
        )}
        .
      </s-paragraph>
      <s-text color="subdued">
        Draft and archived products are never read. Products that don&apos;t
        match the tag rule aren&apos;t listed here; use{" "}
        <s-text type="strong">Check a product</s-text> below to look one up.
      </s-text>

      {codes.length > 0 && (
        <s-stack direction="inline" gap="small-200">
          {codes.map((c) => (
            <s-badge key={c} tone={SKIP_CODES.includes(c) ? "critical" : "warning"}>
              {ISSUE_LABELS[c]}: {report.counts[c]}
            </s-badge>
          ))}
        </s-stack>
      )}

      {report.issues.length === 0 ? (
        <s-banner tone="success">
          Every product that matched the tag rule is in the tables with complete data.
        </s-banner>
      ) : (
        <>
          <s-stack direction="inline" gap="base" alignItems="end">
            <s-box inlineSize="240px">
              <s-select
                label="Show"
                value={filter}
                onChange={(e) => {
                  setFilter(val(e) as typeof filter);
                  setShown(PAGE);
                }}
              >
                <s-option value="skipped">Left out ({report.skipped})</s-option>
                <s-option value="warned">Included with gaps ({report.warned})</s-option>
                <s-option value="all">All problems</s-option>
                {codes.map((c) => (
                  <s-option key={c} value={c}>
                    {ISSUE_LABELS[c]} ({report.counts[c]})
                  </s-option>
                ))}
              </s-select>
            </s-box>
            <s-box inlineSize="240px">
              <s-search-field
                label="Filter by SKU or title"
                labelAccessibilityVisibility="exclusive"
                placeholder="Filter by SKU or title"
                value={search}
                onInput={(e) => {
                  setSearch(val(e));
                  setShown(PAGE);
                }}
              />
            </s-box>
            <s-button onClick={() => downloadCsv(report)}>Download CSV</s-button>
          </s-stack>

          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">SKU</s-table-header>
              <s-table-header>Product</s-table-header>
              <s-table-header>Result</s-table-header>
              <s-table-header>Why</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.slice(0, shown).map((i) => (
                <IssueRow key={`${i.id}-${i.sku}`} issue={i} />
              ))}
            </s-table-body>
          </s-table>
          {rows.length === 0 && <s-text color="subdued">No products match this filter.</s-text>}
          {rows.length > shown && (
            <s-button variant="tertiary" onClick={() => setShown(shown + PAGE)}>
              Show more ({rows.length - shown} left)
            </s-button>
          )}
          {report.truncated && (
            <s-text color="subdued">
              Only the first {report.issues.length} problem products are stored.
              Fix these and rebuild to see the rest.
            </s-text>
          )}
        </>
      )}
    </s-stack>
  );
}

function IssueRow({ issue }: { issue: ProductIssue }) {
  return (
    <s-table-row>
      <s-table-cell>
        {issue.id ? (
          <s-link href={adminProductUrl(issue.id)} target="_blank">
            {issue.sku || "(no SKU)"}
          </s-link>
        ) : (
          issue.sku || "(no SKU)"
        )}
      </s-table-cell>
      <s-table-cell>{issue.title}</s-table-cell>
      <s-table-cell>
        {issue.skipped ? (
          <s-badge tone="critical">Left out</s-badge>
        ) : (
          <s-badge tone="warning">Included</s-badge>
        )}
      </s-table-cell>
      <s-table-cell>
        <s-stack direction="block" gap="small-300">
          {issue.problems.map((p) => (
            <s-text key={p.code}>{p.message}</s-text>
          ))}
        </s-stack>
      </s-table-cell>
    </s-table-row>
  );
}

function downloadCsv(report: BuildReport) {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [
    ["SKU", "Product", "Product ID", "Result", "Problems", "Details"].map(esc).join(","),
    ...report.issues.map((i) =>
      [
        i.sku,
        i.title,
        i.id,
        i.skipped ? "Left out" : "Included with gaps",
        i.problems.map((p) => ISSUE_LABELS[p.code]).join("; "),
        i.problems.map((p) => p.message).join(" "),
      ]
        .map(esc)
        .join(","),
    ),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `grouped-chart-report-${report.built_at.slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------------- Check a product ---------------- */

function ProductChecker({ chart }: { chart: ChartConfig }) {
  const fetcher = useFetcher<CheckResult>();
  const [term, setTerm] = useState("");
  const busy = fetcher.state !== "idle";
  const result = fetcher.data;

  const check = () => {
    if (!term.trim()) return;
    fetcher.submit({ intent: "check", term }, { method: "POST", encType: "application/json" });
  };

  return (
    <s-section heading="Check a product">
      <s-stack direction="block" gap="base">
        <s-text color="subdued">
          Enter a SKU (or product title) to see whether it&apos;s in the
          tables, and if not, why. Uses the saved chart settings and finds
          products of any status.
        </s-text>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            check();
          }}
        >
          <s-stack direction="inline" gap="base" alignItems="end">
            <s-box inlineSize="320px">
              <s-text-field
                label="SKU or product title"
                value={term}
                onInput={(e) => setTerm(val(e))}
              />
            </s-box>
            <s-button type="submit" {...(busy ? { loading: true } : {})}>
              Check
            </s-button>
          </s-stack>
        </form>

        {result && !busy && (
          result.ok ? (
            result.checks && result.checks.length > 0 ? (
              result.checks.map((c) => <CheckCard key={c.id} chart={chart} check={c} />)
            ) : (
              <s-banner tone="warning">
                No product has that SKU or title. Check for typos, or that the
                SKU exists on a variant in Shopify.
              </s-banner>
            )
          ) : (
            <s-banner tone="critical">{result.message || "Lookup failed"}</s-banner>
          )
        )}
      </s-stack>
    </s-section>
  );
}

function Step({ ok, warn, children }: { ok: boolean; warn?: boolean; children: React.ReactNode }) {
  const icon = ok ? "✓" : warn ? "!" : "✗";
  const color = ok ? "#1a7f37" : warn ? "#9a6700" : "#c62828";
  return (
    <s-stack direction="inline" gap="small-200">
      <span aria-hidden="true" style={{ color, fontWeight: 700, width: 14, display: "inline-block" }}>{icon}</span>
      <s-text>
        <SrOnly>{ok ? "Pass: " : warn ? "Warning: " : "Fail: "}</SrOnly>
        {children}
      </s-text>
    </s-stack>
  );
}

function CheckCard({ chart, check }: { chart: ChartConfig; check: ProductCheck }) {
  const d = check.diagnosis;
  const active = check.status === "ACTIVE";
  const inTables = active && d.tagMatch && !d.skipped;
  const tagRule =
    chart.tags.length === 0
      ? "no tag rule (all products)"
      : `tag ${chart.tag_match === "equals" ? "is" : "contains"} ${chart.tags.map((t) => `“${t}”`).join(" or ")}`;
  const has = (code: string) => d.problems.find((p) => p.code === code);

  return (
    <s-box padding="base" border="base" borderRadius="base">
      <s-stack direction="block" gap="small-200">
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-link href={adminProductUrl(check.id)} target="_blank">
            {check.title}
          </s-link>
          {inTables ? (
            <s-badge tone="success">In the tables</s-badge>
          ) : (
            <s-badge tone="critical">Not in the tables</s-badge>
          )}
        </s-stack>

        <Step ok={active}>
          Status: {check.status.toLowerCase()}
          {!active && " (only active products are included)"}
        </Step>
        <Step ok={d.tagMatch}>
          Tag rule: {tagRule}.{" "}
          {check.tags.length ? `Product tags: ${check.tags.join(", ")}` : "The product has no tags."}
        </Step>
        <Step ok={!has("no_data") && !has("no_entries")} warn={Boolean(has("bad_entries"))}>
          {has("no_data")?.message ??
            has("no_entries")?.message ??
            has("bad_entries")?.message ??
            `${chart.namespace}.${chart.key}: ${d.entries.length} values read (${d.entries
              .slice(0, 3)
              .map((e) => `${e.header}: ${e.value}`)
              .join(", ")}${d.entries.length > 3 ? ", …" : ""})`}
        </Step>
        {d.skipped && (has("no_data") || has("no_entries")) ? null : (
          <>
            <Step ok={Boolean(d.primary)}>
              {has("no_primary")?.message ?? `Primary group: ${d.primary}`}
            </Step>
            {chart.secondary_key && (
              <Step ok={Boolean(d.secondary)} warn>
                {has("no_secondary")?.message ?? `Secondary group: ${d.secondary}`}
              </Step>
            )}
            {chart.diameter_key && (
              <Step ok={Boolean(d.diameter)} warn>
                {has("no_diameter")?.message ?? `${chart.diameter_label}: ${d.diameter}`}
              </Step>
            )}
          </>
        )}
        <Step ok={Boolean(check.sku) && !check.skuNotFirst} warn>
          {!check.sku
            ? "The first variant has no SKU; the product title is shown instead."
            : check.skuNotFirst
              ? `Shown as SKU ${check.sku} (the first variant's SKU), not the SKU you searched.`
              : `SKU: ${check.sku}`}
        </Step>
        {inTables && (
          <s-text color="subdued">
            Appears in the “{d.primary}
            {d.secondary ? ` — ${d.secondary}` : ""}” table.
          </s-text>
        )}
      </s-stack>
    </s-box>
  );
}
