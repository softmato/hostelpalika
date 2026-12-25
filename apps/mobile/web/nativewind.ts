import { cssInterop } from "nativewind";
import Animated from "react-native-reanimated";

import { onCopiedArrays } from "./style-arrays";

// `require`: the function is replaced on the module itself, where NativeWind looks it up.
const shared = require("react-native-css-interop/dist/shared") as {
  assignToTarget: Parameters<typeof onCopiedArrays>[0];
};

shared.assignToTarget = onCopiedArrays(shared.assignToTarget);

/**
 * On the phone, `className` on Reanimated's `Animated.View` reaches its style;
 * in the browser it is dropped unless the component is registered, and every
 * view styled that way loses its layout — the tab bar fell into a vertical
 * stack. Registering it here, for the web bundle only, is the whole fix.
 */
cssInterop(Animated.View, { className: "style" });
