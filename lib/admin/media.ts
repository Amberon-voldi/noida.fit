import "server-only";

import { ID, Permission, Query, Role, Storage, type Models } from "node-appwrite";
import { requireMediaBucketId } from "@/lib/appwrite/config";
import { getAdminClient } from "@/lib/appwrite/server";
import { HttpError } from "@/lib/http";
import { isMediaFileId, MEDIA_MAX_BYTES, MEDIA_TYPES, mediaPath, sniffImageType, type MediaType } from "@/lib/media";
import { getS3Image, isS3Media, listS3MediaIds, putS3Image, s3Bucket } from "@/lib/media-s3";
import { runAdminMutation } from "./audit";
import { assertAdmin, type AdminActor } from "./auth";

const PUBLIC_READ = Permission.read(Role.any());
const extensions: Record<MediaType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };

function backend(error: unknown): { code: number; type: string } {
  const value = error && typeof error === "object" ? error as { code?: unknown; type?: unknown } : {};
  return { code: typeof value.code === "number" ? value.code : 0, type: typeof value.type === "string" ? value.type : "" };
}

function bucket(): string {
  if (isS3Media()) return s3Bucket()!;
  try { return requireMediaBucketId(); } catch {
    throw new HttpError(503, "MEDIA_NOT_CONFIGURED", "Image uploads are not configured. Set NEXT_PUBLIC_APPWRITE_BUCKET_MEDIA to the Appwrite Storage bucket ID.");
  }
}

interface UploadedMedia { id: string; path: string; type: MediaType; size: number }

/** A supported image within the size limit, recognised by its bytes rather than its name or declared type. */
async function readImage(file: unknown): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: MediaType }> {
  if (!(file instanceof Blob) || file.size === 0) throw new HttpError(400, "MEDIA_REQUIRED", "Choose an image file to upload");
  if (file.size > MEDIA_MAX_BYTES) throw new HttpError(413, "MEDIA_TOO_LARGE", "Images must be 5 MB or smaller");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type) throw new HttpError(415, "MEDIA_TYPE_UNSUPPORTED", "Upload a JPEG, PNG, WebP, GIF or AVIF image");
  return { bytes, type };
}

async function storeImage(bucketId: string, id: string, { bytes, type }: { bytes: Uint8Array<ArrayBuffer>; type: MediaType }): Promise<UploadedMedia> {
  if (isS3Media()) {
    try { await putS3Image(id, bytes, type); } catch (error) {
      console.error("[media] S3 upload failed", { id, error: error instanceof Error ? error.name : "unknown" });
      throw new HttpError(503, "MEDIA_UPLOAD_FAILED", "The image could not be uploaded. Try again.");
    }
    return { id, path: mediaPath(id), type, size: bytes.length };
  }
  // The stored name is generated: the uploader's file name never reaches storage or logs.
  const upload = new File([bytes], `listing-${id}.${extensions[type]}`, { type });
  const storage = new Storage(getAdminClient());
  try {
    await storage.createFile({ bucketId, fileId: id, file: upload, permissions: [PUBLIC_READ] });
  } catch (error) {
    const { code, type: kind } = backend(error);
    if (kind === "storage_bucket_not_found") throw new HttpError(503, "MEDIA_NOT_CONFIGURED", `The Appwrite Storage bucket "${bucketId}" was not found`);
    if (kind === "storage_file_type_unsupported") throw new HttpError(415, "MEDIA_TYPE_UNSUPPORTED", "The storage bucket does not allow this image type. Allow it in the bucket settings or upload another format.");
    if (kind === "storage_invalid_file_size") throw new HttpError(413, "MEDIA_TOO_LARGE", "The storage bucket's size limit rejected this image");
    if (code === 401 || kind === "general_unauthorized_scope") throw new HttpError(503, "MEDIA_NOT_CONFIGURED", "The server API key cannot write files. Give it the files.read and files.write scopes.");
    throw new HttpError(503, "MEDIA_UPLOAD_FAILED", "The image could not be uploaded. Try again.");
  }
  return { id, path: mediaPath(id), type, size: bytes.length };
}

/** Store one validated image as publicly readable and return its site path. Audited like other admin writes. */
export async function uploadAdminMedia(user: AdminActor, file: unknown, reason: string): Promise<UploadedMedia> {
  assertAdmin(user);
  const image = await readImage(file);
  const bucketId = bucket();
  const id = ID.unique();
  return runAdminMutation(user, "media.upload", `media:${id}`, reason, () => storeImage(bucketId, id, image));
}

/** The same public listing image, for a caller that has already authorized the uploader (an organizer's
 * event banner). Not an admin action, so not in the admin audit log. */
export async function uploadListingImage(file: unknown): Promise<UploadedMedia> {
  const image = await readImage(file);
  return storeImage(bucket(), ID.unique(), image);
}

/**
 * Bytes for /media/<id>. With S3 on (MEDIA_S3_BUCKET), from the S3 bucket, falling back to Appwrite for images
 * uploaded before the move. Only allowed images within the size limit are served; anything else is a 404.
 */
export async function readPublicMedia(id: string): Promise<{ bytes: ArrayBuffer; type: MediaType } | null> {
  if (!isMediaFileId(id)) return null;
  if (isS3Media()) {
    // An S3 failure (not just "absent") falls back to Appwrite too, so a misconfigured bucket never blanks every image.
    const bytes = await getS3Image(id).catch(error => { console.error("[media] S3 read failed", { id, error: error instanceof Error ? error.name : "unknown" }); return null; });
    if (bytes) {
      const type = bytes.byteLength <= MEDIA_MAX_BYTES ? sniffImageType(new Uint8Array(bytes.slice(0, 16))) : null;
      return type ? { bytes, type } : null;
    }
    // Not in S3 yet: an image from before the move. Serve it from Appwrite and copy it across, so each old image
    // moves the first time it's viewed.
    if (!process.env.NEXT_PUBLIC_APPWRITE_BUCKET_MEDIA?.trim()) return null;
    const legacy = await readAppwriteMedia(id);
    if (legacy) await putS3Image(id, new Uint8Array(legacy.bytes), legacy.type).catch(() => undefined);
    return legacy;
  }
  return readAppwriteMedia(id);
}

/** An image from the Appwrite bucket (where images lived before S3), if it was uploaded as a public image. */
async function readAppwriteMedia(id: string): Promise<{ bytes: ArrayBuffer; type: MediaType } | null> {
  const bucketId = requireMediaBucketId();
  const storage = new Storage(getAdminClient());
  try {
    const file = await storage.getFile({ bucketId, fileId: id });
    if (!servable(file)) return null;
    const bytes = await storage.getFileView({ bucketId, fileId: id });
    const type = sniffImageType(new Uint8Array(bytes.slice(0, 16)));
    return type ? { bytes, type } : null;
  } catch (error) {
    if (backend(error).code === 404) return null;
    throw error;
  }
}

/** What /media would serve from Appwrite: a public image of an allowed type within the size limit. */
function servable(file: Pick<Models.File, "$id" | "$permissions" | "mimeType" | "sizeOriginal">): boolean {
  return isMediaFileId(file.$id) && file.$permissions.includes(PUBLIC_READ) && (MEDIA_TYPES as readonly string[]).includes(file.mimeType) && file.sizeOriginal <= MEDIA_MAX_BYTES;
}

export interface MediaMove { mediaCopied: number; mediaFailed: number; mediaRemaining: boolean }

/**
 * For the scheduler: copies up to `limit` old images from the Appwrite bucket to S3 (media/<same id>), so they no
 * longer wait for a first view. Keeps no state: whatever S3 already holds is skipped, so a re-run carries on where
 * the last stopped, and once every servable image is in S3 a run copies nothing. An image that fails to copy is
 * counted, not retried in the same run, and never holds `mediaRemaining` true on its own.
 */
export async function moveAppwriteMediaToS3(limit = 40, budgetMs = 20_000): Promise<MediaMove | null> {
  const bucketId = process.env.NEXT_PUBLIC_APPWRITE_BUCKET_MEDIA?.trim();
  if (!isS3Media() || !bucketId) return null;
  const deadline = Date.now() + budgetMs;
  const inS3 = await listS3MediaIds();
  const storage = new Storage(getAdminClient());
  const result: MediaMove = { mediaCopied: 0, mediaFailed: 0, mediaRemaining: false };
  let cursor: string | undefined;
  for (;;) {
    const page = await storage.listFiles({ bucketId, queries: [Query.limit(100), ...(cursor ? [Query.cursorAfter(cursor)] : [])] });
    for (const file of page.files) {
      if (inS3.has(file.$id) || !servable(file)) continue;
      if (result.mediaCopied + result.mediaFailed >= limit || Date.now() > deadline) { result.mediaRemaining = true; return result; }
      try {
        const bytes = await storage.getFileView({ bucketId, fileId: file.$id });
        const type = sniffImageType(new Uint8Array(bytes.slice(0, 16)));
        // Bytes that aren't really an image are never served, so there is nothing to move.
        if (!type) continue;
        await putS3Image(file.$id, new Uint8Array(bytes), type);
        result.mediaCopied += 1;
      } catch (error) {
        console.error("[media] Move to S3 failed", { id: file.$id, error: error instanceof Error ? error.name : "unknown" });
        result.mediaFailed += 1;
      }
    }
    if (page.files.length < 100) return result;
    cursor = page.files[page.files.length - 1].$id;
  }
}
