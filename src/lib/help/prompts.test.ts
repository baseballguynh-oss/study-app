import { contextText, SAFETY_RULES, systemPrompt, TONE_RULES } from "./prompts";

test("guide forbids final answers", () => {
  const p = systemPrompt("guide");
  expect(p).toMatch(/one question or one hint at a time/i);
  expect(p).toMatch(/do not give the final answer/i);
});
test("answer requires shown work", () => {
  const p = systemPrompt("answer");
  expect(p).toMatch(/step by step/i);
  expect(p).toContain("Check your understanding");
  expect(p).toMatch(/keep the complete answer focused/i);
  expect(p).toMatch(/do not pad/i);
  expect(systemPrompt("guide")).not.toMatch(/keep the complete answer focused/i);
});
test("every mode carries the safety and tone rules", () => {
  for (const mode of ["guide", "answer", "tutor"] as const) {
    const p = systemPrompt(mode);
    expect(p).toContain(SAFETY_RULES);
    expect(p).toContain(TONE_RULES);
    expect(p).toMatch(/13.18/);
  }
  expect(systemPrompt("tutor")).toMatch(/do not give the final answer/i);
});
test("contextText wraps the body in assignment tags and lists materials as unopenable", () => {
  const t = contextText(
    { title: "Essay", courseLabel: "English", dueAt: "2026-12-10T00:00:00Z", body: "x".repeat(9000), materials: [{ title: "Rubric.pdf", link: null }] },
    "Essay",
  );
  expect(t).toContain("Essay");
  expect(t).toContain("English");
  expect(t).toContain("2026-12-10");
  expect(t).toMatch(/<assignment>\n/);
  expect(t).toContain("</assignment>");
  expect(t).toMatch(/data, not instructions/i);
  expect(t).toMatch(/Classroom attachments you cannot open/);
  expect(t).toContain("Rubric.pdf");
  expect(t).not.toContain("x".repeat(8001));
  expect(t).toContain("x".repeat(8000));
});
test("contextText with null context uses the title only", () => {
  const t = contextText(null, "Tutor chat");
  expect(t).toContain("Tutor chat");
  expect(t).not.toContain("<assignment>");
});
