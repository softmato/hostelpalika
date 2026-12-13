// @ts-expect-error — the library ships no types for this file.
import * as original from "../node_modules/react-native-reanimated/lib/module/layoutReanimation/web/componentStyle.js";

/**
 * Reanimated's web build pins an element `position: absolute` at its measured spot
 * once a custom entrance (a `Keyframe`, or `.withInitialValues`) has played. That
 * is meant for the ghost it draws of something leaving; on a view that stays, it
 * drops out of the layout and whatever follows slides up underneath — amounts over
 * the hostel code, the empty-state art over its own words. Only what is leaving is
 * pinned here: the ghost (`isDummy`) and a child put back to finish its exit
 * (`removedAfterAnimation`).
 */
export const { makeElementVisible, snapshots } = original;

export function setElementPosition(
  element: HTMLElement & { isDummy?: boolean; removedAfterAnimation?: boolean },
  snapshot: DOMRect,
) {
  if (element.isDummy || element.removedAfterAnimation) {
    original.setElementPosition(element, snapshot);
  }
}
