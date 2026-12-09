import { useState } from "react";
import {
  formatHeader,
  groupKey,
  LABEL_METAFIELD_TYPES,
  type ChartConfig,
  type ValidationErrors,
} from "../lib/charts";
import type { GroupedPreview } from "../lib/grouped";
import { findIcon, type IconConfig } from "../lib/icons";

type Definition = { name: string; namespace: string; key: string; type: string };
type InputEvent = { currentTarget: unknown };
const val = (e: InputEvent) => (e.currentTarget as HTMLInputElement).value;

/** Select from existing definitions, or type namespace + key. */
function MetafieldPicker({
  label,
  details,
  namespace,
  mkey,
  definitions,
  error,
  optional,
  onChange,
}: {
  label: string;
  details?: string;
  namespace: string;
  mkey: string;
  definitions: Definition[];
  error?: string;
  optional?: boolean;
  onChange: (namespace: string, key: string) => void;
}) {
  const usable = definitions.filter((d) => LABEL_METAFIELD_TYPES.includes(d.type));
  const selected = `${namespace}.${mkey}`;
  const known = usable.some((d) => `${d.namespace}.${d.key}` === selected);
  return (
    <s-stack direction="block" gap="small-200">
      <s-select
        label={label}
        details={details}
        value={!mkey && optional ? "__none" : known ? selected : ""}
        error={error}
        onChange={(e) => {
          const v = val(e);
          if (v === "__none") return onChange(namespace, "");
          if (!v) return;
          const [ns, ...rest] = v.split(".");
          onChange(ns, rest.join("."));
        }}
      >
        {optional && <s-option value="__none">None</s-option>}
        <s-option value="">Enter namespace and key manually</s-option>
        {usable.map((d) => (
          <s-option key={`${d.namespace}.${d.key}`} value={`${d.namespace}.${d.key}`}>
            {`${d.name} — ${d.namespace}.${d.key}`}
          </s-option>
        ))}
      </s-select>
      {(!known && (mkey || !optional)) && (
        <s-stack direction="inline" gap="base">
          <s-box inlineSize="48%">
            <s-text-field
              label="Namespace"
              value={namespace}
              onInput={(e) => onChange(val(e).trim(), mkey)}
            />
          </s-box>
          <s-box inlineSize="48%">
            <s-text-field
              label="Key"
              value={mkey}
              onInput={(e) => onChange(namespace, val(e).trim())}
            />
          </s-box>
        </s-stack>
      )}
    </s-stack>
  );
}

const linesToList = (text: string) =>
  text.split(/\n/).map((s) => s.trim()).filter(Boolean);

/** Editor sections that only apply to grouped charts. */
export function GroupedChartSettings({
  chart,
  setChart,
  errors,
  definitions,
  builtGroups,
}: {
  chart: ChartConfig;
  setChart: (fn: (c: ChartConfig) => ChartConfig) => void;
  errors: ValidationErrors;
  definitions: Definition[];
  /** Tables from the last build, to name. */
  builtGroups?: { primary: string; secondary: string; total_rows?: number; rows: unknown[] }[];
}) {
  // Keep raw text while typing so blank lines don't vanish mid-edit.
  const [columnText, setColumnText] = useState(chart.column_order.join("\n"));
  const [groupText, setGroupText] = useState(chart.group_order.join("\n"));
  const set = <K extends keyof ChartConfig>(k: K, v: ChartConfig[K]) =>
    setChart((c) => ({ ...c, [k]: v }));

  return (
    <>
      <s-section heading="Grouping">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Each unique combination of these two values gets its own table,
            e.g. <s-text type="strong">Bi-Metal / Metal and Wood</s-text>.
          </s-paragraph>
          <MetafieldPicker
            label="Primary group (e.g. Tooth Material)"
            namespace={chart.primary_namespace}
            mkey={chart.primary_key}
            definitions={definitions}
            error={errors.primary}
            onChange={(ns, k) =>
              setChart((c) => ({ ...c, primary_namespace: ns, primary_key: k }))
            }
          />
          <MetafieldPicker
            label="Secondary group (e.g. Product Category)"
            details="Optional. Leave as None for one table per primary value."
            namespace={chart.secondary_namespace}
            mkey={chart.secondary_key}
            definitions={definitions}
            error={errors.secondary}
            optional
            onChange={(ns, k) =>
              setChart((c) => ({ ...c, secondary_namespace: ns, secondary_key: k }))
            }
          />
          <s-text-area
            label="Primary group order"
            details="Optional. One value per line, e.g. Bi-Metal then Carbide. Groups not listed follow alphabetically."
            rows={3}
            value={groupText}
            onInput={(e) => {
              setGroupText(val(e));
              set("group_order", linesToList(val(e)));
            }}
          />
        </s-stack>
      </s-section>

      <TableNames chart={chart} setChart={setChart} groups={builtGroups ?? []} />

      <s-section heading="Columns">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Every table starts with SKU and Diameter, then one column per
            header found in the data metafield (e.g. SOFTWOOD, HARDWOOD…).
          </s-paragraph>
          <s-stack direction="inline" gap="base">
            <s-box inlineSize="48%">
              <s-text-field
                label="SKU column heading"
                value={chart.sku_label}
                onInput={(e) => set("sku_label", val(e))}
              />
            </s-box>
            <s-box inlineSize="48%">
              <s-text-field
                label="Diameter column heading"
                value={chart.diameter_label}
                onInput={(e) => set("diameter_label", val(e))}
              />
            </s-box>
          </s-stack>
          <MetafieldPicker
            label="Diameter metafield"
            details="Rows are sorted by this value, smallest first (understands 3/4, 1 1/8, 1.5…). None = no Diameter column; rows sort by SKU."
            namespace={chart.diameter_namespace}
            mkey={chart.diameter_key}
            definitions={definitions}
            error={errors.diameter}
            optional
            onChange={(ns, k) =>
              setChart((c) => ({ ...c, diameter_namespace: ns, diameter_key: k }))
            }
          />
          <s-text-area
            label="Column order"
            details="Optional. One header per line, e.g. SOFTWOOD, HARDWOOD, MDF… Headers not listed follow in the order they first appear in the data."
            rows={4}
            value={columnText}
            onInput={(e) => {
              setColumnText(val(e));
              set("column_order", linesToList(val(e)));
            }}
          />
          <s-select
            label="Number format"
            value={chart.number_format}
            onChange={(e) => set("number_format", val(e) as ChartConfig["number_format"])}
          >
            <s-option value="thousands">Thousands separator (4,177)</s-option>
            <s-option value="as_is">As stored (4177)</s-option>
          </s-select>
        </s-stack>
      </s-section>
    </>
  );
}

/** "Bi-Metal — Metal and Wood": the name a table gets when it isn't renamed. */
export const defaultGroupName = (primary: string, secondary: string) =>
  secondary ? `${primary} — ${secondary}` : primary;

/** Rename the tables found by the last build; names are kept by group values. */
function TableNames({
  chart,
  setChart,
  groups,
}: {
  chart: ChartConfig;
  setChart: (fn: (c: ChartConfig) => ChartConfig) => void;
  groups: { primary: string; secondary: string; total_rows?: number; rows: unknown[] }[];
}) {
  const nameOf = (primary: string, secondary: string) => {
    const k = groupKey(primary, secondary);
    return chart.group_names.find((g) => groupKey(g.primary, g.secondary) === k)?.title ?? "";
  };
  const setName = (primary: string, secondary: string, title: string) =>
    setChart((c) => {
      const k = groupKey(primary, secondary);
      const exists = c.group_names.some((g) => groupKey(g.primary, g.secondary) === k);
      const names = exists
        ? c.group_names.map((g) => (groupKey(g.primary, g.secondary) === k ? { ...g, title } : g))
        : [...c.group_names, { primary, secondary, title }];
      return { ...c, group_names: names.filter((g) => g.title !== "") };
    });

  const found = new Set(groups.map((g) => groupKey(g.primary, g.secondary)));
  const orphans = chart.group_names.filter((g) => !found.has(groupKey(g.primary, g.secondary)));

  return (
    <s-section heading="Table names">
      <s-stack direction="block" gap="base">
        <s-paragraph>
          Each table is named after its group values unless you rename it
          here. Names are matched to the group values, so they stay through
          rebuilds. Leave a name blank to use the default. Save to apply.
        </s-paragraph>
        {groups.length === 0 && (
          <s-text color="subdued">
            Save or rebuild the chart to list its tables here.
          </s-text>
        )}
        {groups.map((g) => {
          const fallback = defaultGroupName(g.primary, g.secondary);
          const count = g.total_rows ?? g.rows.length;
          return (
            <s-text-field
              key={groupKey(g.primary, g.secondary)}
              label={fallback}
              details={`${count} ${count === 1 ? "product" : "products"}`}
              placeholder={fallback}
              value={nameOf(g.primary, g.secondary)}
              onInput={(e) => setName(g.primary, g.secondary, val(e))}
            />
          );
        })}
        {orphans.length > 0 && (
          <s-stack direction="block" gap="small-200">
            <s-text type="strong">Names for tables not in the last build</s-text>
            <s-text color="subdued">
              Kept in case those products come back. Remove any you no longer need.
            </s-text>
            {orphans.map((g) => (
              <s-stack
                key={groupKey(g.primary, g.secondary)}
                direction="inline"
                gap="base"
                alignItems="center"
              >
                <s-text>
                  {defaultGroupName(g.primary, g.secondary)} → {g.title}
                </s-text>
                <s-button
                  variant="tertiary"
                  tone="critical"
                  onClick={() => setName(g.primary, g.secondary, "")}
                >
                  Remove
                </s-button>
              </s-stack>
            ))}
          </s-stack>
        )}
      </s-stack>
    </s-section>
  );
}

/** Status + rendered tables of the last saved build. */
export function GroupedPreviewPanel({
  chart,
  built,
  icons,
  canRebuild,
  rebuilding,
  onRebuild,
}: {
  chart: ChartConfig;
  built: GroupedPreview | null | undefined;
  icons: IconConfig[];
  canRebuild: boolean;
  rebuilding: boolean;
  onRebuild: () => void;
}) {
  return (
    <s-stack direction="block" gap="base">
      {canRebuild ? (
        <s-button onClick={onRebuild} {...(rebuilding ? { loading: true } : {})}>
          Rebuild now
        </s-button>
      ) : (
        <s-text color="subdued">Save the chart to build its tables.</s-text>
      )}
      {built ? (
        <>
          <s-text color="subdued">
            Built {new Date(built.built_at).toLocaleString()}: {built.groups.length}{" "}
            {built.groups.length === 1 ? "table" : "tables"}, {built.product_count} products.
            {built.skipped_no_data + built.skipped_no_group > 0 &&
              ` ${built.skipped_no_data + built.skipped_no_group} matching products left out — see the Build report for each SKU and why.`}
          </s-text>
          <s-text color="subdued">
            Tables update automatically within about 10 minutes of product
            changes. Save to rebuild with changed settings.
          </s-text>
          {built.groups.length === 0 && (
            <s-banner tone="warning">
              No products matched. Check the tag rule, the data metafield and
              the primary group metafield.
            </s-banner>
          )}
          {built.groups.map((g, i) => (
            <GroupTable key={i} chart={chart} group={g} icons={icons} />
          ))}
        </>
      ) : (
        canRebuild && <s-text color="subdued">Not built yet.</s-text>
      )}
    </s-stack>
  );
}

function GroupTable({
  chart,
  group,
  icons,
}: {
  chart: ChartConfig;
  group: GroupedPreview["groups"][number];
  icons: IconConfig[];
}) {
  const cell: React.CSSProperties = {
    border: "1px solid #c9cccf",
    padding: "4px 6px",
    textAlign: "center",
    fontSize: 11,
    whiteSpace: "nowrap",
  };
  const head: React.CSSProperties = { ...cell, background: "#f1f2f4", fontWeight: 600 };
  const hasDiameter = Boolean(chart.diameter_key);
  const span = group.columns.length + (hasDiameter ? 2 : 1);
  const iconUrls = group.columns.map((c) => findIcon(c, icons)?.url ?? "");
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          {iconUrls.some(Boolean) && (
            <tr>
              <td colSpan={hasDiameter ? 2 : 1} />
              {iconUrls.map((u, i) => (
                <td key={i} style={{ textAlign: "center", padding: "0 2px 3px" }}>
                  {u && <img src={u} alt="" style={{ width: 20, height: 20, objectFit: "contain" }} />}
                </td>
              ))}
            </tr>
          )}
          <tr>
            <th colSpan={span} style={{ ...head, background: "#5bc4ee", fontSize: 12 }}>
              {group.title || defaultGroupName(group.primary, group.secondary)}
            </th>
          </tr>
          <tr>
            <th style={head}>{chart.sku_label}</th>
            {hasDiameter && <th style={head}>{chart.diameter_label}</th>}
            {group.columns.map((c) => (
              <th key={c} style={head}>
                {formatHeader(c, chart.header_case)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {group.rows.map((r) => (
            <tr key={r.sku + r.url}>
              <td style={cell}>{r.sku || "—"}</td>
              {hasDiameter && <td style={cell}>{r.diameter}</td>}
              {r.values.map((v, i) => (
                <td key={i} style={{ ...cell, textAlign: "right" }}>
                  {v ? `${v}${chart.value_suffix}` : "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {group.total_rows > group.rows.length && (
        <s-text color="subdued">
          …and {group.total_rows - group.rows.length} more rows
        </s-text>
      )}
    </div>
  );
}
