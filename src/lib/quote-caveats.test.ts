import { describe, expect, test } from "vitest";
import { caveatText, listedCaveats } from "./quote-caveats";

describe("caveatText", () => {
  test("takes off the dash it was typed with", () => {
    expect(caveatText("- This quote is valid for 30 days.")).toBe("This quote is valid for 30 days.");
    expect(caveatText("  • Three edits")).toBe("Three edits");
  });

  test("leaves a caveat with no dash alone", () => {
    expect(caveatText("Valid for 30 days")).toBe("Valid for 30 days");
  });
});

describe("listedCaveats", () => {
  test("leaves out the standing statement however it was typed", () => {
    expect(
      listedCaveats([
        "ALL ESTIMATES ARE SUBJECT TO CHANGE",
        "- all estimates are subject to change.",
        "- Valid for 30 days.",
      ])
    ).toEqual(["Valid for 30 days."]);
  });

  test("keeps a caveat that only mentions estimates", () => {
    expect(listedCaveats(["- Estimates for travel are subject to change on the day."])).toHaveLength(1);
  });

  test("drops blank lines", () => {
    expect(listedCaveats(["", "-", "Real one"])).toEqual(["Real one"]);
  });
});
