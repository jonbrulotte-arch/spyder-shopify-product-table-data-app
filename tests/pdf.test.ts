import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { inflateSync } from "node:zlib";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";
import { renderGroupedPdf } from "../app/lib/pdf/grouped-pdf.ts";
import { contrastRatio, parseHex, textColorOn } from "../app/lib/pdf/colors.ts";

const fontDir = new URL("../app/lib/pdf/fonts/", import.meta.url);
const fonts = {
  regular: fs.readFileSync(new URL("Inter-Regular.ttf", fontDir)),
  bold: fs.readFileSync(new URL("Inter-Bold.ttf", fontDir)),
};

const groups = [
  {
    primary: "Bi-Metal",
    secondary: "Metal and Wood",
    title: "",
    columns: ["SOFTWOOD", "WOOD W/ NAILS"],
    rows: Array.from({ length: 60 }, (_, i) => ({
      sku: `SKU${i}`,
      diameter: `${i + 1}/8-Inch`,
      title: `Saw ${i}`,
      url: "",
      values: ["4,200", i % 4 ? "1,500" : ""],
    })),
  },
  { primary: "Carbide", secondary: "", title: "Carbide Saws", columns: ["MDF"], rows: [{ sku: "C1", diameter: "1-Inch", title: "", url: "", values: ["900"] }] },
];

async function render() {
  const bytes = await renderGroupedPdf({
    chart: { sku_label: "SKU", diameter_label: "Diameter", diameter_key: "d", header_case: "title", value_suffix: "", footnote: "Do not exceed." },
    data: { groups },
    title: "Hole Saw RPM Guide",
    subtitle: "Maximum speeds — ½″ to 6″",
    accent: "#0099d6",
    fonts,
  });
  return PDFDocument.load(bytes, { updateMetadata: false });
}

const streamText = (s: PDFStream) =>
  s instanceof PDFRawStream && s.dict.get(PDFName.of("Filter"))
    ? inflateSync(s.contents).toString("latin1")
    : Buffer.from((s as PDFRawStream).contents).toString("utf8");

test("PDF carries the PDF/UA catalog flags and metadata", async () => {
  const doc = await render();
  const cat = doc.catalog;
  const get = (k: string) => cat.lookup(PDFName.of(k));
  assert.equal(String((get("MarkInfo") as PDFDict).get(PDFName.of("Marked"))), "true");
  assert.ok(String(get("Lang")).includes("en-US"));
  assert.equal(String((get("ViewerPreferences") as PDFDict).get(PDFName.of("DisplayDocTitle"))), "true");
  assert.ok(get("StructTreeRoot") instanceof PDFDict);
  assert.ok(get("Outlines") instanceof PDFDict);
  const xmp = streamText(get("Metadata") as PDFStream);
  assert.match(xmp, /<pdfuaid:part>1<\/pdfuaid:part>/);
  assert.match(xmp, /<rdf:li xml:lang="x-default">Hole Saw RPM Guide<\/rdf:li>/);
  assert.equal(doc.getTitle(), "Hole Saw RPM Guide");
  assert.ok(doc.getPageCount() >= 3, "cover + paginated tables");
});

test("structure tree: headings, tables with scoped headers, no-data cells", async () => {
  const doc = await render();
  const counts: Record<string, number> = {};
  const scopes: string[] = [];
  const headings: string[] = [];
  let noData = 0;
  const walk = (ref: unknown) => {
    const e = (ref instanceof PDFRef ? doc.context.lookup(ref) : ref) as PDFDict;
    if (!(e instanceof PDFDict) || !e.get(PDFName.of("S"))) return;
    const s = String(e.get(PDFName.of("S"))).slice(1);
    counts[s] = (counts[s] ?? 0) + 1;
    if (/^H\d$/.test(s)) headings.push(s);
    if (s === "TH") scopes.push(String((e.lookup(PDFName.of("A")) as PDFDict).get(PDFName.of("Scope"))));
    if (s === "TD" && e.get(PDFName.of("ActualText"))) noData++;
    const k = e.get(PDFName.of("K"));
    if (k instanceof PDFArray) k.asArray().forEach(walk);
  };
  walk((doc.catalog.lookup(PDFName.of("StructTreeRoot")) as PDFDict).get(PDFName.of("K")));
  assert.deepEqual(headings, ["H1", "H2", "H2"]);
  assert.equal(counts.Table, 2);
  // One real header row per table (repeats on later pages are artifacts).
  assert.equal(scopes.filter((s) => s === "/Column").length, 4 + 3);
  assert.equal(scopes.filter((s) => s === "/Row").length, 61);
  assert.equal(counts.TD, 60 * 3 + 2);
  assert.equal(noData, 15);
});

test("title bar text color is chosen for contrast", () => {
  for (const hex of ["#5bc4ee", "#0099d6", "#1a1a1a", "#ffcc00", "#7f7f7f", "#c00000"]) {
    const bg = parseHex(hex);
    assert.ok(contrastRatio(bg, textColorOn(bg)) >= 4.5, hex);
  }
  assert.deepEqual(parseHex("nope"), parseHex("#5bc4ee"));
});
