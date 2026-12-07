import { randomBytes } from "node:crypto";
import { openToken, sealToken, TokenBoxError } from "./token-box";

const key = randomBytes(32);
const user = "11111111-1111-4111-8111-111111111111";

function unreadable(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(TokenBoxError);
    expect((e as TokenBoxError).code).toBe("TOKEN_UNREADABLE");
    return;
  }
  throw new Error("expected openToken to throw");
}

test("round trips", () => {
  expect(openToken(key, user, sealToken(key, user, "refresh-token-123"))).toBe("refresh-token-123");
});
test("two seals of the same text differ", () => {
  expect(sealToken(key, user, "x")).not.toBe(sealToken(key, user, "x"));
});
test("output has the v1 format", () => {
  expect(sealToken(key, user, "x")).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
});
test("another user id cannot open it", () => {
  unreadable(() => openToken(key, "22222222-2222-4222-8222-222222222222", sealToken(key, user, "x")));
});
test("a flipped ciphertext byte is rejected", () => {
  const [v, iv, tag, ct] = sealToken(key, user, "some-longer-token").split(".");
  const bytes = Buffer.from(ct, "base64url");
  bytes[0] ^= 1;
  unreadable(() => openToken(key, user, [v, iv, tag, bytes.toString("base64url")].join(".")));
});
test("a wrong key is rejected", () => {
  unreadable(() => openToken(randomBytes(32), user, sealToken(key, user, "x")));
});
test("a v2 prefix is rejected", () => {
  unreadable(() => openToken(key, user, sealToken(key, user, "x").replace(/^v1/, "v2")));
});
test("garbage is rejected", () => {
  unreadable(() => openToken(key, user, "nonsense"));
  unreadable(() => openToken(key, user, "v1.a.b"));
});
