/**
 * Grouped chart PDF settings: on/off, cover title + subtitle, title-bar color
 * (with its contrast), the store-wide cover logo, and the current PDF.
 */
import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { pdfTitle, type ChartConfig } from "../lib/charts";
import { LOGO_TYPES, MAX_LOGO_BYTES, type Branding } from "../lib/branding";
import type { GroupedPdf } from "../lib/grouped";
import { contrastRatio, parseHex, textColorOn } from "../lib/pdf/colors";
import type { BrandingResult } from "../routes/app.branding";

const val = (e: Event) => (e.currentTarget as HTMLInputElement).value;
const checked = (e: Event) => (e.currentTarget as unknown as { checked: boolean }).checked;

export const formatBytes = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

export function PdfSettings({
  chart,
  setChart,
  branding: initialBranding,
  shopName,
  pdf,
  pdfError,
  pdfPending,
  isNew,
}: {
  chart: ChartConfig;
  setChart: (fn: (c: ChartConfig) => ChartConfig) => void;
  branding: Branding;
  shopName: string;
  pdf: GroupedPdf | undefined;
  pdfError: string | undefined;
  pdfPending?: string;
  isNew: boolean;
}) {
  const set = <K extends keyof ChartConfig>(k: K, v: ChartConfig[K]) =>
    setChart((c) => ({ ...c, [k]: v }));
  const accent = parseHex(chart.pdf_accent);
  const onAccent = textColorOn(accent);
  const ratio = contrastRatio(accent, onAccent);

  return (
    <s-section heading="PDF download">
      <s-stack direction="block" gap="base">
        <s-paragraph>
          Each rebuild also makes an accessible PDF of all the tables: a cover
          page with your logo and title, then every table. Visitors can
          download it from the Grouped Data Chart block.
        </s-paragraph>
        <s-checkbox
          label="Create a downloadable PDF"
          checked={chart.pdf_enabled}
          onChange={(e) => set("pdf_enabled", checked(e))}
        />
        {chart.pdf_enabled && (
          <>
            <s-text-field
              label="Cover title"
              details="Also the PDF's document title, which screen readers announce. Blank uses the storefront heading."
              placeholder={pdfTitle({ ...chart, pdf_title: "" })}
              value={chart.pdf_title}
              onInput={(e) => set("pdf_title", val(e))}
            />
            <s-text-field
              label="Cover subtitle"
              details="Optional, e.g. Maximum recommended speeds by tooth material."
              value={chart.pdf_subtitle}
              onInput={(e) => set("pdf_subtitle", val(e))}
            />
            <s-color-field
              label="Table title bar color"
              value={chart.pdf_accent}
              onChange={(e) => {
                const v = val(e);
                if (/^#[0-9a-f]{6}$/i.test(v)) set("pdf_accent", v.toLowerCase());
              }}
            />
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <span
                aria-hidden="true"
                style={{
                  display: "inline-block",
                  padding: "2px 10px",
                  borderRadius: 4,
                  background: chart.pdf_accent,
                  color: `rgb(${onAccent.join(",")})`,
                  fontWeight: 700,
                  fontSize: 12,
                }}
              >
                Bi-Metal
              </span>
              <s-text color="subdued">
                Title text is set to {onAccent[0] > 128 ? "white" : "black"} for the
                best contrast ({ratio.toFixed(1)}:1
                {ratio >= 4.5 ? ", meets WCAG AA" : ", below WCAG AA: pick a darker or lighter color"}).
              </s-text>
            </s-stack>
            <LogoSettings initial={initialBranding} shopName={shopName} />
            <CurrentPdf pdf={pdf} error={pdfError} pending={pdfPending} isNew={isNew} />
          </>
        )}
      </s-stack>
    </s-section>
  );
}

function LogoSettings({ initial, shopName }: { initial: Branding; shopName: string }) {
  const shopify = useAppBridge();
  const fetcher = useFetcher<BrandingResult>();
  const branding = fetcher.data?.ok ? fetcher.data.branding : initial;
  const [alt, setAlt] = useState(initial.logo_alt || `${shopName} logo`);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const busy = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.ok) shopify.toast.show("Logo saved. Rebuild the chart to update its PDF.");
    else shopify.toast.show(fetcher.data.message, { isError: true });
  }, [fetcher.state, fetcher.data, shopify]);

  const submit = (intent: string) => {
    const form = new FormData();
    form.set("intent", intent);
    form.set("alt", alt);
    if (intent === "upload" && file) form.set("file", file);
    fetcher.submit(form, { method: "POST", action: "/app/branding", encType: "multipart/form-data" });
  };

  return (
    <s-box padding="base" border="base" borderRadius="base">
      <s-stack direction="block" gap="base">
        <s-heading>Cover logo</s-heading>
        <s-text color="subdued">Used on every chart&apos;s PDF.</s-text>
        {branding.logo_url ? (
          <img
            src={branding.logo_url}
            alt={branding.logo_alt}
            style={{ maxWidth: 240, maxHeight: 90, objectFit: "contain", alignSelf: "flex-start" }}
          />
        ) : (
          <s-text>No logo yet. The cover shows the title only.</s-text>
        )}
        <s-text-field
          label="Logo alt text"
          details="Read aloud by screen readers in place of the logo. Usually your store name followed by “logo”."
          value={alt}
          required
          onInput={(e) => setAlt(val(e))}
        />
        <s-drop-zone
          label={branding.logo_url ? "Replace logo" : "Upload logo"}
          accept={LOGO_TYPES.join(",")}
          error={fileError}
          onInput={(e) => {
            const chosen = (e.currentTarget as unknown as { files: File[] }).files?.[0];
            if (!chosen) return;
            const problem = !LOGO_TYPES.includes(chosen.type)
              ? "Use a PNG, JPG, WebP or GIF image."
              : chosen.size > MAX_LOGO_BYTES
                ? "The image must be 5 MB or smaller."
                : "";
            setFileError(problem);
            setFile(problem ? null : chosen);
          }}
        >
          <s-text color="subdued">
            PNG, JPG, WebP or GIF, up to 5 MB. A wide logo on a transparent or
            white background works best.
          </s-text>
        </s-drop-zone>
        {file && <s-text>Selected: {file.name}</s-text>}
        <s-stack direction="inline" gap="base">
          <s-button
            variant="primary"
            disabled={!file || !alt.trim()}
            onClick={() => submit("upload")}
            {...(busy ? { loading: true } : {})}
          >
            Upload logo
          </s-button>
          {branding.logo_url && alt.trim() && alt.trim() !== branding.logo_alt && (
            <s-button onClick={() => submit("alt")}>Save alt text</s-button>
          )}
          {branding.logo_url && (
            <s-button variant="tertiary" tone="critical" onClick={() => submit("remove")}>
              Remove logo
            </s-button>
          )}
        </s-stack>
      </s-stack>
    </s-box>
  );
}

function CurrentPdf({
  pdf,
  error,
  pending,
  isNew,
}: {
  pdf: GroupedPdf | undefined;
  error?: string;
  pending?: string;
  isNew: boolean;
}) {
  return (
    <s-stack direction="block" gap="small-200">
      {pending && !error && (
        <s-banner tone="info" heading="Building the PDF">
          The tables are saved. The PDF is being built in the background and
          usually takes under a minute; reload this page to see it.
          {pdf ? " Until then, visitors get the previous PDF." : ""}
        </s-banner>
      )}
      {error && (
        <s-banner tone="warning" heading="The PDF wasn't updated">
          {error} {pdf ? "Visitors still get the previous PDF." : ""}
        </s-banner>
      )}
      {pdf ? (
        <>
          <s-paragraph>
            <s-link href={pdf.url} target="_blank">
              Open the current PDF ({formatBytes(pdf.size)}, opens in a new tab)
            </s-link>
            . Built {new Date(pdf.built_at).toLocaleString()}.
          </s-paragraph>
          <s-text-field
            label="PDF link"
            details="To link to the PDF from a menu or page. Rebuilds replace the file in place, so the link normally stays the same."
            value={pdf.url}
            readOnly
          />
        </>
      ) : (
        <s-text color="subdued">
          {isNew ? "Save the chart to build its PDF." : "No PDF yet. Save or rebuild the chart to create it."}
        </s-text>
      )}
    </s-stack>
  );
}
