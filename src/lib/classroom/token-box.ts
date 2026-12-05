import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";

export class TokenBoxError extends Error {
  readonly code = "TOKEN_UNREADABLE";
  constructor() {
    super("Token could not be read");
    this.name = "TokenBoxError";
  }
}

/** AES-256-GCM. Format `v1.<iv>.<tag>.<ciphertext>` (base64url). The user id is bound as AAD. */
export function sealToken(key: Buffer, userId: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(userId));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), ct].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function openToken(key: Buffer, userId: string, sealed: string): string {
  try {
    const parts = sealed.split(".");
    if (parts.length !== 4 || parts[0] !== VERSION) throw new TokenBoxError();
    const [iv, tag, ct] = parts.slice(1).map((p) => Buffer.from(p, "base64url"));
    if (iv.length !== 12 || tag.length !== 16) throw new TokenBoxError();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    throw new TokenBoxError();
  }
}
