/**
 * Minimal tagged-PDF (PDF/UA-1) support on top of pdf-lib, which draws but
 * doesn't tag. Everything drawn goes through either:
 *   - `tagger.content(page, elem, draw)`: real content, wrapped in
 *     `/Tag <</MCID n>> BDC … EMC` and linked from structure element `elem`;
 *   - `tagger.artifact(page, draw)`: decoration (rules, fills, page numbers),
 *     wrapped in `/Artifact … BDC … EMC` so assistive tech skips it.
 * `finish()` writes the structure tree, parent tree, bookmarks, XMP metadata
 * (with the PDF/UA identifier) and the catalog flags screen readers rely on.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFPage,
  PDFRef,
} from "pdf-lib";

/** Standard structure types used by this app. */
export type StructType =
  | "Document"
  | "Sect"
  | "H1"
  | "H2"
  | "P"
  | "Figure"
  | "Table"
  | "THead"
  | "TBody"
  | "TR"
  | "TH"
  | "TD"
  | "Span";

interface MarkedRef {
  page: PDFPage;
  mcid: number;
}

export interface StructElem {
  type: StructType;
  parent: StructElem | null;
  kids: (StructElem | MarkedRef)[];
  alt?: string;
  actualText?: string;
  /** Attribute dictionaries, e.g. { O: "Table", Scope: "Column" }. */
  attrs?: Record<string, string | number | number[]>[];
}

interface PageInfo {
  /** Structure element owning each MCID on the page, in MCID order. */
  owners: StructElem[];
}

export interface Bookmark {
  title: string;
  page: PDFPage;
  /** Top of the destination, in PDF user space (from the bottom). */
  y: number;
}

const isElem = (k: StructElem | MarkedRef): k is StructElem => "type" in k;

export class Tagger {
  readonly root: StructElem = { type: "Document", parent: null, kids: [] };
  private pages = new Map<PDFPage, PageInfo>();
  private bookmarks: Bookmark[] = [];

  constructor(private doc: PDFDocument) {}

  /** Adds a structure element under `parent` (default: the Document root). */
  elem(
    type: StructType,
    parent: StructElem = this.root,
    extra: Pick<StructElem, "alt" | "actualText" | "attrs"> = {},
  ): StructElem {
    const e: StructElem = { type, parent, kids: [], ...extra };
    parent.kids.push(e);
    return e;
  }

  /** Draws real content as a marked-content sequence belonging to `elem`. */
  content(page: PDFPage, elem: StructElem, draw: () => void) {
    const info = this.pageInfo(page);
    const mcid = info.owners.length;
    info.owners.push(elem);
    elem.kids.push({ page, mcid });
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of(elem.type),
        `<</MCID ${mcid}>>`,
      ]),
    );
    draw();
    page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  }

  /** Draws decoration that assistive technology should ignore. */
  artifact(
    page: PDFPage,
    draw: () => void,
    kind: "Layout" | "Pagination" | "Background" = "Layout",
  ) {
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of("Artifact"),
        `<</Type /${kind}>>`,
      ]),
    );
    draw();
    page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  }

  bookmark(b: Bookmark) {
    this.bookmarks.push(b);
  }

  private pageInfo(page: PDFPage): PageInfo {
    let info = this.pages.get(page);
    if (!info) {
      info = { owners: [] };
      this.pages.set(page, info);
    }
    return info;
  }

  /** Writes the structure tree and accessibility metadata. Call once, before save. */
  finish({ title, lang, subject }: { title: string; lang: string; subject?: string }) {
    const { doc } = this;
    const ctx = doc.context;
    const text = (s: string) => PDFHexString.fromText(s);

    doc.setTitle(title, { showInWindowTitleBar: true });
    if (subject) doc.setSubject(subject);
    doc.setLanguage(lang);
    doc.setProducer("Product Data Charts");
    doc.setCreator("Product Data Charts");

    // Refs first, so children can point at parents and vice versa.
    const refs = new Map<StructElem, PDFRef>();
    const walk = (e: StructElem) => {
      refs.set(e, ctx.nextRef());
      e.kids.filter(isElem).forEach(walk);
    };
    walk(this.root);
    const treeRootRef = ctx.nextRef();

    // Page bookkeeping: StructParents index + tab order follows structure.
    const allPages = doc.getPages();
    allPages.forEach((page, i) => {
      page.node.set(PDFName.of("StructParents"), PDFNumber.of(i));
      page.node.set(PDFName.of("Tabs"), PDFName.of("S"));
    });

    const firstPageOf = (e: StructElem): PDFPage | undefined => {
      for (const k of e.kids) {
        if (!isElem(k)) return k.page;
        const p = firstPageOf(k);
        if (p) return p;
      }
      return undefined;
    };

    for (const [e, ref] of refs) {
      const kids = PDFArray.withContext(ctx);
      for (const k of e.kids) {
        if (isElem(k)) kids.push(refs.get(k)!);
        else {
          kids.push(
            ctx.obj({ Type: "MCR", Pg: k.page.ref, MCID: k.mcid }),
          );
        }
      }
      const dict: Record<string, unknown> = {
        Type: "StructElem",
        S: e.type,
        P: e.parent ? refs.get(e.parent)! : treeRootRef,
        K: kids,
      };
      const pg = firstPageOf(e);
      if (pg) dict.Pg = pg.ref;
      const d = ctx.obj(dict as never) as unknown as PDFDict;
      if (e.alt !== undefined) d.set(PDFName.of("Alt"), text(e.alt));
      if (e.actualText !== undefined) d.set(PDFName.of("ActualText"), text(e.actualText));
      if (e.attrs?.length) {
        const a = e.attrs.map((attr) => {
          const ad = PDFDict.withContext(ctx);
          for (const [k, v] of Object.entries(attr)) {
            ad.set(
              PDFName.of(k),
              typeof v === "number"
                ? PDFNumber.of(v)
                : Array.isArray(v)
                  ? ctx.obj(v)
                  : PDFName.of(v),
            );
          }
          return ad;
        });
        d.set(PDFName.of("A"), a.length === 1 ? a[0] : ctx.obj(a));
      }
      ctx.assign(ref, d);
    }

    // Parent tree: page StructParents index → owners of its MCIDs.
    const nums: (number | PDFArray)[] = [];
    allPages.forEach((page, i) => {
      const owners = this.pages.get(page)?.owners ?? [];
      const arr = PDFArray.withContext(ctx);
      owners.forEach((o) => arr.push(refs.get(o)!));
      nums.push(i, arr);
    });
    const parentTree = ctx.obj({ Nums: nums.map((n) => (typeof n === "number" ? PDFNumber.of(n) : n)) });

    ctx.assign(
      treeRootRef,
      ctx.obj({
        Type: "StructTreeRoot",
        K: refs.get(this.root)!,
        ParentTree: ctx.register(parentTree),
        ParentTreeNextKey: allPages.length,
      }),
    );

    const catalog = doc.catalog;
    catalog.set(PDFName.of("StructTreeRoot"), treeRootRef);
    catalog.set(PDFName.of("MarkInfo"), ctx.obj({ Marked: true }));
    catalog.set(PDFName.of("Metadata"), ctx.register(xmpStream(doc, title, subject)));

    if (this.bookmarks.length) {
      catalog.set(PDFName.of("Outlines"), this.outlines());
      catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
    }
  }

  private outlines(): PDFRef {
    const ctx = this.doc.context;
    const rootRef = ctx.nextRef();
    const itemRefs = this.bookmarks.map(() => ctx.nextRef());
    this.bookmarks.forEach((b, i) => {
      const item = ctx.obj({
        Parent: rootRef,
        Dest: [b.page.ref, "XYZ", null, b.y, null],
      }) as unknown as PDFDict;
      item.set(PDFName.of("Title"), PDFHexString.fromText(b.title));
      if (i > 0) item.set(PDFName.of("Prev"), itemRefs[i - 1]);
      if (i < itemRefs.length - 1) item.set(PDFName.of("Next"), itemRefs[i + 1]);
      ctx.assign(itemRefs[i], item);
    });
    ctx.assign(
      rootRef,
      ctx.obj({
        Type: "Outlines",
        First: itemRefs[0],
        Last: itemRefs[itemRefs.length - 1],
        Count: itemRefs.length,
      }),
    );
    return rootRef;
  }
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** XMP metadata: title + PDF/UA-1 identifier (required by PDF/UA). */
function xmpStream(doc: PDFDocument, title: string, subject?: string) {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const xml = `<?xpacket begin="${"\uFEFF"}" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(title)}</rdf:li></rdf:Alt></dc:title>${
     subject
       ? `\n   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(subject)}</rdf:li></rdf:Alt></dc:description>`
       : ""
   }
   <pdf:Producer>Product Data Charts</pdf:Producer>
   <xmp:CreatorTool>Product Data Charts</xmp:CreatorTool>
   <xmp:CreateDate>${now}</xmp:CreateDate>
   <xmp:ModifyDate>${now}</xmp:ModifyDate>
   <xmp:MetadataDate>${now}</xmp:MetadataDate>
   <pdfuaid:part>1</pdfuaid:part>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  return doc.context.stream(new TextEncoder().encode(xml), {
    Type: "Metadata",
    Subtype: "XML",
  });
}
