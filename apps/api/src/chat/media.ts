// Chat image uploads on S3-compatible storage (the one thing SurrealDB isn't).
//
// The browser asks for a presigned PUT URL, uploads the image straight to the
// bucket, then sends a message whose `attachments` carry the resulting public
// URL. The server never proxies the bytes. Images only — enforced here by the
// content-type, and the composer should offer nothing else besides.
import { Elysia, t } from "elysia";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { badRequest, HttpError, serviceUnavailable } from "../errors";
import { s3Env } from "../env";
import { currentUser } from "./context";

export const IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

const UPLOAD_TTL_SECONDS = 300;

let cached: { fingerprint: string; client: S3Client } | null = null;

function s3(): S3Client {
  const cfg = s3Env();
  if (!cfg) throw serviceUnavailable("Image uploads aren't configured on this server.");
  const fingerprint = `${cfg.endpoint ?? ""}|${cfg.region}|${cfg.accessKeyId}`;
  if (cached?.fingerprint !== fingerprint) {
    cached = {
      fingerprint,
      client: new S3Client({
        region: cfg.region,
        endpoint: cfg.endpoint,
        forcePathStyle: cfg.forcePathStyle,
        credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      }),
    };
  }
  return cached.client;
}

export async function presignUpload(
  contentType: string,
  ext: string,
): Promise<{ uploadUrl: string; publicUrl: string; key: string }> {
  const cfg = s3Env();
  if (!cfg) throw serviceUnavailable("Image uploads aren't configured on this server.");
  if (!(IMAGE_MIME_TYPES as readonly string[]).includes(contentType))
    throw badRequest("Only images can be shared here.");

  const key = `chat/${crypto.randomUUID()}.${ext}`;
  const uploadUrl = await getSignedUrl(
    s3(),
    new PutObjectCommand({ Bucket: cfg.bucket, Key: key, ContentType: contentType }),
    { expiresIn: UPLOAD_TTL_SECONDS },
  );
  const publicUrl = `${cfg.publicUrl.replace(/\/$/, "")}/${key}`;
  return { uploadUrl, publicUrl, key };
}

const guard = <T>(fn: () => Promise<T>): Promise<T> =>
  fn().catch((e) => {
    if (e instanceof HttpError) throw e;
    console.error("chat/media:", e);
    throw serviceUnavailable("Image uploads aren't available right now.");
  });

export const chatMediaRoutes = new Elysia({ prefix: "/chat" }).post(
  "/upload",
  async ({ cookie, body }) => {
    await currentUser(cookie); // signed-in only; keys are random and unguessable
    return guard(() => presignUpload(body.contentType, body.ext));
  },
  {
    body: t.Object({
      contentType: t.String({ maxLength: 40 }),
      ext: t.String({ pattern: "^[a-z0-9]{1,5}$" }),
    }),
  },
);
