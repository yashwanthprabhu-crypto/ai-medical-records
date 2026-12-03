import { open } from 'node:fs/promises';

export type DetectedFileType = {
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  extension: '.pdf' | '.png' | '.jpg';
  label: string;
};

const PDF: DetectedFileType = { mimeType: 'application/pdf', extension: '.pdf', label: 'PDF document' };
const PNG: DetectedFileType = { mimeType: 'image/png', extension: '.png', label: 'Image upload' };
const JPEG: DetectedFileType = { mimeType: 'image/jpeg', extension: '.jpg', label: 'Image upload' };

/** Filename extension -> the only content type it may contain. */
export const EXTENSION_ALLOWLIST: Readonly<Record<string, DetectedFileType['mimeType']>> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

export const MIME_ALLOWLIST: ReadonlySet<string> = new Set(['application/pdf', 'image/png', 'image/jpeg']);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND_TRAILER = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const HEAD_BYTES = 64;
const TAIL_BYTES = 1024;

/**
 * Identifies a file purely from its bytes. Checks both the leading signature
 * and the format's end marker so truncated or polyglot-prefixed files are
 * rejected. Returns null for anything that is not a well-formed PDF, PNG or JPEG.
 */
export function detectFileType(head: Buffer, tail: Buffer): DetectedFileType | null {
  if (head.length >= 8 && /^%PDF-[12]\.\d/.test(head.subarray(0, 8).toString('latin1'))) {
    return tail.toString('latin1').includes('%%EOF') ? PDF : null;
  }

  if (
    head.length >= 16 &&
    head.subarray(0, 8).equals(PNG_SIGNATURE) &&
    head.subarray(12, 16).toString('latin1') === 'IHDR'
  ) {
    return tail.length >= 12 && tail.subarray(tail.length - 12).equals(PNG_IEND_TRAILER) ? PNG : null;
  }

  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    for (let index = tail.length - 2; index >= 0; index -= 1) {
      if (tail[index] === 0xff && tail[index + 1] === 0xd9) return JPEG;
    }
    return null;
  }

  return null;
}

export async function detectFileTypeAtPath(path: string, size: number): Promise<DetectedFileType | null> {
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(Math.min(HEAD_BYTES, size));
    await handle.read(head, 0, head.length, 0);
    const tailLength = Math.min(TAIL_BYTES, size);
    const tail = Buffer.alloc(tailLength);
    await handle.read(tail, 0, tailLength, size - tailLength);
    return detectFileType(head, tail);
  } finally {
    await handle.close();
  }
}
