import "server-only";

import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import type { MediaType } from "@/lib/media";

/**
 * Listing and member images in Amazon S3: a private bucket (no public access) under `media/<id>`, read and
 * served only through the site's /media/<id> route, which checks the bytes and sets safe headers.
 *
 * On when MEDIA_S3_BUCKET is set (deploy/aws/public.env). Credentials come from the default AWS chain: the
 * Amplify app's SSR compute role in production (no keys stored), or MEDIA_S3_ACCESS_KEY_ID /
 * MEDIA_S3_SECRET_ACCESS_KEY when a host has no role (Amplify reserves the AWS_ prefix for its own variables).
 */
export interface S3Like { send(command: GetObjectCommand | PutObjectCommand): Promise<unknown> }

let client: S3Like | null = null;
let testClient: S3Like | null = null;

export const s3Bucket = () => process.env.MEDIA_S3_BUCKET?.trim() || null;
export const isS3Media = () => s3Bucket() !== null;
const key = (id: string) => `media/${id}`;

/** For tests: an in-memory stand-in for S3 (null restores the real client). */
export function setS3ClientForTests(fake: S3Like | null) { testClient = fake; }

function s3(): S3Like {
  if (testClient) return testClient;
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

/** The image's bytes, or null if the bucket has no such image. */
export async function getS3Image(id: string): Promise<ArrayBuffer | null> {
  try {
    const result = await s3().send(new GetObjectCommand({ Bucket: s3Bucket()!, Key: key(id) })) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
    if (!result.Body) return null;
    const bytes = await result.Body.transformToByteArray();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  } catch (error) {
    if (error instanceof NoSuchKey || (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)) return null;
    if (error && typeof error === "object" && (error as { name?: string }).name === "NoSuchKey") return null;
    throw error;
  }
}
