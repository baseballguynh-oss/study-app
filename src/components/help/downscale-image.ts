/** A drawing surface: just what downscaling needs, so tests can supply a fake. */
export type CanvasLike = {
  draw(image: ImageBitmap, width: number, height: number): void;
  toBlob(type: string, quality: number): Promise<Blob | null>;
};

export type DownscaleOptions = {
  maxEdge?: number;
  maxBytes?: number;
  /** Defaults to the browser's createImageBitmap. */
  createImageBitmap?: (file: Blob) => Promise<ImageBitmap>;
  /** Defaults to an HTML canvas. */
  createCanvas?: (width: number, height: number) => CanvasLike;
};

const MAX_EDGE = 2000;
const MAX_BYTES = 4 * 1024 * 1024;
const START_QUALITY = 85; // percent
const QUALITY_STEP = 10;
const MIN_QUALITY = 15;

function htmlCanvas(width: number, height: number): CanvasLike {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return {
    draw(image, w, h) {
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(image, 0, 0, w, h);
    },
    toBlob: (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality)),
  };
}

const jpegName = (name: string) => `${name.replace(/\.[^./]*$/, "") || "photo"}.jpg`;

/**
 * Shrinks a photo so it fits the upload limits: a long edge of at most 2000 px and at most 4 MB, as JPEG. PDFs, files
 * that are already small enough, and anything the browser cannot decode (the server then judges the type) are
 * returned unchanged. The JPEG quality starts at 0.85 and steps down by 0.1 until the file fits.
 */
export async function downscaleImage(file: File, opts: DownscaleOptions = {}): Promise<File> {
  const maxEdge = opts.maxEdge ?? MAX_EDGE;
  const maxBytes = opts.maxBytes ?? MAX_BYTES;
  if (file.type === "application/pdf" || !file.type.startsWith("image/")) return file;
  const decode = opts.createImageBitmap ?? (typeof createImageBitmap === "function" ? createImageBitmap : undefined);
  if (!decode) return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await decode(file);
  } catch {
    return file;
  }
  try {
    const longEdge = Math.max(bitmap.width, bitmap.height);
    if (file.size <= maxBytes && longEdge <= maxEdge) return file;

    const scale = Math.min(1, maxEdge / longEdge);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = (opts.createCanvas ?? htmlCanvas)(width, height);
    canvas.draw(bitmap, width, height);

    let blob: Blob | null = null;
    for (let q = START_QUALITY; q >= MIN_QUALITY; q -= QUALITY_STEP) {
      blob = await canvas.toBlob("image/jpeg", q / 100);
      if (!blob || blob.size <= maxBytes) break;
    }
    // Still too big at the lowest quality: send it anyway and let the server's size message explain.
    if (!blob) return file;
    return new File([blob], jpegName(file.name), { type: "image/jpeg" });
  } catch {
    return file;
  } finally {
    bitmap.close();
  }
}
