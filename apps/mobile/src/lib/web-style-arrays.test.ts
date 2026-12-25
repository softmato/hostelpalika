import { assignToTarget } from "react-native-css-interop/dist/shared";
import { expect, it } from "vitest";

import { onCopiedArrays } from "../../web/style-arrays";

/** One render of `<View className={classes} style={style} />`, the way NativeWind's web build does it. */
function render(assign: typeof assignToTarget, classes: string, style: unknown[]) {
  const props = { style };

  assign(props, { $$css: true, [classes]: classes }, ["style"], { objectMergeStyle: "toArray" });

  return props.style;
}

it("drops the classes of the render before when the style array is reused", () => {
  const style = [{ height: 48 }, null];

  render(onCopiedArrays(assignToTarget), "opacity-40", style);

  expect(render(onCopiedArrays(assignToTarget), "bg-primary", style)).toEqual([
    { height: 48 },
    null,
    { $$css: true, "bg-primary": "bg-primary" },
  ]);
  expect(style).toEqual([{ height: 48 }, null]);
});
