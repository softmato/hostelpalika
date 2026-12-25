import { describe, expect, it } from "vitest";

import { textClasses } from "@/lib/text-classes";

const classes = (...args: Parameters<typeof textClasses>) =>
  textClasses(...args).split(/\s+/).filter(Boolean);

describe("textClasses", () => {
  it.each([
    "text-destructive",
    "mt-2 text-destructive",
    "text-[#b91c1c]",
    "text-foreground/70",
    "text-center text-xs text-background",
  ])("gives way to the caller's colour: %s", (className) => {
    expect(classes("caption", className)).toEqual(["text-xs", ...className.split(" ")]);
    expect(classes("body", className)).not.toContain("text-foreground");
  });

  it.each([
    "",
    "text-xs",
    "text-2xl",
    "text-[11px]",
    "text-[10.5px]",
    "text-right",
    "text-center font-semibold",
    "dark:text-white",
    "border-destructive",
  ])("keeps its own colour beside: %s", (className) => {
    expect(classes("caption", className)).toContain("text-muted-foreground");
    expect(classes("body", className)).toContain("text-foreground");
  });

  it("adds nothing for a null variant", () => {
    expect(classes(null, "text-xs text-destructive")).toEqual(["text-xs", "text-destructive"]);
  });
});
