type Assign = typeof import("react-native-css-interop/dist/shared").assignToTarget;

/**
 * NativeWind's web build adds an element's classes by pushing onto the `style`
 * array it was given. React Compiler hands the same array back on every render,
 * so the old classes stayed: a button that had been disabled kept `opacity-40`
 * and looked disabled for good. Here it pushes onto a copy instead.
 */
export const onCopiedArrays =
  (assign: Assign): Assign =>
  (parent, value, config, options) => {
    const [prop] = Array.isArray(config) ? config : config.target;

    if (Array.isArray(parent[prop])) parent[prop] = [...parent[prop]];

    return assign(parent, value, config, options);
  };
