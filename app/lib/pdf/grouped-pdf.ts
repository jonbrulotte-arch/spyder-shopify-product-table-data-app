/**
 * Accessible (tagged, PDF/UA-1) PDF of a grouped chart: a cover page with the
 * store logo and title, then every table, landscape, paginated with repeated
 * header rows. Pure: fonts and logo bytes are passed in, so it runs the same
 * in the Worker and in tests.
 *
 * Structure (what a screen reader sees):
 *   Document
 *     Figure (logo, with alt text)   H1 (title)   P (subtitle)   P (date)
 *     Sect per table: H2 (table name), Table > THead > TR > TH(scope=Column)…
 *                                           TBody > TR > TH(scope=Row: SKU), TD…
 *     P (footnote)
 * Fills, rules, "(continued)" labels, repeated headers and page numbers are
 * artifacts. Each table gets a bookmark.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { formatHeader, type ChartConfig } from "../charts";
import { groupDisplayName, type GroupedData, type GroupedTable } from "../grouped";
import { parseHex, textColorOn } from "./colors";
import { Tagger, type StructElem } from "./tagged";

export interface PdfLogo {
  bytes: Uint8Array;
  type: "png" | "jpg";
  alt: string;
}

export interface GroupedPdfInput {
  chart: Pick<
    ChartConfig,
    "sku_label" | "diameter_label" | "diameter_key" | "header_case" | "value_suffix" | "footnote"
  >;
  data: Pick<GroupedData, "groups">;
  title: string;
  subtitle?: string;
  /** Accent color for the table title bars, e.g. "#5bc4ee". */
  accent?: string;
  logo?: PdfLogo | null;
  fonts: { regular: Uint8Array; bold: Uint8Array };
  lang?: string;
  date?: Date;
}

// Letter, landscape. Units are PDF points (1/72 in).
const PAGE_W = 792;
const PAGE_H = 612;
const MARGIN = 40;
const FOOTER_Y = 22;
const BOTTOM = MARGIN + 6;
const TEXT = rgb(0.12, 0.12, 0.12); // #1f1f1f
const MUTED = rgb(0.29, 0.29, 0.29); // #4a4a4a: 8.9:1 on white
const RULE = rgb(0.72, 0.72, 0.72);
const HEADER_BG = rgb(0.9, 0.9, 0.9);
const STRIPE_BG = rgb(0.965, 0.965, 0.965);
const PAD_X = 4;
const PAD_Y = 3.5;

const toRgb = ([r, g, b]: [number, number, number]): RGB => rgb(r / 255, g / 255, b / 255);

/* ---------------- text helpers ---------------- */

type Fk = { hasGlyphForCodePoint(cp: number): boolean };

/** Characters the embedded font lacks are replaced, so nothing renders as a box. */
function makeSanitizer(fk: Fk) {
  const swaps: Record<string, string> = { "″": '"', "′": "'", "“": '"', "”": '"', "‘": "'", "’": "'" };
  return (s: string) =>
    Array.from(s.replace(/\s+/g, " ").trim())
      .map((ch) => (fk.hasGlyphForCodePoint(ch.codePointAt(0)!) ? ch : swaps[ch] ?? "?"))
      .join("");
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(" ").filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const tryLine = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(tryLine, size) <= maxWidth) {
      line = tryLine;
      continue;
    }
    if (line) lines.push(line);
    // A single word wider than the line is broken by characters.
    let rest = word;
    while (font.widthOfTextAtSize(rest, size) > maxWidth && rest.length > 1) {
      let i = rest.length - 1;
      while (i > 1 && font.widthOfTextAtSize(rest.slice(0, i), size) > maxWidth) i--;
      lines.push(rest.slice(0, i));
      rest = rest.slice(i);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/* ---------------- table layout ---------------- */

interface Col {
  header: string;
  align: "left" | "right";
  rowHeader?: boolean;
}

interface TableLayout {
  size: number;
  headerSize: number;
  widths: number[];
  headerLines: string[][];
  headerH: number;
  rowH: number;
}

const usable = PAGE_W - MARGIN * 2;

function layoutTable(cols: Col[], rows: string[][], regular: PDFFont, bold: PDFFont): TableLayout {
  let size = 9.5;
  for (;;) {
    const headerSize = size - 0.5;
    const min = cols.map((c, i) => {
      const longestWord = Math.max(
        ...c.header.split(" ").map((w) => bold.widthOfTextAtSize(w, headerSize)),
      );
      const longestCell = Math.max(0, ...rows.map((r) => regular.widthOfTextAtSize(r[i], size)));
      return Math.max(longestWord, longestCell) + PAD_X * 2;
    });
    const total = min.reduce((a, b) => a + b, 0);
    if (total <= usable || size <= 6) {
      // Leftover width goes first to headers that would wrap, then evenly,
      // so the table fills the page like the web version.
      const widths = [...min];
      let spare = Math.max(0, usable - total);
      const hw = (t: string) => bold.widthOfTextAtSize(t, headerSize) + PAD_X * 2;
      // Narrowest width that fits the header in at most two lines.
      const twoLines = cols.map((c) => {
        const words = c.header.split(" ");
        let best = hw(c.header);
        for (let k = 1; k < words.length; k++) {
          best = Math.min(best, Math.max(hw(words.slice(0, k).join(" ")), hw(words.slice(k).join(" "))));
        }
        return best;
      });
      const oneLine = cols.map((c) => hw(c.header));
      for (const target of [twoLines, oneLine]) {
        const order = cols.map((_, i) => i).sort((a, b) => target[a] - widths[a] - (target[b] - widths[b]));
        for (const i of order) {
          const want = Math.max(0, target[i] - widths[i]);
          if (want > 0 && want <= spare) {
            widths[i] += want;
            spare -= want;
          }
        }
      }
      for (let i = 0; i < widths.length; i++) widths[i] += spare / widths.length;
      const headerLines = cols.map((c, i) => wrap(c.header, bold, headerSize, widths[i] - PAD_X * 2));
      const lineH = headerSize * 1.2;
      const headerH = Math.max(...headerLines.map((l) => l.length)) * lineH + PAD_Y * 2 + 1;
      return { size, headerSize, widths, headerLines, headerH, rowH: size * 1.3 + PAD_Y * 2 };
    }
    size -= 0.5;
  }
}

/* ---------------- main ---------------- */

export async function renderGroupedPdf(input: GroupedPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(input.fonts.regular, { subset: false });
  const bold = await doc.embedFont(input.fonts.bold, { subset: false });
  const fkRegular = fontkit.create(input.fonts.regular) as unknown as Fk;
  const clean = makeSanitizer(fkRegular);

  const tag = new Tagger(doc);
  const title = clean(input.title) || "Chart";
  const accentRgb = parseHex(input.accent);
  const accent = toRgb(accentRgb);
  const onAccent = toRgb(textColorOn(accentRgb));
  const date = (input.date ?? new Date()).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const text = (
    page: PDFPage,
    s: string,
    x: number,
    y: number,
    size: number,
    font: PDFFont = regular,
    color: RGB = TEXT,
  ) => page.drawText(s, { x, y, size, font, color });

  /* ---------- cover ---------- */
  const cover = doc.addPage([PAGE_W, PAGE_H]);
  tag.bookmark({ title: "Cover", page: cover, y: PAGE_H });
  tag.artifact(cover, () =>
    cover.drawRectangle({ x: 0, y: PAGE_H - 14, width: PAGE_W, height: 14, color: accent }),
  );

  let y = PAGE_H - 90;
  if (input.logo) {
    const img =
      input.logo.type === "png" ? await doc.embedPng(input.logo.bytes) : await doc.embedJpg(input.logo.bytes);
    const scale = Math.min(320 / img.width, 130 / img.height, 1);
    const w = img.width * scale;
    const h = img.height * scale;
    const x = (PAGE_W - w) / 2;
    y -= h;
    const fig = tag.elem("Figure", tag.root, {
      alt: clean(input.logo.alt) || "Logo",
      attrs: [{ O: "Layout", Placement: "Block", BBox: [x, y, x + w, y + h] }],
    });
    tag.content(cover, fig, () => cover.drawImage(img, { x, y, width: w, height: h }));
    y -= 50;
  } else {
    y -= 80;
  }

  const h1 = tag.elem("H1");
  const titleLines = wrap(title, bold, 34, PAGE_W - 160);
  tag.content(cover, h1, () => {
    for (const line of titleLines) {
      y -= 38;
      text(cover, line, (PAGE_W - bold.widthOfTextAtSize(line, 34)) / 2, y, 34, bold);
    }
  });

  const subtitle = clean(input.subtitle ?? "");
  if (subtitle) {
    y -= 14;
    const p = tag.elem("P");
    tag.content(cover, p, () => {
      for (const line of wrap(subtitle, regular, 16, PAGE_W - 200)) {
        y -= 22;
        text(cover, line, (PAGE_W - regular.widthOfTextAtSize(line, 16)) / 2, y, 16);
      }
    });
  }

  y -= 34;
  const updated = `Updated ${date}`;
  tag.content(cover, tag.elem("P"), () =>
    text(cover, updated, (PAGE_W - regular.widthOfTextAtSize(updated, 11)) / 2, y, 11, regular, MUTED),
  );

  /* ---------- tables ---------- */
  let page = cover;
  let cursor = 0; // y of the next free line (top-down)
  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    cursor = PAGE_H - MARGIN;
    return page;
  };

  for (const group of input.data.groups) {
    if (group.rows.length === 0) continue;
    drawGroup(group);
  }

  function drawGroup(group: GroupedTable) {
    const name = clean(groupDisplayName(group));
    const cols: Col[] = [
      { header: clean(input.chart.sku_label || "SKU"), align: "left", rowHeader: true },
      ...(input.chart.diameter_key
        ? [{ header: clean(input.chart.diameter_label || "Diameter"), align: "left" as const }]
        : []),
      ...group.columns.map((c) => ({
        header: clean(formatHeader(c, input.chart.header_case)),
        align: "right" as const,
      })),
    ];
    const suffix = input.chart.value_suffix ?? "";
    const rows = group.rows.map((r) => [
      clean(r.sku || r.title),
      ...(input.chart.diameter_key ? [clean(r.diameter)] : []),
      ...r.values.map((v) => (v ? clean(`${v}${suffix}`) : "")),
    ]);
    const L = layoutTable(cols, rows, regular, bold);
    const titleH = 24;
    const need = titleH + L.headerH + L.rowH * Math.min(3, rows.length);

    if (page === cover || cursor - need < BOTTOM) newPage();
    else cursor -= 22; // gap between tables

    const sect = tag.elem("Sect");
    tag.bookmark({ title: name, page, y: cursor });

    // Title bar: H2 text on an accent-colored bar.
    tag.artifact(page, () =>
      page.drawRectangle({ x: MARGIN, y: cursor - titleH, width: usable, height: titleH, color: accent }),
    );
    const h2 = tag.elem("H2", sect);
    const titleSize = 12.5;
    const shown = wrap(name, bold, titleSize, usable - 16)[0];
    tag.content(page, h2, () =>
      text(page, shown, MARGIN + (usable - bold.widthOfTextAtSize(shown, titleSize)) / 2, cursor - titleH + 7.5, titleSize, bold, onAccent),
    );
    if (shown !== name) h2.actualText = name;
    cursor -= titleH;

    const table = tag.elem("Table", sect);
    const thead = tag.elem("THead", table);
    const headRow = tag.elem("TR", thead);
    const drawHeader = (real: boolean) => {
      const top = cursor;
      tag.artifact(page, () => {
        let x = MARGIN;
        L.widths.forEach((w) => {
          page.drawRectangle({ x, y: top - L.headerH, width: w, height: L.headerH, color: HEADER_BG, borderColor: RULE, borderWidth: 0.5 });
          x += w;
        });
      });
      let x = MARGIN;
      cols.forEach((c, i) => {
        const w = L.widths[i];
        const lines = L.headerLines[i];
        const lineH = L.headerSize * 1.2;
        const blockH = lines.length * lineH;
        const startY = top - (L.headerH - blockH) / 2 - L.headerSize;
        const draw = () =>
          lines.forEach((line, li) =>
            text(page, line, x + (w - bold.widthOfTextAtSize(line, L.headerSize)) / 2, startY - li * lineH + 1.5, L.headerSize, bold),
          );
        if (real) {
          const th = tag.elem("TH", headRow, { attrs: [{ O: "Table", Scope: "Column" }] });
          if (lines.length > 1) th.actualText = c.header;
          tag.content(page, th, draw);
        } else {
          // Repeated header on a continuation page: decoration only.
          tag.artifact(page, draw, "Pagination");
        }
        x += w;
      });
      cursor -= L.headerH;
    };
    drawHeader(true);

    const tbody = tag.elem("TBody", table);
    rows.forEach((cells, ri) => {
      if (cursor - L.rowH < BOTTOM) {
        newPage();
        const label = `${name} (continued)`;
        tag.artifact(page, () => text(page, label, MARGIN, cursor - 11, 10, bold, MUTED), "Pagination");
        cursor -= 18;
        drawHeader(false);
      }
      const top = cursor;
      tag.artifact(page, () => {
        let x = MARGIN;
        L.widths.forEach((w) => {
          page.drawRectangle({
            x,
            y: top - L.rowH,
            width: w,
            height: L.rowH,
            color: ri % 2 ? STRIPE_BG : rgb(1, 1, 1),
            borderColor: RULE,
            borderWidth: 0.5,
          });
          x += w;
        });
      });
      const tr = tag.elem("TR", tbody);
      let x = MARGIN;
      cells.forEach((cell, ci) => {
        const w = L.widths[ci];
        const col = cols[ci];
        const shownText = cell || "—";
        const width = regular.widthOfTextAtSize(shownText, L.size);
        const tx = col.align === "right" && cell ? x + w - PAD_X - width : cell ? x + PAD_X : x + (w - width) / 2;
        const ty = top - L.rowH + PAD_Y + L.size * 0.32;
        const el = col.rowHeader
          ? tag.elem("TH", tr, { attrs: [{ O: "Table", Scope: "Row" }] })
          : tag.elem("TD", tr, cell ? {} : { actualText: "No data" });
        tag.content(page, el, () => text(page, shownText, tx, ty, L.size));
        x += w;
      });
      cursor -= L.rowH;
    });
  }

  /* ---------- footnote ---------- */
  const footnote = clean(input.chart.footnote ?? "");
  if (footnote) {
    const lines = wrap(footnote, regular, 9, usable);
    if (page === cover || cursor - 14 - lines.length * 12 < BOTTOM) newPage();
    cursor -= 10;
    const p = tag.elem("P");
    tag.content(page, p, () =>
      lines.forEach((line) => {
        cursor -= 12;
        text(page, line, MARGIN, cursor, 9, regular, MUTED);
      }),
    );
  }

  /* ---------- footers (artifacts) ---------- */
  const pages = doc.getPages();
  const footerTitle = wrap(title, regular, 8.5, usable / 2)[0];
  pages.forEach((p, i) => {
    if (i === 0) return;
    const label = `Page ${i + 1} of ${pages.length}`;
    tag.artifact(
      p,
      () => {
        p.drawText(footerTitle, { x: MARGIN, y: FOOTER_Y, size: 8.5, font: regular, color: MUTED });
        p.drawText(label, {
          x: PAGE_W - MARGIN - regular.widthOfTextAtSize(label, 8.5),
          y: FOOTER_Y,
          size: 8.5,
          font: regular,
          color: MUTED,
        });
      },
      "Pagination",
    );
  });

  tag.finish({
    title,
    lang: input.lang ?? "en-US",
    subject: subtitle || undefined,
  });
  return doc.save();
}

export type { StructElem };
