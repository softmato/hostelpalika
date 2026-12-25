"use client";

// Vendored from React Bits (FrostGradient); behaviour is upstream's, except that it is one still
// picture for people who ask for less motion. WebGL2 only: without it the canvas stays empty, so
// whatever sits behind it is the fallback. Exempt from the React compiler lint rules in
// eslint.config.mjs like the other vendored pieces.

import { useEffect, useRef } from "react";

type FrostShape = 'linear' | 'radial' | 'band';

interface FrostGradientProps {
  color?: string;
  lightColor?: string;
  shape?: FrostShape;
  angle?: number;
  spread?: number;
  depth?: number;
  drift?: number;
  speed?: number;
  sparkles?: number;
  sparkleSize?: number;
  twinkle?: number;
  grain?: number;
  mouseInfluence?: number;
  intro?: boolean;
  className?: string;
}

const SHAPES: Record<FrostShape, number> = { linear: 0, radial: 1, band: 2 };

const VERTEX = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() {
  gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uRes;
uniform float uDpr;
uniform float uTime;
uniform float uClock;
uniform float uIntro;
uniform vec3 uAbsorb;
uniform vec3 uLight;
uniform int uShape;
uniform float uAngle;
uniform float uSpread;
uniform float uDepth;
uniform float uDrift;
uniform float uSparkles;
uniform float uSize;
uniform float uTwinkle;
uniform float uGrain;
uniform vec3 uMouse;

float hash(uvec3 v) {
  uint h = v.x * 1664525u + v.y * 1013904223u + v.z * 2654435761u;
  h ^= h >> 16;
  h *= 0x7feb352du;
  h ^= h >> 15;
  h *= 0x846ca68bu;
  h ^= h >> 16;
  return float(h) / 4294967295.0;
}

float waves(vec2 q, float t) {
  float a = sin(q.x * 1.9 + t * 0.23 + 1.3 * sin(q.y * 1.4 - t * 0.19));
  float b = sin(q.x * 3.1 - t * 0.31 + 1.7 * sin(q.y * 2.3 + t * 0.13) + 2.0);
  float c = sin(q.y * 4.3 + t * 0.4 + q.x * 1.1);
  return a * 0.55 + b * 0.3 + c * 0.15;
}

vec2 glints(vec2 css, vec2 pointer, float reveal) {
  vec2 total = vec2(0.0);
  float t = uTime * uTwinkle;
  vec2 sway = 0.95 * vec2(sin(t * 0.61 + 1.7), cos(t * 0.47)) + 0.5 * vec2(sin(t * 1.13 + 4.0), cos(t * 0.83 + 2.0));
  for (int layer = 0; layer < 2; layer++) {
    float cell = (layer == 0 ? 19.0 : 41.0) / sqrt(max(uSparkles, 0.02));
    vec2 grid = css / cell + float(layer) * 37.7;
    vec2 id = floor(grid);
    vec2 f = fract(grid);
    uvec3 key = uvec3(uint(int(id.x) + 65536), uint(int(id.y) + 65536), uint(layer));
    vec2 place = vec2(hash(key), hash(key + uvec3(31u, 57u, 113u)));
    vec2 lean = vec2(hash(key + uvec3(977u, 131u, 7u)), hash(key + uvec3(211u, 19u, 401u)));
    float pick = hash(key + uvec3(5u, 91u, 211u));
    vec2 spot = 0.22 + 0.56 * place;
    vec2 centre = (id - float(layer) * 37.7 + spot) * cell;
    vec2 toPointer = (pointer - centre) / 240.0;
    float near = exp(-dot(toPointer, toPointer)) * uMouse.z;
    vec3 normal = normalize(vec3((lean - 0.5) * 2.4, 1.0));
    vec3 light = normalize(vec3(sway + toPointer * 2.4 * near, 1.0));
    float glint = pow(max(dot(normal, light), 0.0), 260.0);
    float speck = step(0.84, pick) * 0.06;
    float size = max(uSize, 0.2) * (0.55 + 0.9 * pick) * (layer == 0 ? 1.0 : 1.5);
    float away = length((f - spot) * cell);
    float core = exp(-away * away / (size * size * 0.55));
    float halo = exp(-away / (size * 1.5)) * 0.16;
    float show = smoothstep(0.25 + 0.5 * pick, 0.6 + 0.4 * pick, reveal);
    total += vec2(core * (glint + speck), halo * glint * glint) * show * (1.0 + near * 0.6);
  }
  return total;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 st = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 axis = vec2(sin(uAngle), cos(uAngle));
  vec2 side = vec2(axis.y, -axis.x);
  float extent = abs(axis.x) * aspect + abs(axis.y);
  float along = dot(st, axis);

  float d = 0.5 - along / extent;
  if (uShape == 1) d = length(st - axis * extent * 0.5) / extent;
  if (uShape == 2) d = abs(along) / (extent * 0.5);

  vec2 q = vec2(dot(st, side), along) * 0.95;
  d += uDrift * 0.11 * waves(q, uTime);
  float glow = 1.0 + uDrift * 0.16 * waves(q * 0.6 + 3.1, uTime * 0.8);

  vec2 toMouse = st - uMouse.xy;
  d -= exp(-dot(toMouse, toMouse) / 0.1) * uMouse.z * 0.11;

  float reveal = uIntro * uIntro * uIntro * (uIntro * (uIntro * 6.0 - 15.0) + 10.0);
  float start = uSpread - 0.47 - 0.6 * (1.0 - reveal);
  float x = d - start;
  x = (pow(max(x, 0.0), 1.25) - max(-x, 0.0)) * 10.0 * uDepth;

  vec3 light = uLight * 3.2 * glow * exp(-uAbsorb * max(x, -5.0));
  light += uLight * 0.008 * exp(-uAbsorb * 1.6);

  vec2 spark = glints(frag / uDpr, uMouse.xy * uRes.y / uDpr + 0.5 * uRes / uDpr, uIntro);
  light += uLight * spark.x * 3.2;
  light += uLight * exp(-uAbsorb * 0.5) * spark.y * 1.6;

  vec3 color = pow(1.0 - exp(-light), vec3(1.0 / 2.2));

  vec2 gp = frag / (1.3 * uDpr);
  uvec2 cell = uvec2(floor(gp));
  vec2 gf = fract(gp);
  gf = gf * gf * (3.0 - 2.0 * gf);
  uint seed = uint(mod(floor(uClock * 24.0), 4096.0));
  float low = mix(hash(uvec3(cell, seed)), hash(uvec3(cell + uvec2(1u, 0u), seed)), gf.x);
  float high = mix(hash(uvec3(cell + uvec2(0u, 1u), seed)), hash(uvec3(cell + uvec2(1u, 1u), seed)), gf.x);
  float g = mix(low, high, gf.y) - 0.5;
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  color += g * (0.3 + 0.7 * luma * (1.0 - luma) * 4.0) * 0.2 * uGrain;

  uvec3 fine = uvec3(uvec2(frag), 9173u);
  color += (hash(fine) + hash(fine + uvec3(13u, 71u, 3u)) - 1.0) / 255.0;

  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

const toLinear = (hex: string): [number, number, number] => {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.replace(/./g, c => c + c) : value;
  const n = parseInt(full.slice(0, 6), 16);
  const channel = (c: number) => {
    const v = c / 255;
    return v > 0.04045 ? Math.pow((v + 0.055) / 1.055, 2.4) : v / 12.92;
  };
  return [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255)];
};

const toAbsorption = (hex: string): [number, number, number] => {
  const loss = toLinear(hex).map(v => -Math.log(Math.max(v, 0.001)));
  const most = Math.max(...loss);
  const floor = 0.32;
  return loss.map(v => (most > 1e-4 ? floor + (1 - floor) * (v / most) : 1)) as [number, number, number];
};

export function FrostGradient({
  color = '#2f6bff',
  lightColor = '#ffffff',
  shape = 'linear',
  angle = 0,
  spread = 0.5,
  depth = 1,
  drift = 0.6,
  speed = 1,
  sparkles = 0.6,
  sparkleSize = 1,
  twinkle = 1,
  grain = 0.5,
  mouseInfluence = 0.6,
  intro = true,
  className = ''
}: FrostGradientProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({
    color,
    lightColor,
    shape,
    angle,
    spread,
    depth,
    drift,
    speed,
    sparkles,
    sparkleSize,
    twinkle,
    grain,
    mouseInfluence
  });
  live.current = {
    color,
    lightColor,
    shape,
    angle,
    spread,
    depth,
    drift,
    speed,
    sparkles,
    sparkleSize,
    twinkle,
    grain,
    mouseInfluence
  };

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    // ours: the shader is built beside the page, not in its way
    const beside = gl.getExtension('KHR_parallel_shader_compile');
    let waiting = 0;
    let stop: (() => void) | undefined;
    const wait = () => {
      if (beside && !gl.getProgramParameter(program, beside.COMPLETION_STATUS_KHR)) waiting = requestAnimationFrame(wait);
      else stop = begin();
    };
    const begin = () => {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
    gl.useProgram(program);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const names = [
      'uRes',
      'uDpr',
      'uTime',
      'uClock',
      'uIntro',
      'uAbsorb',
      'uLight',
      'uShape',
      'uAngle',
      'uSpread',
      'uDepth',
      'uDrift',
      'uSparkles',
      'uSize',
      'uTwinkle',
      'uGrain',
      'uMouse'
    ];
    const u = Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program, name)]));

    let width = 1;
    let height = 1;
    let dpr = 1;
    let raf = 0;
    let last = 0;
    let time = 0;
    let clock = 0;
    let introT = intro && !reduce ? 0 : 1;
    let visible = true;
    const mouse = { x: 0, y: 0, tx: 0, ty: 0, strength: 0, target: 0, placed: false };

    const resize = () => {
      const rect = host.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = 1; // ours: it is soft, and a sharper one costs up to 4 times the work
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const draw = () => {
      const s = live.current;
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform1f(u.uDpr, dpr);
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uClock, clock);
      gl.uniform1f(u.uIntro, introT);
      gl.uniform3fv(u.uAbsorb, toAbsorption(s.color));
      gl.uniform3fv(u.uLight, toLinear(s.lightColor));
      gl.uniform1i(u.uShape, SHAPES[s.shape] ?? 0);
      gl.uniform1f(u.uAngle, (s.angle * Math.PI) / 180);
      gl.uniform1f(u.uSpread, s.spread);
      gl.uniform1f(u.uDepth, Math.max(0, s.depth));
      gl.uniform1f(u.uDrift, Math.max(0, s.drift));
      gl.uniform1f(u.uSparkles, Math.max(0, s.sparkles));
      gl.uniform1f(u.uSize, Math.max(0, s.sparkleSize));
      gl.uniform1f(u.uTwinkle, Math.max(0, s.twinkle));
      gl.uniform1f(u.uGrain, Math.max(0, s.grain));
      gl.uniform3f(u.uMouse, mouse.x, mouse.y, mouse.strength * Math.max(0, s.mouseInfluence));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const loop = (now: number) => {
      raf = 0;
      if (!visible) return;
      if (last && now - last < 32) { raf = requestAnimationFrame(loop); return; } // ours: 30 a second
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      clock += dt;
      if (!reduce) time += dt * live.current.speed;
      if (introT < 1) introT = Math.min(1, introT + dt / 2.6);
      const follow = 1 - Math.exp(-dt * 7);
      mouse.x += (mouse.tx - mouse.x) * follow;
      mouse.y += (mouse.ty - mouse.y) * follow;
      mouse.strength += (mouse.target - mouse.strength) * (1 - Math.exp(-dt * 3));
      draw();
      if (!reduce) raf = requestAnimationFrame(loop);
    };

    const start = () => {
      if (!raf && visible) {
        last = 0;
        raf = requestAnimationFrame(loop);
      }
    };

    const onMove = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      mouse.tx = ((event.clientX - rect.left) / rect.width - 0.5) * (rect.width / rect.height);
      mouse.ty = 0.5 - (event.clientY - rect.top) / rect.height;
      if (inside && !mouse.placed) {
        mouse.x = mouse.tx;
        mouse.y = mouse.ty;
      }
      mouse.placed = inside;
      mouse.target = inside ? 1 : 0;
    };

    const onLeave = () => {
      mouse.target = 0;
      mouse.placed = false;
    };

    const observer = new ResizeObserver(() => {
      resize();
      draw();
    });
    observer.observe(host);
    const io = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      if (visible) start();
    });
    io.observe(host);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    resize();
    start();

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
    };
    wait();
    return () => {
      cancelAnimationFrame(waiting);
      stop?.();
    };
  }, [intro]);

  return (
    <div ref={hostRef} className={`relative h-full w-full overflow-hidden ${className}`.trim()}>
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
    </div>
  );
}
