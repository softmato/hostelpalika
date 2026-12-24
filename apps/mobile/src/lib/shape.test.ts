import { describe, expect, it } from "vitest";

import { blankOf, cleanShape, keysOf, labelOf, moved, readNumber, rowTitle, writeNumber } from "@/lib/shape";

describe("shape", () => {
  it("labels a key the way a person reads it", () => {
    expect(labelOf("freeDeliveryThreshold")).toBe("Free delivery threshold");
    expect(labelOf("ROOM_REPAIR")).toBe("Room repair");
    expect(labelOf("imageUrl")).toBe("Image URL");
  });

  it("draws the spec's fields first, a path only where it belongs, and hides what does not apply", () => {
    const spec = {
      fields: {
        title: {},
        "plans.addonYearly": { absent: "number" as const },
        percentOff: { showIf: (row: Record<string, unknown>) => row.kind === "FEE_OFF" },
        secret: { hidden: true },
      },
    };

    expect(keysOf({ kind: "GIFT", percentOff: 5, secret: 1, title: "A" }, spec, "")).toEqual(["title", "kind"]);
    expect(keysOf({ kind: "FEE_OFF", percentOff: 5 }, spec, "plans")).toEqual(["addonYearly", "percentOff", "kind"]);
  });

  it("empties a copied row without losing its keys", () => {
    expect(blankOf({ cap: null, list: ["a"], on: true, price: 5, title: "x" })).toEqual({ cap: null, list: [], on: false, price: 0, title: "" });
  });

  it("drops blank lines from text lists only", () => {
    expect(cleanShape({ rows: [{ body: [" a ", ""] }], title: " keep " })).toEqual({ rows: [{ body: ["a"] }], title: " keep " });
  });

  it("types rupees and keeps paisa, and tells empty from zero", () => {
    expect(readNumber("12.5", { paisa: true })).toBe(1250);
    expect(writeNumber(1250, { paisa: true })).toBe("12.5");
    expect(readNumber("", { nullable: "No limit" })).toBeNull();
    expect(readNumber("", {})).toBe(0);
    expect(readNumber("-", {})).toBeUndefined();
  });

  it("moves a row and leaves the ends alone", () => {
    expect(moved([1, 2, 3], 2, -1)).toEqual([1, 3, 2]);
    expect(moved([1, 2], 0, -1)).toEqual([1, 2]);
    expect(rowTitle({ question: "Why?" }, 0)).toBe("Why?");
    expect(rowTitle({}, 1)).toBe("Item 2");
  });
});
