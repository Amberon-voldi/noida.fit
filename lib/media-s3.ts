import "server-only";

import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, NoSuchKey, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { HttpError } from "@/lib/http";
import { AUDIO_MAX_BYTES, MEDIA_MAX_BYTES, type MediaType } from "@/lib/media";

/**
 * Listing and member images in Amazon S3: a private bucket (no public access) under `media/<id>`, read and
 * served only through the site's /media/<id> route, which checks the bytes and sets safe headers.
 *
 * On when MEDIA_S3_BUCKET is set (deploy/aws/public.env). Credentials come from the default AWS chain: the
 * Amplify app's SSR compute role in production (no keys stored), or MEDIA_S3_ACCESS_KEY_ID /
 * MEDIA_S3_SECRET_ACCESS_KEY when a host has no role (Amplify reserves the AWS_ prefix for its own variables).
 */
export interface S3Like { send(command: GetObjectCommand | PutObjectCommand | ListObjectsV2Command | DeleteObjectCommand): Promise<unknown> }

let client: S3Client | null = null;
let testClient: S3Like | null = null;
let testPresign: typeof createPresignedPost | null = null;

export const s3Bucket = () => process.env.MEDIA_S3_BUCKET?.trim() || null;
export const isS3Media = () => s3Bucket() !== null;
const key = (id: string) => `media/${id}`;

/** For tests: an in-memory stand-in for S3 (null restores the real client). */
export function setS3ClientForTests(fake: S3Like | null, presign: typeof createPresignedPost | null = null) { testClient = fake; testPresign = presign; }

function s3(): S3Like { return testClient ?? realClient(); }
function realClient(): S3Client {
  if (!client) {
    const accessKeyId = process.env.MEDIA_S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.MEDIA_S3_SECRET_ACCESS_KEY?.trim();
    client = new S3Client({
      region: process.env.MEDIA_S3_REGION?.trim() || "ap-south-1",
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    });
  }
  return client;
}

export async function putS3Image(id: string, bytes: Uint8Array, type: MediaType): Promise<void> {
  await s3().send(new PutObjectCommand({
    Bucket: s3Bucket()!, Key: key(id), Body: bytes, ContentType: type,
    // IDs are never reused, so a stored image never changes.
    CacheControl: "public, max-age=31536000, immutable",
  }));
}

/** Every image ID already under media/ (the move from Appwrite skips these). One request per 1,000 objects. */
export async function listS3MediaIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  let token: string | undefined;
  do {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: s3Bucket()!, Prefix: "media/", ContinuationToken: token })) as {
      Contents?: { Key?: string }[]; IsTruncated?: boolean; NextContinuationToken?: string;
    };
    for (const item of page.Contents ?? []) if (item.Key?.startsWith("media/")) ids.add(item.Key.slice("media/".length));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return ids;
}

// ---- Private objects ----
// Members' moments (photos and voice notes) live under private/, never under media/: they are not /media files and
// are only ever served through routes that check who may see them.

const privateKey = (name: string) => `private/${name}`;

export async function putS3Private(name: string, bytes: Uint8Array, type: string): Promise<void> {
  await s3().send(new PutObjectCommand({ Bucket: s3Bucket()!, Key: privateKey(name), Body: bytes, ContentType: type, CacheControl: "private, max-age=86400" }));
}
export const getS3Private = (name: string) => getS3Object(privateKey(name));
export async function deleteS3Private(name: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: s3Bucket()!, Key: privateKey(name) })).catch(() => undefined);
}

// ---- Tournament ID photos ----
// Kept under media/ids/, beside the site's images, because the hosting role may write there. They are still private:
// /media/<id> only serves names without a slash (isMediaFileId), so no public address reaches them. Only the admin
// route reads them.

const idPhotoKey = (name: string) => `media/ids/${name}`;

export async function putS3IdPhoto(name: string, bytes: Uint8Array, type: string): Promise<void> {
  await s3().send(new PutObjectCommand({ Bucket: s3Bucket()!, Key: idPhotoKey(name), Body: bytes, ContentType: type, CacheControl: "private, no-store" }));
}
export const getS3IdPhoto = (name: string) => getS3Object(idPhotoKey(name));
/** Removes the photo, and throws if it couldn't. If the role may not delete, the photo is overwritten with nothing. */
export async function deleteS3IdPhoto(name: string): Promise<void> {
  const target = { Bucket: s3Bucket()!, Key: idPhotoKey(name) };
  try { await s3().send(new DeleteObjectCommand(target)); } catch { await s3().send(new PutObjectCommand({ ...target, Body: new Uint8Array(0) })); }
}

/** The image's bytes, or null if the bucket has no such image. */
export const getS3Image = (id: string) => getS3Object(key(id));

async function getS3Object(objectKey: string): Promise<ArrayBuffer | null> {
  try {
    const result = await s3().send(new GetObjectCommand({ Bucket: s3Bucket()!, Key: objectKey })) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
    if (!result.Body) return null;
    const bytes = await result.Body.transformToByteArray();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  } catch (error) {
    if (error instanceof NoSuchKey || (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)) return null;
    if (error && typeof error === "object" && (error as { name?: string }).name === "NoSuchKey") return null;
    throw error;
  }
}

// ---- Direct uploads ----
// The app uploads a photo straight to S3 with a short-lived signed form, then names it to the endpoint that uses it.
// Large phone photos never pass through the site's servers (Amplify refuses request bodies over ~4.5 MB). Staged
// objects live under uploads/<member>/<id>, so a member can only ever use their own; a bucket lifecycle rule
// deletes them after a day. The bytes are checked like any other upload before they become /media.

const STAGED_ID = /^[a-f0-9]{24}$/;
const stagedKey = (ownerId: string, id: string) => `uploads/${ownerId}/${id}`;

export interface StagedUpload { upload: string; url: string; fields: Record<string, string>; maxBytes: number }

/** `kind` audio: a voice note (m4a), up to AUDIO_MAX_BYTES. Everything else is a photo. */
export async function createStagedUpload(ownerId: string, kind: "image" | "audio" = "image"): Promise<StagedUpload> {
  if (!isS3Media()) throw new HttpError(503, "DIRECT_UPLOAD_OFF", "Direct uploads are not available");
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const id = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const presign = testPresign ?? createPresignedPost;
  const { url, fields } = await presign(realClientOrStub(), {
    Bucket: s3Bucket()!, Key: stagedKey(ownerId, id), Expires: 600,
    Conditions: [["content-length-range", 1, kind === "audio" ? AUDIO_MAX_BYTES : MEDIA_MAX_BYTES], ["starts-with", "$Content-Type", kind === "audio" ? "audio/" : "image/"]],
  });
  return { upload: id, url, fields, maxBytes: kind === "audio" ? AUDIO_MAX_BYTES : MEDIA_MAX_BYTES };
}
// Tests stub the presigner, so they never build a real client.
const realClientOrStub = () => (testPresign ? ({} as S3Client) : realClient());

/** A photo this member staged, as a Blob for the usual checks. 400 if it's missing, expired or not theirs. */
export async function readStagedUpload(ownerId: string, id: unknown): Promise<Blob> {
  if (typeof id !== "string" || !STAGED_ID.test(id)) throw new HttpError(400, "INVALID_INPUT", "That upload isn’t valid");
  const bytes = await getS3Object(stagedKey(ownerId, id)).catch(() => null);
  if (!bytes) throw new HttpError(400, "UPLOAD_MISSING", "That upload has expired. Choose the photo again.");
  return new Blob([bytes]);
}
