/**
 * Browsers draw a rectangular focus outline on every `<input>`, and
 * react-native-web renders each `TextInput` as one. The phone app never draws
 * it, and our `Input` already shows focus with its own border — so in the web
 * build the browser's box is a second border that does not match anything.
 *
 * A browser also never lets an `<input>` in a row get narrower than about twenty
 * characters of its own font. The phone does, so the big amount on Add expense
 * was wider than the screen here and pushed the whole form sideways.
 */
const style = document.createElement("style");

style.textContent = "input:focus, textarea:focus { outline: none; } input, textarea { min-width: 0; }";
document.head.appendChild(style);
