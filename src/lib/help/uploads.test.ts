import { MAX_FILES_PER_THREAD, MAX_UPLOAD_BYTES, sniffUpload } from "./uploads";

const bytes = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

test("limits", () => {
  expect(MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
  expect(MAX_FILES_PER_THREAD).toBe(3);
});

test("sniffs each of the 5 types", () => {
  expect(sniffUpload(bytes(...ascii("%PDF-1.7")))).toBe("application/pdf");
  expect(sniffUpload(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
  expect(sniffUpload(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
  expect(sniffUpload(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBP")))).toBe("image/webp");
  expect(sniffUpload(bytes(...ascii("GIF87a")))).toBe("image/gif");
  expect(sniffUpload(bytes(...ascii("GIF89a")))).toBe("image/gif");
});

test("rejects HEIC (ftypheic) and text", () => {
  expect(sniffUpload(bytes(0, 0, 0, 0x18, ...ascii("ftypheic")))).toBeNull();
  expect(sniffUpload(new TextEncoder().encode("hello, this is plain text"))).toBeNull();
  expect(sniffUpload(new Uint8Array())).toBeNull();
  expect(sniffUpload(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WAVE")))).toBeNull();
});

test("a png renamed .pdf is png", () => {
  const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const file = new File([png], "homework.pdf", { type: "application/pdf" });
  expect(file.name.endsWith(".pdf")).toBe(true);
  expect(sniffUpload(png)).toBe("image/png");
});
