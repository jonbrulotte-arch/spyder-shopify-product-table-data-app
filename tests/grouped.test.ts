import { test } from "node:test";
import assert from "node:assert/strict";
import { newGroupedChart, normalizeChart, validateChart } from "../app/lib/charts.ts";
import {
  buildGrouped,
  buildGroupedData,
  diagnoseProduct,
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

test("report lists every left-out or incomplete product with a reason", () => {
  const { data, report } = buildGrouped(chart, [
    product({ sku: "A", tags: ["Drill bits"] }),
    product({ sku: "B", data: null }),
    product({ sku: "C", data: mf("[]", "list.single_line_text_field") }),
    product({ sku: "D", data: mf('["SOFTWOOD 4177","MDF 2000"]', "list.single_line_text_field") }),
    product({ sku: "E", primary: null, diameter: null }),
    product({ sku: "F", diameter: null }),
    product({ sku: "", title: "No SKU saw" }),
    product({ sku: "G", data: mf('["SOFTWOOD: 4177","MDF 2000"]', "list.single_line_text_field") }),
    product({ sku: "H" }),
  ]);
  assert.equal(report.fetched, 9);
  assert.equal(report.tag_matched, 8);
  assert.equal(report.included, 4);
  assert.equal(report.skipped, 4);
  assert.equal(report.warned, 3);
  assert.equal(data.product_count, 4);
  assert.deepEqual(report.counts, {
    no_data: 2, no_entries: 1, no_primary: 1, no_diameter: 1, no_sku: 1, bad_entries: 1,
  });
  // Left out first; a left-out product lists only why it was left out.
  assert.deepEqual(report.issues.map((i) => [i.sku, i.skipped]), [
    ["B", true], ["C", true], ["D", true], ["E", true], ["", false], ["F", false], ["G", false],
  ]);
  const e = report.issues.find((i) => i.sku === "E")!;
  assert.deepEqual(e.problems.map((x) => x.code), ["no_primary"]);
  assert.match(report.issues.find((i) => i.sku === "B")!.problems[0].message, /custom\.max_rpm isn't set/);
  assert.match(report.issues.find((i) => i.sku === "C")!.problems[0].message, /is set but empty/);
  assert.match(report.issues.find((i) => i.sku === "D")!.problems[0].message, /delimiter ": ".*SOFTWOOD 4177/);
  // Unreadable entries are dropped from the row, not shown as blank columns.
  const g = data.groups[0];
  assert.ok(!g.columns.includes("MDF 2000"));
});

test("diagnosis keeps every problem for the product checker", () => {
  const d = diagnoseProduct(chart, product({ sku: "X", primary: null, diameter: null, tags: [] }));
  assert.equal(d.tagMatch, false);
  assert.equal(d.skipped, true);
  assert.deepEqual(d.problems.map((x) => x.code), ["no_primary", "no_diameter"]);
});

test("custom table names match group values (any case) and survive rebuilds", () => {
  const named = normalizeChart({
    ...chart,
    group_names: [
      { primary: "tungsten carbide ", secondary: "DEEP CUT, WOOD / MASONRY / PLASTICS", title: " Deep Cut Carbide " },
      { primary: "Bi-Metal", secondary: "Metal and Wood", title: "" }, // blank = default, dropped
      { primary: "Gone", secondary: "", title: "Old name" }, // kept for when it comes back
    ],
  });
  assert.equal(named.group_names.length, 2);
  const products = [
    product({ sku: "600825", primary: mf("Tungsten Carbide"), secondary: mf("Deep Cut, Wood / Masonry / Plastics") }),
    product({ sku: "600066CF" }),
  ];
  for (let build = 0; build < 2; build++) {
    const data = buildGroupedData(named, products);
    const titles = Object.fromEntries(data.groups.map((g) => [g.primary, g.title]));
    assert.deepEqual(titles, { "Bi-Metal": "", "Tungsten Carbide": "Deep Cut Carbide" });
  }
});
