import { safeNext } from "./safe-next";

test.each([
  ["/dashboard", "/dashboard"],
  ["/pay/abc?x=1", "/pay/abc?x=1"],
  ["//evil.com", "/dashboard"],
  ["/\\evil.com", "/dashboard"],
  ["https://evil.com", "/dashboard"],
  ["evil.com", "/dashboard"],
  ["/\t/evil.com", "/dashboard"],
  ["", "/dashboard"],
  [null, "/dashboard"],
  [undefined, "/dashboard"],
])("safeNext(%j) -> %s", (input, want) => expect(safeNext(input)).toBe(want));
