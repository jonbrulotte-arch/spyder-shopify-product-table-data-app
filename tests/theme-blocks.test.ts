import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Shopify rejects deploys of app blocks with more than 6 non-interactive
// settings (header + paragraph). theme-check doesn't catch it; this does.
const dir = new URL("../extensions/product-data-chart/blocks/", import.meta.url);

for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".liquid"))) {
  test(`${file}: schema fits Shopify's app block limits`, () => {
    const src = fs.readFileSync(new URL(file, dir), "utf8");
    const json = src.slice(src.indexOf("{% schema %}") + 12, src.indexOf("{% endschema %}"));
    const schema = JSON.parse(json) as { settings: { type: string; id?: string }[] };
    const nonInteractive = schema.settings.filter((s) => s.type === "header" || s.type === "paragraph");
    assert.ok(nonInteractive.length <= 6, `${nonInteractive.length} header/paragraph settings (max 6)`);
    const ids = schema.settings.filter((s) => s.id).map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, "duplicate setting ids");
  });
}
