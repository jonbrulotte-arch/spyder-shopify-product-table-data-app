import { useEffect, useMemo, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { data, redirect, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  deleteShopifyFile,
  loadIconStore,
  saveIconStore,
  uploadIconFile,
} from "../lib/icons.server";
import { loadStore } from "../lib/charts.server";
import {
  ICON_MIME_TYPES,
  normalizeIcon,
  parseHeaderList,
  validateIcon,
  validateIconFile,
  type IconConfig,
  type IconValidationErrors,
} from "../lib/icons";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const [{ store }, { store: chartStore }] = await Promise.all([
    loadIconStore(admin),
    loadStore(admin),
  ]);
  let icon: IconConfig;
  if (params.id === "new") {
    icon = normalizeIcon({});
  } else {
    const found = store.icons.find((i) => i.id === params.id);
    if (!found) throw new Response("Icon not found", { status: 404 });
    icon = found;
  }
  // Header values already claimed by other icons, to warn while typing.
  const taken = store.icons
    .filter((i) => i.id !== icon.id)
    .flatMap((i) => i.headers.map((h) => ({ header: h, icon: i.name })));
  return { icon, taken, hasCharts: chartStore.charts.length > 0 };
};

type ActionResult =
  | { ok: true }
  | { ok: false; errors: IconValidationErrors; message?: string };

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const { store, installationId } = await loadIconStore(admin);
  const form = await request.formData();
  const intent = String(form.get("intent") || "save");
  const isNew = params.id === "new";
  const existing = store.icons.find((i) => i.id === params.id);

  if (intent === "delete") {
    if (existing) {
      store.icons = store.icons.filter((i) => i.id !== existing.id);
      await saveIconStore(admin, installationId, store);
      await deleteShopifyFile(admin, existing.file_id);
    }
    return redirect("/app/icons");
  }

  if (!isNew && !existing) throw new Response("Icon not found", { status: 404 });

  const upload = form.get("file");
  const file = upload instanceof File && upload.size > 0 ? upload : null;

  const icon = normalizeIcon({
    ...existing,
    id: existing?.id ?? crypto.randomUUID(),
    name: String(form.get("name") || ""),
    headers: parseHeaderList(String(form.get("headers") || "")),
    updated_at: new Date().toISOString(),
  });

  const errors = validateIcon(icon, store.icons, Boolean(file || existing?.url));
  if (file) {
    const fileError = validateIconFile(file);
    if (fileError) errors.image = fileError;
  }
  if (Object.keys(errors).length) {
    return data<ActionResult>({ ok: false, errors }, { status: 422 });
  }

  let oldFileId: string | null = null;
  try {
    if (file) {
      const uploaded = await uploadIconFile(admin, file);
      oldFileId = existing?.file_id || null;
      icon.file_id = uploaded.fileId;
      icon.url = uploaded.url;
    }
    if (isNew) store.icons.push(icon);
    else store.icons = store.icons.map((i) => (i.id === icon.id ? icon : i));
    await saveIconStore(admin, installationId, store);
  } catch (err) {
    return data<ActionResult>(
      { ok: false, errors: {}, message: (err as Error).message },
      { status: 500 },
    );
  }

  // Replaced image: remove the old file the app uploaded.
  if (oldFileId && oldFileId !== icon.file_id) {
    await deleteShopifyFile(admin, oldFileId);
  }

  if (isNew) return redirect(`/app/icons/${icon.id}?created=1`);
  return data<ActionResult>({ ok: true });
};

/* ------------------------------------------------------------------ */

type InputEvent = { currentTarget: unknown };
const val = (e: InputEvent) => (e.currentTarget as HTMLInputElement).value;

export default function IconEditorRoute() {
  const loaderData = useLoaderData<typeof loader>();
  return <IconEditor key={loaderData.icon.id || "new"} {...loaderData} />;
}

function IconEditor({
  icon: initial,
  taken,
  hasCharts,
}: ReturnType<typeof useLoaderData<typeof loader>>) {
  const isNew = !initial.id;
  const shopify = useAppBridge();
  const saver = useFetcher<ActionResult>();

  const [name, setName] = useState(initial.name);
  const [headersText, setHeadersText] = useState(initial.headers.join("\n"));
  const [picked, setPicked] = useState<File | null>(null);
  const [submitted, setSubmitted] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | undefined>();

  // Once a save with this file succeeds, it's the current image, not a pending one.
  const savedOk = saver.state === "idle" && saver.data?.ok === true;
  const file = picked && !(savedOk && submitted === picked) ? picked : null;

  const localPreview = useMemo(
    () => (file ? URL.createObjectURL(file) : null),
    [file],
  );
  useEffect(() => {
    return () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    };
  }, [localPreview]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("created")) {
      shopify.toast.show("Icon added");
    }
  }, [shopify]);

  useEffect(() => {
    if (saver.state === "idle" && saver.data) {
      if (saver.data.ok) {
        shopify.toast.show("Icon saved");
      } else {
        shopify.toast.show(saver.data.message || "Fix the errors and try again", {
          isError: true,
        });
      }
    }
  }, [saver.state, saver.data, shopify]);

  const errors: IconValidationErrors =
    saver.data && !saver.data.ok ? saver.data.errors : {};
  const saving = saver.state !== "idle";
  const previewUrl = localPreview || initial.url;

  const headerList = parseHeaderList(headersText);
  const takenMap = new Map(taken.map((t) => [t.header.trim().toLowerCase(), t.icon]));
  const clashes = headerList.filter((h) => takenMap.has(h.trim().toLowerCase()));

  const save = () => {
    const form = new FormData();
    form.append("intent", "save");
    form.append("name", name);
    form.append("headers", headersText);
    if (file) form.append("file", file, file.name);
    setSubmitted(file);
    saver.submit(form, { method: "POST", encType: "multipart/form-data" });
  };

  const remove = () => {
    if (!window.confirm(`Delete “${initial.name}”? It will disappear from all charts.`)) return;
    const form = new FormData();
    form.append("intent", "delete");
    saver.submit(form, { method: "POST", encType: "multipart/form-data" });
  };

  return (
    <s-page heading={isNew ? "Add icon" : initial.name || "Edit icon"}>
      <s-link slot="breadcrumb-actions" href="/app/icons">
        Icons
      </s-link>
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={save}
        {...(saving ? { loading: true } : {})}
      >
        Save
      </s-button>
      {!isNew && (
        <s-button slot="secondary-actions" tone="critical" onClick={remove}>
          Delete icon
        </s-button>
      )}

      {saver.data && !saver.data.ok && saver.data.message && (
        <s-banner tone="critical" heading="Couldn't save icon">
          {saver.data.message}
        </s-banner>
      )}

      <s-section heading="Icon">
        <s-stack direction="block" gap="base">
          <s-text-field
            label="Name"
            details="Only visible in this app"
            placeholder="Tile"
            value={name}
            error={errors.name}
            onInput={(e) => setName(val(e))}
          />

          <s-drop-zone
            label={initial.url ? "Replace image" : "Image"}
            accept={ICON_MIME_TYPES.join(",")}
            error={fileError || errors.image}
            onInput={(e) => {
              const chosen = (e.currentTarget as unknown as { files: File[] }).files?.[0];
              if (!chosen) return;
              const problem = validateIconFile(chosen);
              setFileError(problem);
              setPicked(problem ? null : chosen);
            }}
          >
            <s-text color="subdued">
              PNG, JPG, WebP, GIF or SVG, up to 2 MB. Square images with a
              transparent background work best.
            </s-text>
          </s-drop-zone>

          {previewUrl && (
            <s-stack direction="inline" gap="base" alignItems="center">
              <div
                style={{
                  width: 72,
                  height: 72,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px solid #e1e3e5",
                  borderRadius: 8,
                  background:
                    "repeating-conic-gradient(#f1f2f4 0% 25%, #fff 0% 50%) 50% / 12px 12px",
                }}
              >
                <img
                  src={previewUrl}
                  alt=""
                  style={{ maxWidth: 56, maxHeight: 56, objectFit: "contain" }}
                />
              </div>
              <s-text color="subdued">
                {file ? `New image: ${file.name} (uploads when you save)` : "Current image"}
              </s-text>
            </s-stack>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Header values">
        <s-stack direction="block" gap="base">
          <s-text-area
            label="Show this icon for these headers"
            details="One per line (or comma-separated). Must match the header text in the product data, e.g. CERAMIC TILE. Upper/lower case doesn't matter."
            rows={6}
            value={headersText}
            error={errors.headers}
            onInput={(e) => setHeadersText(val(e))}
          />
          {clashes.length > 0 && !errors.headers && (
            <s-banner tone="warning">
              Already used by another icon:{" "}
              {clashes.map((h) => `${h} (${takenMap.get(h.trim().toLowerCase())})`).join(", ")}.
              Each header can only have one icon.
            </s-banner>
          )}
          {headerList.length > 0 && (
            <s-stack direction="inline" gap="small-200">
              {headerList.map((h) => (
                <s-badge key={h}>{h}</s-badge>
              ))}
            </s-stack>
          )}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Where it appears">
        <s-paragraph>
          On the product page the icon sits above the table, centered over the
          matching header. In vertical and mobile-stacked charts it sits to the
          left of the header.
        </s-paragraph>
        {hasCharts && (
          <s-paragraph>
            Open a chart and use its preview to check which headers get icons.
          </s-paragraph>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
