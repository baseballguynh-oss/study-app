import { expect, test, vi } from "vitest";
import { downscaleImage, type CanvasLike } from "./downscale-image";

const MB = 1024 * 1024;

function fileOf(size: number, type: string, name = "photo.jpg"): File {
  return new File([new Uint8Array(size)], name, { type });
}

function bitmap(width: number, height: number) {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap & { close: ReturnType<typeof vi.fn> };
}

/** A canvas whose JPEG size shrinks as the quality drops: 5 MB at 0.85, 4.5 MB at 0.75, 3.9 MB at 0.65. */
function fakeCanvas() {
  const sizes: Record<string, number> = { "0.85": 5 * MB, "0.75": 4.5 * MB, "0.65": 3.9 * MB };
  const calls = { draws: [] as number[][], qualities: [] as number[], types: [] as string[], size: [0, 0] };
  const createCanvas = vi.fn((width: number, height: number): CanvasLike => {
    calls.size = [width, height];
    return {
      draw: (_img, w, h) => calls.draws.push([w, h]),
      toBlob: async (type, quality) => {
        calls.types.push(type);
        calls.qualities.push(quality);
        return new Blob([new Uint8Array(sizes[quality.toFixed(2)] ?? MB)], { type });
      },
    };
  });
  return { createCanvas, calls };
}

test("passes a small jpeg through", async () => {
  const file = fileOf(1 * MB, "image/jpeg");
  const bmp = bitmap(1600, 1200);
  const { createCanvas } = fakeCanvas();
  const out = await downscaleImage(file, { createImageBitmap: async () => bmp, createCanvas });
  expect(out).toBe(file);
  expect(createCanvas).not.toHaveBeenCalled();
  expect(bmp.close).toHaveBeenCalled();
});

test("shrinks a 6 MB 4000px photo to \u2264 4 MB and 2000px jpeg", async () => {
  const file = fileOf(6 * MB, "image/png", "scan.png");
  const bmp = bitmap(3000, 4000);
  const { createCanvas, calls } = fakeCanvas();
  const out = await downscaleImage(file, { createImageBitmap: async () => bmp, createCanvas });
  expect(calls.size).toEqual([1500, 2000]);
  expect(calls.draws).toEqual([[1500, 2000]]);
  expect(calls.types.every((t) => t === "image/jpeg")).toBe(true);
  expect(calls.qualities.map((q) => q.toFixed(2))).toEqual(["0.85", "0.75", "0.65"]);
  expect(out).not.toBe(file);
  expect(out.type).toBe("image/jpeg");
  expect(out.name).toBe("scan.jpg");
  expect(out.size).toBeLessThanOrEqual(4 * MB);
  expect(bmp.close).toHaveBeenCalled();
});

test("a small but oversized-edge image is redrawn at 2000px", async () => {
  const file = fileOf(2 * MB, "image/jpeg");
  const { createCanvas, calls } = fakeCanvas();
  const out = await downscaleImage(file, { createImageBitmap: async () => bitmap(4000, 1000), createCanvas });
  expect(calls.size).toEqual([2000, 500]);
  expect(out.type).toBe("image/jpeg");
});

test("passes a pdf through", async () => {
  const file = fileOf(3 * MB, "application/pdf", "hw.pdf");
  const decode = vi.fn();
  const { createCanvas } = fakeCanvas();
  const out = await downscaleImage(file, { createImageBitmap: decode, createCanvas });
  expect(out).toBe(file);
  expect(decode).not.toHaveBeenCalled();
});

test("a file the browser can't decode passes through for the server to judge", async () => {
  const file = fileOf(1 * MB, "image/heic", "IMG_1.heic");
  const { createCanvas } = fakeCanvas();
  const out = await downscaleImage(file, {
    createImageBitmap: async () => {
      throw new DOMException("bad", "InvalidStateError");
    },
    createCanvas,
  });
  expect(out).toBe(file);
});
