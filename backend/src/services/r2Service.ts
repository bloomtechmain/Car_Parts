import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import sharp from 'sharp';

/**
 * Safe image storage (F-03 / F-05 / E-06):
 *  - the real type is detected from the file's bytes (sharp), never from the client's MIME type or filename
 *  - every image is decoded and re-encoded to WebP: this removes EXIF/GPS/camera metadata and any
 *    script/HTML payload hidden in the file (polyglots)
 *  - the stored name is random and always ends in .webp
 *  - files are NOT public: they are served by an authenticated route (see routes/files.ts)
 */

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const BACKEND_URL = process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 3001}`;
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'heif', 'avif', 'tiff']);

export class UnsupportedImageError extends Error {
  status = 400;
  constructor() {
    super('Please upload a JPG, PNG or WebP image.');
  }
}

export async function uploadFile(buffer: Buffer): Promise<string> {
  let format: string | undefined;
  try {
    format = (await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata()).format;
  } catch {
    throw new UnsupportedImageError();
  }
  if (!format || !ALLOWED_FORMATS.has(format)) throw new UnsupportedImageError();

  let clean: Buffer;
  try {
    clean = await sharp(buffer, { limitInputPixels: 40_000_000, animated: false })
      .rotate() // apply EXIF orientation before the metadata is dropped
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 }) // sharp does not copy metadata unless asked → EXIF/GPS removed
      .toBuffer();
  } catch {
    throw new UnsupportedImageError();
  }

  const filename = `${crypto.randomUUID()}.webp`;
  const repliesDir = path.join(UPLOAD_DIR, 'replies');
  await fs.mkdir(repliesDir, { recursive: true });
  await fs.writeFile(path.join(repliesDir, filename), clean, { mode: 0o640 });

  return `${BACKEND_URL}/api/files/replies/${filename}`;
}

/** Only names we generate (uuid + image extension) are ever served — blocks path traversal. */
export const SAFE_FILE_NAME = /^[0-9a-f-]{36}\.(webp|jpe?g|png)$/i;

export function replyFilePath(name: string): string {
  return path.resolve(UPLOAD_DIR, 'replies', name);
}
