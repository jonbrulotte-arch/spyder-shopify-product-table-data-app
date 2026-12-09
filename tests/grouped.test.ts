import { test } from "node:test";
import assert from "node:assert/strict";
import { newGroupedChart, normalizeChart, validateChart } from "../app/lib/charts.ts";
import {
  buildGroupedData,
  formatNumber,
  metafieldText,
  parseSize,
  type SourceProduct,
} from "../app/lib/grouped.ts";

const mf = (value: string, type = "single_line_text_field") => ({ type, value });
const rpm = (pairs: [string, string][]) =>
  mf(JSON.stringify(pairs.map(([h, v]) => `${h}: ${v}`)), "list.single_line_text_field");

const product = (o: Partial<SourceProduct> & { sku: string }): SourceProduct => ({
  title: o.sku,
  handle: o.sku.toLowerCase(),
  tags: ["Hole Saws"],
  data: rpm([["SOFTWOOD", "4177"], ["HARDWOOD", "2673"]]),
  primary: mf("Bi-Metal"),
  secondary: mf("Metal and Wood"),
  diameter: mf("1"),
  ...o,
});

const chart = normalizeChart({
  ...newGroupedChart(),
  id: "c1",
  name: "Hole saw RPM",
  handle: "hole-saw-rpm",
  key: "max_rpm",
  primary_key: "tooth_material",
  secondary_key: "product_category",
  diameter_key: "diameter",
  tags: ["hole saw"],
});

test("sizes parse for sorting", () => {
  assert.equal(parseSize("3/4"), 0.75);
  assert.equal(parseSize("1 1/8"), 1.125);
  assert.equal(parseSize('1-1/8"'), 1.125);
  assert.equal(parseSize("2"), 2);
  assert.equal(parseSize("1.5 in"), 1.5);
  assert.ok(Number.isNaN(parseSize("Large")));
});

test("thousands separators only on plain numbers", () => {
  assert.equal(formatNumber("4177", "thousands"), "4,177");
  assert.equal(formatNumber("12500.5", "thousands"), "12,500.5");
  assert.equal(formatNumber("975", "thousands"), "975");
  assert.equal(formatNumber("4177 RPM", "thousands"), "4177 RPM");
  assert.equal(formatNumber("4177", "as_is"), "4177");
});

test("metafield text handles lists and references", () => {
  assert.equal(metafieldText(mf('["Bi-Metal","Carbide"]', "list.single_line_text_field")), "Bi-Metal, Carbide");
  assert.equal(metafieldText({ type: "metaobject_reference", value: "gid://x", displayName: "Bi-Metal" }), "Bi-Metal");
  assert.equal(metafieldText(null), "");
  assert.equal(metafieldText(mf('{"value":1.125,"unit":"INCHES"}', "dimension")), "1.125 in");
});

test("groups by primary + secondary, sorts rows by diameter", () => {
  const data = buildGroupedData(chart, [
    product({ sku: "600066CF", diameter: mf("1") }),
    product({ sku: "600061CF", diameter: mf("3/4") }),
    product({ sku: "600068CF", diameter: mf("1 1/8") }),
    product({ sku: "700001CF", primary: mf("Carbide"), secondary: mf("Tile") }),
    product({ sku: "600090CF", secondary: mf("Metal") }),
  ]);
  assert.equal(data.groups.length, 3);
  const bm = data.groups.find((g) => g.primary === "Bi-Metal" && g.secondary === "Metal and Wood")!;
  assert.deepEqual(bm.rows.map((r) => r.sku), ["600061CF", "600066CF", "600068CF"]);
  assert.deepEqual(bm.columns, ["SOFTWOOD", "HARDWOOD"]);
  assert.deepEqual(bm.rows[0].values, ["4,177", "2,673"]);
  assert.equal(bm.rows[0].url, "/products/600061cf");
  assert.equal(data.product_count, 5);
});

test("tag rule, missing data and missing group are skipped", () => {
  const data = buildGroupedData(chart, [
    product({ sku: "A", tags: ["Drill bits"] }),
    product({ sku: "B", data: null }),
    product({ sku: "C", primary: null }),
    product({ sku: "D" }),
  ]);
  assert.equal(data.product_count, 1);
  assert.equal(data.skipped_no_data, 1);
  assert.equal(data.skipped_no_group, 1);
});

test("columns: union in first-seen order, per-group subset, custom order wins", () => {
  const products = [
    product({ sku: "A", data: rpm([["SOFTWOOD", "1"], ["MDF", "2"]]) }),
    product({ sku: "B", data: rpm([["softwood", "3"], ["PLASTICS", "4"]]) }),
    product({ sku: "C", primary: mf("Carbide"), data: rpm([["PLASTICS", "5"]]) }),
  ];
  const d1 = buildGroupedData(chart, products);
  const bm = d1.groups.find((g) => g.primary === "Bi-Metal")!;
  assert.deepEqual(bm.columns, ["SOFTWOOD", "MDF", "PLASTICS"]);
  assert.deepEqual(bm.rows.find((r) => r.sku === "B")!.values, ["3", "", "4"]);
  assert.deepEqual(d1.groups.find((g) => g.primary === "Carbide")!.columns, ["PLASTICS"]);

  const d2 = buildGroupedData({ ...chart, column_order: ["plastics"] }, products);
  assert.deepEqual(d2.groups.find((g) => g.primary === "Bi-Metal")!.columns, ["PLASTICS", "SOFTWOOD", "MDF"]);
});

test("group order: preferred primaries first, then alphabetical", () => {
  const products = [
    product({ sku: "A", primary: mf("Carbide") }),
    product({ sku: "B", primary: mf("Bi-Metal") }),
    product({ sku: "C", primary: mf("Diamond") }),
  ];
  assert.deepEqual(buildGroupedData(chart, products).groups.map((g) => g.primary), ["Bi-Metal", "Carbide", "Diamond"]);
  assert.deepEqual(
    buildGroupedData({ ...chart, group_order: ["diamond"] }, products).groups.map((g) => g.primary),
    ["Diamond", "Bi-Metal", "Carbide"],
  );
});

test("no secondary metafield = one table per primary value", () => {
  const data = buildGroupedData({ ...chart, secondary_key: "" }, [
    product({ sku: "A", secondary: mf("X") }),
    product({ sku: "B", secondary: mf("Y") }),
  ]);
  assert.equal(data.groups.length, 1);
  assert.equal(data.groups[0].secondary, "");
});

test("grouped validation requires the primary metafield", () => {
  const bad = normalizeChart({ ...chart, primary_key: "" });
  assert.ok(validateChart(bad, []).primary);
  assert.deepEqual(validateChart(chart, []), {});
  // Existing single charts are unaffected
  assert.equal(normalizeChart({ name: "x" }).type, "single");
});
