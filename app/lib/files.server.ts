/**
 * Shopify Files uploads, shared by icons, the PDF logo and chart PDFs.
 * Flow: stagedUploadsCreate → POST bytes to the staged target → fileCreate
 * (or fileUpdate to replace a file in place) → wait until Shopify has
 * processed the file and exposes its URL.
 */
import { gql, type Admin } from "./charts.server";

interface UserError {
  field?: string[] | null;
  message: string;
}

function throwIfErrors(errors: UserError[] | undefined, step: string) {
  if (errors?.length) {
    throw new Error(`${step}: ${errors.map((e) => e.message).join("; ")}`);
  }
}

/** IMAGE files become MediaImages (resizable, convertible); everything else is a GenericFile. */
const kindOf = (mimeType: string): "IMAGE" | "FILE" =>
  mimeType.startsWith("image/") && mimeType !== "image/svg+xml" ? "IMAGE" : "FILE";

export interface UploadedFile {
  fileId: string;
  url: string;
  /** PNG rendition (images only), for embedding in PDFs. */
  pngUrl?: string;
}

async function stage(admin: Admin, file: Blob, filename: string): Promise<string> {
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
    mutation FileStagedUpload($input: [StagedUploadInput!]!) {
      stagedUploadsCreate(input: $input) {
        stagedTargets { url resourceUrl parameters { name value } }
        userErrors { field message }
      }
    }`,
    {
      input: [
        {
          filename,
          mimeType: file.type,
          resource: kindOf(file.type),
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
  form.append("file", file, filename);
  const res = await fetch(target.url, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  return target.resourceUrl;
}

async function fileState(admin: Admin, id: string) {
  const data = await gql<{
    node: {
      fileStatus?: string;
      image?: { url: string; pngUrl: string } | null;
      url?: string | null;
    } | null;
  }>(
    admin,
    `#graphql
    query FileStatus($id: ID!) {
      node(id: $id) {
        ... on MediaImage {
          fileStatus
          image {
            url
            pngUrl: url(transform: { preferredContentType: PNG, maxWidth: 1200, maxHeight: 1200 })
          }
        }
        ... on GenericFile { fileStatus url }
      }
    }`,
    { id },
  );
  const n = data.node;
  return {
    status: n?.fileStatus ?? "",
    url: n?.image?.url || n?.url || "",
    pngUrl: n?.image?.pngUrl,
  };
}

/** Waits for Shopify to finish processing. With `previousUrl`, also waits for the URL to change. */
async function waitForFile(admin: Admin, fileId: string, previousUrl?: string): Promise<UploadedFile> {
  let last: Awaited<ReturnType<typeof fileState>> | null = null;
  // A replaced file may keep its URL, so don't wait as long for it to change.
  const attempts = previousUrl ? 8 : 20;
  for (let attempt = 0; attempt < attempts; attempt++) {
    last = await fileState(admin, fileId);
    if (last.status === "FAILED") throw new Error("Shopify couldn't process this file.");
    if (last.status === "READY" && last.url && last.url !== previousUrl) {
      return { fileId, url: last.url, pngUrl: last.pngUrl };
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  // Replaced in place but the URL didn't change: same file, new content.
  if (previousUrl && last?.status === "READY" && last.url) {
    return { fileId, url: last.url, pngUrl: last.pngUrl };
  }
  throw new Error("Shopify is still processing the file. Wait a moment, then try again.");
}

/** Uploads a new file to Shopify Files. */
export async function uploadFile(
  admin: Admin,
  file: Blob,
  filename: string,
  alt = "",
): Promise<UploadedFile> {
  const source = await stage(admin, file, filename);
  const created = await gql<{ fileCreate: { files: { id: string }[]; userErrors: UserError[] } }>(
    admin,
    `#graphql
    mutation FileCreate($files: [FileCreateInput!]!) {
      fileCreate(files: $files) {
        files { id }
        userErrors { field message }
      }
    }`,
    { files: [{ originalSource: source, contentType: kindOf(file.type), filename, alt }] },
  );
  throwIfErrors(created.fileCreate.userErrors, "Saving the file failed");
  const fileId = created.fileCreate.files[0]?.id;
  if (!fileId) throw new Error("Saving the file failed: no file returned");
  return waitForFile(admin, fileId);
}

/**
 * Replaces a file's content, keeping its ID (and normally its URL, so links
 * to it keep working). Falls back to a new file if the old one is gone.
 */
export async function replaceFile(
  admin: Admin,
  fileId: string | undefined,
  previousUrl: string | undefined,
  file: Blob,
  filename: string,
  alt = "",
): Promise<UploadedFile> {
  if (!fileId) return uploadFile(admin, file, filename, alt);
  const source = await stage(admin, file, filename);
  const updated = await gql<{ fileUpdate: { files: { id: string }[] | null; userErrors: UserError[] } }>(
    admin,
    `#graphql
    mutation FileReplace($files: [FileUpdateInput!]!) {
      fileUpdate(files: $files) {
        files { id }
        userErrors { field message }
      }
    }`,
    { files: [{ id: fileId, originalSource: source, alt }] },
  );
  if (updated.fileUpdate.userErrors.length || !updated.fileUpdate.files?.length) {
    return uploadFile(admin, file, filename, alt);
  }
  return waitForFile(admin, fileId, previousUrl);
}

/** Removes a file this app uploaded. Failures are ignored (file may already be gone). */
export async function deleteShopifyFile(admin: Admin, fileId: string) {
  if (!fileId) return;
  try {
    await gql(
      admin,
      `#graphql
      mutation FileDelete($fileIds: [ID!]!) {
        fileDelete(fileIds: $fileIds) { deletedFileIds userErrors { message } }
      }`,
      { fileIds: [fileId] },
    );
  } catch (err) {
    console.warn("Could not delete file", fileId, err);
  }
}
