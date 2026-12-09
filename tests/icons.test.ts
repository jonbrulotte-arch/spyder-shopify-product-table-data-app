import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findIcon,
  normalizeIcon,
  parseHeaderList,
  parseIconStore,
  validateIcon,
  validateIconFile,
} from "../app/lib/icons.ts";

const wood = normalizeIcon({ id: "1", name: "Wood", url: "https://cdn/w.png", headers: ["SOFTWOOD", "Wood W/ Nails"] });
const steel = normalizeIcon({ id: "2", name: "Steel", url: "https://cdn/s.png", headers: ["mild steel"] });

test("matches headers trimmed and case-insensitively", () => {
  assert.equal(findIcon("Softwood", [wood, steel])?.url, "https://cdn/w.png");
  assert.equal(findIcon("  WOOD W/ NAILS ", [wood, steel])?.url, "https://cdn/w.png");
  assert.equal(findIcon("MILD STEEL", [wood, steel])?.url, "https://cdn/s.png");
  assert.equal(findIcon("PLASTICS", [wood, steel]), undefined);
  assert.equal(findIcon("", [wood]), undefined);
});

test("icons without a URL never match", () => {
  const broken = normalizeIcon({ id: "3", name: "x", url: "", headers: ["PLASTICS"] });
  assert.equal(findIcon("PLASTICS", [broken]), undefined);
});

test("header list parsing de-duplicates and accepts commas/newlines", () => {
  assert.deepEqual(parseHeaderList("CERAMIC TILE\nceramic tile, PORCELAIN TILE\n\n"), [
    "CERAMIC TILE",
    "PORCELAIN TILE",
  ]);
});

test("validation: required fields and header clashes", () => {
  const draft = normalizeIcon({ id: "9", name: "", headers: [] });
  const e1 = validateIcon(draft, [wood], false);
  assert.ok(e1.name && e1.image && e1.headers);
  const clash = normalizeIcon({ id: "9", name: "Other", headers: ["softwood"] });
  assert.match(validateIcon(clash, [wood], true).headers ?? "", /Wood/);
  // Editing an icon doesn't clash with itself
  assert.deepEqual(validateIcon(wood, [wood, steel], true), {});
});

test("file validation", () => {
  assert.equal(validateIconFile(new File(["x"], "a.png", { type: "image/png" })), undefined);
  assert.ok(validateIconFile(new File(["x"], "a.pdf", { type: "application/pdf" })));
  assert.ok(validateIconFile(new File([], "a.png", { type: "image/png" })));
});

test("icon store tolerates garbage", () => {
  assert.deepEqual(parseIconStore("nope").icons, []);
  assert.equal(parseIconStore(JSON.stringify({ icons: [{ name: "a", headers: ["X", "x"] }] })).icons[0].headers.length, 1);
});
