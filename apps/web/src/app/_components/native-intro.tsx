"use client";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { useEffect, useLayoutEffect, useRef } from "react";

import { BrandMark } from "@/components/brand-mark";
import { createLiquid } from "@/components/react-bits/fluid";

/** React Bits' ShaderTransition: how far the water reaches, and how it gathers speed. */
const LOBE = 0.32, RUSH = 1.7;

const VERTEX = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vUv = corners[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0);
}`;
const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D uWarp;
uniform float uAspect;
vec2 carried() {
  vec2 shift = texture(uWarp, vUv).xy;
  float size = max(length(shift), 1e-5);
  return shift * ${LOBE} * tanh(size / ${LOBE}) / size;
}`;
/** The words, blurred and bent by the water until it is still. */
const WORDS = `${HEAD}
uniform sampler2D uWords;
uniform float uFront;
uniform float uWobble;
uniform float uHaze;
void main() {
  vec2 shift = carried() * uWobble;
  float open = smoothstep(-0.05, 0.05, uFront - length((vUv - 0.5) * vec2(uAspect, 1.0) - shift));
  color = textureLod(uWords, vUv - shift * vec2(1.0 / uAspect, 1.0), uHaze) * open;
}`;
/** The glass opens like ShaderTransition's liquid, from the middle: a bright edge that bends what is behind it, and its shade on the page. */
const OPEN = `${HEAD}
uniform sampler2D uPage;
uniform sampler2D uWords;
uniform float uFar;
uniform float uGlass;
uniform float uHeight;
uniform float uLeft;
void main() {
  vec2 across = vec2(1.0 / uAspect, 1.0), shift = carried();
  float f = uFar - length((vUv - 0.5) * vec2(uAspect, 1.0) - shift * min(1.0, uFar / ${LOBE}));
  vec2 slope = vec2(dFdx(f), dFdy(f));
  float steep = clamp(length(slope) * uHeight, 0.25, 4.0), px = f / steep * 900.0; // as wide on every screen
  float open = smoothstep(-1.0, 1.0, px / (900.0 / uHeight)) * step(0.0001, uFar);
  float near = exp(min(px, 0.0) / 30.0) * step(0.0001, uFar) * uLeft;
  vec3 glass = texture(uPage, vUv - normalize(slope + 1e-9) * near * 0.07 * across).rgb;
  glass += near * 0.06 + 0.35 * exp(-pow(px / 1.6, 2.0)) * uLeft * step(0.0001, uFar);
  vec4 words = texture(uWords, vUv - shift * across * min(1.0, uFar / ${LOBE}));
  color = (vec4(min(glass, 1.0) * uGlass, uGlass) * (1.0 - words.a) + words) * (1.0 - open);
  color.a += 0.2 * exp(-max(px, 0.0) / 26.0) * open * uLeft * (1.0 - color.a);
}`;

/**
 * The page behind the glass, for the water to open: `.native-glass`'s blur, painted here out of the
 * page's boxes, lines and pictures. The browser's own cannot have a moving hole without a new blur of
 * the whole window in every frame, and this far out of focus nobody can tell them apart.
 */
function blurredPage(width: number, height: number) {
  const SMALL = 8, REACH = 3; // three soft passes this wide are a blur of 26px
  const [w, h] = [Math.ceil(width / SMALL), Math.ceil(height / SMALL)];
  const pen = Object.assign(document.createElement("canvas"), { height: h, width: w }).getContext("2d", { willReadFrequently: true })!;
  const ground = getComputedStyle(document.body).backgroundColor;
  pen.scale(1 / SMALL, 1 / SMALL);
  pen.fillStyle = ground;
  pen.fillRect(0, 0, w * SMALL, h * SMALL);

  const box = (color: string, { height, left, top, width }: DOMRect, round = 0, alpha = 1) => {
    pen.globalAlpha = alpha;
    pen.fillStyle = "transparent";
    pen.fillStyle = color;
    pen.beginPath();
    pen.roundRect(left, top, width, height, Math.min(round, width / 2, height / 2));
    pen.fill();
  };
  const line = document.createRange();
  const walk = (element: Element, above = 1) => {
    const at = element.getBoundingClientRect(), style = getComputedStyle(element);
    if (element.matches(".native-intro, script, style") || style.display === "none" || style.visibility === "hidden") return;
    const seen = above * Number(style.opacity); // what is in it is as faint
    if (seen < 0.05 || style.filter.includes("blur")) return; // a glow
    if (at.height && (at.bottom < 0 || at.top > height || at.right < 0 || at.left > width)) return;
    const round = parseFloat(style.borderTopLeftRadius) || 0;
    if (parseFloat(style.borderTopWidth) > 2) box(style.borderTopColor, at, round, seen);
    box(style.backgroundColor, at, round, seen);
    if (style.backgroundImage.startsWith("linear")) box(style.backgroundImage.match(/(?:rgba?|okl(?:ab|ch)|color)\([^()]*\)/)?.[0] ?? "transparent", at, round, seen);
    if (element instanceof SVGElement) return box(style.color, at, 0, seen * 0.4);
    if (element instanceof HTMLImageElement) {
      pen.globalAlpha = seen;
      if (element.complete && element.naturalWidth && new URL(element.currentSrc || element.src, location.href).origin === location.origin) pen.drawImage(element, at.left, at.top, at.width, at.height);
      return;
    }
    for (const child of element.childNodes) {
      if (child instanceof Element) walk(child, seen);
      else if (child instanceof Text && child.data.trim()) {
        line.selectNodeContents(child);
        for (const row of line.getClientRects()) box(style.color, new DOMRect(row.left, row.top + row.height * 0.22, row.width, row.height * 0.56), 0, seen * 0.5);
      }
    }
  };
  walk(document.body);

  const image = pen.getImageData(0, 0, w, h), { data } = image;
  const soften = (count: number, length: number, step: number, next: number) => {
    const row = new Float32Array(length);
    for (let one = 0; one < count; one++)
      for (let channel = 0; channel < 3; channel++) {
        const start = one * next + channel;
        for (let pass = 0; pass < 3; pass++) {
          for (let at = 0; at < length; at++) {
            let sum = 0;
            for (let by = -REACH; by <= REACH; by++) sum += data[start + Math.min(length - 1, Math.max(0, at + by)) * step]!;
            row[at] = sum / (2 * REACH + 1);
          }
          for (let at = 0; at < length; at++) data[start + at * step] = row[at]!;
        }
      }
  };
  soften(h, w, 4, w * 4);
  soften(w, h, w * 4, 4);
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.globalAlpha = 1;
  pen.fillStyle = ground;
  pen.fillRect(0, 0, 1, 1);
  const own = pen.getImageData(0, 0, 1, 1).data;
  for (let at = 0; at < data.length; at += 4) {
    const grey = data[at]! * 0.213 + data[at + 1]! * 0.715 + data[at + 2]! * 0.072;
    for (let channel = 0; channel < 3; channel++) data[at + channel] = 0.55 * Math.min(255, Math.max(0, grey + (data[at + channel]! - grey) * 1.8)) + 0.45 * own[channel]!;
  }
  return image;
}

/** The water with the words in it. Null where a browser cannot run it. */
function makeWater(canvas: HTMLCanvasElement, words: HTMLElement) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false });
  const water = gl && createLiquid(gl);
  if (!gl || !water) return null;

  const { innerHeight: height, innerWidth: width } = window;
  const aspect = width / height, corner = Math.hypot(aspect / 2, 0.5) + LOBE + 0.05;
  const sharp = Math.min(1.5, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * sharp);
  canvas.height = Math.round(height * sharp);

  const program = (fragment: string) => {
    const made = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(made, shader);
    }
    gl.linkProgram(made);
    gl.useProgram(made);
    gl.uniform1f(gl.getUniformLocation(made, "uAspect"), aspect);
    return { at: (name: string) => gl.getUniformLocation(made, name), made };
  };
  const write = program(WORDS), open = program(OPEN);
  const at = {
    front: write.at("uFront"), haze: write.at("uHaze"), wobble: write.at("uWobble"),
    far: open.at("uFar"), glass: open.at("uGlass"), left: open.at("uLeft"),
  };
  gl.useProgram(open.made);
  gl.uniform1f(open.at("uHeight"), canvas.height);

  // The words as a picture, where the page has them.
  const sheet = Object.assign(document.createElement("canvas"), { height: canvas.height, width: canvas.width });
  const pen = sheet.getContext("2d")!;
  const style = getComputedStyle(words), box = words.getBoundingClientRect();
  pen.scale(sharp, sharp);
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  pen.letterSpacing = style.letterSpacing;
  pen.fillStyle = style.color;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(words.textContent ?? "", box.left + box.width / 2, box.top + box.height / 2);
  const picture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, picture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const page = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, page);
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const draw = (made: WebGLProgram) => {
    gl.useProgram(made);
    gl.uniform1i(gl.getUniformLocation(made, "uWarp"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, water.warp());
  };
  const put = () => {
    gl.enable(gl.BLEND);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  };
  const clear = () => {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };
  const picked = (made: ReturnType<typeof program>) => {
    draw(made.made);
    gl.uniform1i(made.at("uWords"), 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.uniform1i(made.at("uPage"), 2);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, page);
  };
  const reach = box.width / 2 / height + LOBE; // in window heights, like every distance here
  const far = (t: number) => Math.max(0, t) ** RUSH * corner;

  return {
    begin: () => water.begin([0.5, 0.5], aspect),
    dispose: () => {
      water.dispose();
      for (const one of [picture, page]) gl.deleteTexture(one);
      for (const { made } of [write, open]) gl.deleteProgram(made);
    },
    /** The words come together. */
    gather: (t: number) => {
      const rest = 1 - t, now = (1 - rest ** 2.2) * (reach + 0.1);
      water.step(0, t, now, Math.max(0, now - 0.18), reach);
      clear();
      picked(write);
      gl.uniform1f(at.front, now);
      gl.uniform1f(at.wobble, 0.5 * rest ** 1.4);
      gl.uniform1f(at.haze, 3.5 * rest ** 2);
      put();
    },
    /** Paints the page behind the glass, as it is now. */
    look: () => {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, page);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, blurredPage(width, height));
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    },
    /** The glass, `much` of it, and open as far as `t`. */
    open: (t: number, much: number) => {
      water.step(0, t, far(t), far(t - 0.2), corner);
      clear();
      picked(open);
      gl.uniform1f(at.far, far(t));
      gl.uniform1f(at.glass, much);
      gl.uniform1f(at.left, Math.min(1, (1 - t) * 5));
      put();
    },
  };
}

/** Since the page was loaded: going to another page of ours and back does not play it again. */
let played = false;

/**
 * How `/native-branding` opens, and the same page in a portal (owner, 2026-12-25; their favourite page reveal): the page behind glass, its name coming together
 * out of water, ours rising from behind it, and the glass opening from the middle like water, with the clear page
 * behind it. The page does not scroll until then. Once in every load. `layout.tsx` arms it before the first paint
 * when the load is of this page; `globals.css` has the glass.
 */
export function NativeIntro() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    if (!played && !location.hash) document.documentElement.dataset.nativeIntro = "on";
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    let left = false;
    let water: ReturnType<typeof makeWater> = null;
    const over = () => {
      left = true;
      water?.dispose();
      delete root.dataset.nativeIntro;
    };
    if (played || location.hash || matchMedia("(prefers-reduced-motion: reduce)").matches) return over();

    const run = (seconds: number, each: (t: number) => void) =>
      new Promise<void>((done) => {
        let t = 0, last = 0;
        const tick = (now: number) => {
          if (left) return;
          t = Math.min(1, t + Math.min(0.034, last ? (now - last) / 1000 : 0) / seconds); // a slow frame holds it up, and skips nothing
          last = now;
          each(t);
          if (t < 1) requestAnimationFrame(tick);
          else done();
        };
        requestAnimationFrame(tick);
      });

    const play = async () => {
      played = true;
      const style = getComputedStyle(words.current!);
      await document.fonts.load(`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`);
      if (left) return;
      water = makeWater(canvas.current!, words.current!);
      if (!water) {
        await glass.current!.animate({ opacity: [1, 0] }, { duration: 400 }).finished;
        return over();
      }
      const { begin, gather, look, open } = water;
      begin();
      await run(1, gather);
      await mark.current!.animate({ translate: ["0 110%", "0 0"] }, { duration: 550, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)", fill: "forwards" }).finished;
      // The glass stays until there is a page to show: its first pictures, but not for ever.
      const pictures = [...document.querySelectorAll<HTMLImageElement>('img[fetchpriority="high"]')].map((one) => one.decode().catch(() => {}));
      await Promise.race([Promise.all(pictures), new Promise((done) => setTimeout(done, 2500))]);
      if (left) return;
      look();
      begin();
      await run(0.3, (t) => open(0, t)); // our own glass comes over the browser's
      if (left) return;
      glass.current!.style.display = "none";
      root.dataset.nativeIntro = "open"; // the pictures behind settle as the water opens (`.arrive-hero`)
      await run(1.3, (t) => {
        mark.current!.style.opacity = String(1 - Math.min(1, t * 8));
        open(t, 1);
      });
      over();
    };
    // Not at once: React runs this twice while we build, and the first one never gets here.
    const soon = requestAnimationFrame(() => void play().catch(over));

    return () => {
      cancelAnimationFrame(soon);
      over();
    };
  }, []);

  return (
    <div aria-hidden className="native-intro">
      <div className="native-glass" ref={glass} />
      <canvas className="absolute inset-0 size-full" ref={canvas} />
      <div className="absolute inset-0 grid place-content-center">
        <div className="relative">
          <div className="absolute inset-x-0 bottom-full overflow-hidden">
            <div className="flex translate-y-[110%] justify-center pb-1" ref={mark}>
              <p className="flex items-center gap-1.5 font-heading text-[15px] font-bold tracking-tight sm:text-lg">
                <BrandMark adaptive className="h-4 sm:h-5" />
                {PLATFORM_NAME}
              </p>
            </div>
          </div>
          <p className="font-(family-name:--font-manrope) text-[clamp(2rem,4.6vw,3.75rem)] leading-tight font-bold tracking-[-0.04em] whitespace-nowrap opacity-0" ref={words}>
            Native Branding
          </p>
        </div>
      </div>
    </div>
  );
}
