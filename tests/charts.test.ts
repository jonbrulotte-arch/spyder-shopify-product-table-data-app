import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatHeader,
  matchesTags,
  metafieldEntries,
  normalizeChart,
  parseEntries,
  parseStore,
  parseTagList,
  validateChart,
} from "../app/lib/charts.ts";

const SALSIFY = JSON.stringify([
  "CERAMIC TILE: 175",
  "TERRACOTTA / CLAY TILE: 100",
  "GLASS (NON-TEMPERED): 80",
  "CONCRETE (W/O REBAR): 80",
]);

test("parses list metafield entries on the first delimiter", () => {
  const rows = parseEntries(
    metafieldEntries("list.single_line_text_field", SALSIFY),
    ": ",
  );
  assert.deepEqual(rows[0], { header: "CERAMIC TILE", value: "175" });
  assert.deepEqual(rows[3], { header: "CONCRETE (W/O REBAR)", value: "80" });
  assert.equal(rows.length, 4);
});

test("only the first delimiter splits; missing delimiter keeps header", () => {
  const rows = parseEntries(["A: 1: 2", "NOVALUE", "  ", "B:3"], ": ");
  assert.deepEqual(rows, [
    { header: "A", value: "1: 2" },
    { header: "NOVALUE", value: "" },
    { header: "B:3", value: "" },
  ]);
});

test("multi-line text metafields split on newlines", () => {
  assert.deepEqual(metafieldEntries("multi_line_text_field", "A: 1\r\nB: 2"), [
    "A: 1",
    "B: 2",
  ]);
});

test("tag rules are case-insensitive, contains vs equals", () => {
  const tags = ["Hole Saws - Diamond", "Tile"];
  assert.equal(matchesTags({ tags: ["hole saw"], tag_match: "contains" }, tags), true);
  assert.equal(matchesTags({ tags: ["hole saw"], tag_match: "equals" }, tags), false);
  assert.equal(matchesTags({ tags: ["TILE"], tag_match: "equals" }, tags), true);
  assert.equal(matchesTags({ tags: [], tag_match: "equals" }, tags), true);
  assert.equal(matchesTags({ tags: ["blade"], tag_match: "contains" }, tags), false);
});

test("title case mirrors CSS text-transform: capitalize", () => {
  assert.equal(formatHeader("GLASS (NON-TEMPERED)", "title"), "Glass (Non-Tempered)");
  assert.equal(formatHeader("TERRACOTTA / CLAY TILE", "title"), "Terracotta / Clay Tile");
  assert.equal(formatHeader("CONCRETE (W/O REBAR)", "title"), "Concrete (W/O Rebar)");
});

test("tag list parsing de-duplicates", () => {
  assert.deepEqual(parseTagList("Hole saw, hole SAW,\n Core bit ,"), ["Hole saw", "Core bit"]);
});

test("normalize + validate", () => {
  const c = normalizeChart({ name: "Hole Saw RPM", handle: "Hole Saw RPM!", namespace: "custom", key: "max_rpm", layout: "bogus" as never });
  assert.equal(c.handle, "hole-saw-rpm");
  assert.equal(c.layout, "horizontal");
  assert.equal(c.delimiter, ": ");
  assert.deepEqual(validateChart(c, []), {});
  assert.ok(validateChart(c, [{ ...c, id: "other" }]).handle);
  assert.ok(validateChart({ ...c, key: "" }, []).key);
});

test("parseStore tolerates garbage", () => {
  assert.deepEqual(parseStore("not json").charts, []);
  assert.deepEqual(parseStore(null).charts, []);
  assert.equal(parseStore(JSON.stringify({ charts: [{ name: "x" }] })).charts[0].tag_match, "contains");
});
