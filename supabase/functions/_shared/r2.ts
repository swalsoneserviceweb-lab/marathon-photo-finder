import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "npm:@aws-sdk/client-s3@3.750.0";

const accountId = Deno.env.get("R2_ACCOUNT_ID")!;
const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID")!;
const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY")!;
const bucket = Deno.env.get("R2_BUCKET_NAME") || "stridesnap-photos";

if (!accountId || !accessKeyId || !secretAccessKey) {
  throw new Error("R2 is not configured. Check the R2_* Supabase Edge Function secrets.");
}

export const r2 = new S3Client({
  region: "auto",
  endpoint: Deno.env.get("R2_ENDPOINT") || `https://${accountId}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId, secretAccessKey },
  // R2/S3 checksum handling can produce a signed 32-bit CRC value;
  // only calculate/validate checksums when the operation explicitly requires it.
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

export async function putPhoto(key: string, body: Uint8Array, contentType: string) {
  await r2.send(new PutObjectCommand({
    Bucket: bucket, Key: key, Body: body, ContentType: contentType,
    CacheControl: "public, max-age=31536000, immutable",
  }));
}
export async function getPhoto(key: string) {
  return await r2.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
}
export async function deletePhotoObject(key: string) {
  await r2.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
