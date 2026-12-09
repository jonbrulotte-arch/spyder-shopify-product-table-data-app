import { gql, loadAppJson, saveAppJson, type Admin } from "./charts.server";
import { ICONS_KEY, parseIconStore, type IconStore } from "./icons";

export async function loadIconStore(
  admin: Admin,
): Promise<{ store: IconStore; installationId: string }> {
  const { value, installationId } = await loadAppJson(admin, ICONS_KEY);
  return { store: parseIconStore(value), installationId };
}

export async function saveIconStore(
  admin: Admin,
  installationId: string,
  store: IconStore,
): Promise<void> {
  await saveAppJson(admin, installationId, ICONS_KEY, store);
}

interface UserError {
  field?: string[] | null;
  message: string;
}

function throwIfErrors(errors: UserError[] | undefined, step: string) {
  if (errors?.length) {
    throw new Error(`${step}: ${errors.map((e) => e.message).join("; ")}`);
  }
}

/**
 * Uploads an image to Shopify Files and returns its GID and public CDN URL.
 * Flow: stagedUploadsCreate → POST bytes to the staged target → fileCreate →
 * wait until Shopify has processed the file and exposes its URL.
 */
export async function uploadIconFile(
  admin: Admin,
  file: File,
): Promise<{ fileId: string; url: string }> {
  const isSvg = file.type === "image/svg+xml";

  const staged = await gql<{
    stagedUploadsCreate: {
      stagedTargets: {
        url: string | null;
        resourceUrl: string | null;
        parameters: { name: string; value: string }[];
      }[];
      userErrors: UserError[];
    };
  }>(
    admin,
    `#graphql
    mutation IconStagedUpload($input: [StagedUploadInput!]!) {
      stagedUploadsCreate(input: $input) {
        stagedTargets { url resourceUrl parameters { name value } }
        userErrors { field message }
      }
    }`,
    {
      input: [
        {
          filename: file.name,
          mimeType: file.type,
          // SVGs aren't accepted as IMAGE media; Shopify stores them as generic files.
          resource: isSvg ? "FILE" : "IMAGE",
          httpMethod: "POST",
          fileSize: String(file.size),
        },
      ],
    },
  );
  throwIfErrors(staged.stagedUploadsCreate.userErrors, "Upload setup failed");
  const target = staged.stagedUploadsCreate.stagedTargets[0];
  if (!target?.url || !target.resourceUrl) {
    throw new Error("Upload setup failed: no upload target returned");
  }

  const form = new FormData();
  for (const p of target.parameters) form.append(p.name, p.value);
  form.append("file", file, file.name);
  const uploadRes = await fetch(target.url, { method: "POST", body: form });
  if (!uploadRes.ok) {
    throw new Error(`Upload failed (${uploadRes.status})`);
  }

  const created = await gql<{
    fileCreate: { files: { id: string }[]; userErrors: UserError[] };
  }>(
    admin,
    `#graphql
    mutation IconFileCreate($files: [FileCreateInput!]!) {
      fileCreate(files: $files) {
        files { id }
        userErrors { field message }
      }
    }`,
    {
      files: [
        {
          originalSource: target.resourceUrl,
          contentType: isSvg ? "FILE" : "IMAGE",
          filename: file.name,
        },
      ],
    },
  );
  throwIfErrors(created.fileCreate.userErrors, "Saving the file failed");
  const fileId = created.fileCreate.files[0]?.id;
  if (!fileId) throw new Error("Saving the file failed: no file returned");

  // Shopify processes uploads asynchronously; the URL appears when it's READY.
  for (let attempt = 0; attempt < 20; attempt++) {
    const data = await gql<{
      node: {
        fileStatus?: string;
        image?: { url: string } | null;
        url?: string | null;
      } | null;
    }>(
      admin,
      `#graphql
      query IconFileStatus($id: ID!) {
        node(id: $id) {
          ... on MediaImage { fileStatus image { url } }
          ... on GenericFile { fileStatus url }
        }
      }`,
      { id: fileId },
    );
    const node = data.node;
    if (node?.fileStatus === "FAILED") {
      throw new Error("Shopify couldn't process this image. Try another file.");
    }
    const url = node?.image?.url || node?.url;
    if (node?.fileStatus === "READY" && url) return { fileId, url };
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error(
    "Shopify is still processing the image. Wait a moment, then save again.",
  );
}

/** Removes a file this app uploaded. Failures are ignored (file may already be gone). */
export async function deleteShopifyFile(admin: Admin, fileId: string) {
  if (!fileId) return;
  try {
    await gql(
      admin,
      `#graphql
      mutation IconFileDelete($fileIds: [ID!]!) {
        fileDelete(fileIds: $fileIds) { deletedFileIds userErrors { message } }
      }`,
      { fileIds: [fileId] },
    );
  } catch (err) {
    console.warn("Could not delete icon file", fileId, err);
  }
}
