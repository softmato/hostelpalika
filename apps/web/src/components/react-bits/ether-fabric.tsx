"use client";

// Vendored from React Bits (EtherFabric); behaviour is upstream's, except that it is one still
// picture for people who ask for less motion. WebGL2 only: without it the canvas stays empty, so
// whatever sits behind it is the fallback. Exempt from the React compiler lint rules in
// eslint.config.mjs like the other vendored pieces.

import { useEffect, useRef } from "react";

interface EtherFabricProps {
  colors?: [string, string, string, string];
  speed?: number;
  scale?: number;
  warp?: number;
  detail?: number;
  bands?: number;
  angle?: number;
  sheen?: number;
  softness?: number;
  grain?: number;
  mouseInfluence?: number;
  intro?: boolean;
  className?: string;
}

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
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform float uScale;
uniform float uWarp;
uniform int uDetail;
uniform float uBands;
uniform float uAngle;
uniform float uSheen;
uniform float uSoft;
uniform float uGrain;
uniform vec3 uMouse;
uniform vec2 uDrag;

float hash(uvec3 v) {
  uint h = v.x * 1664525u + v.y * 1013904223u + v.z * 2654435761u;
  h ^= h >> 16;
  h *= 0x7feb352du;
  h ^= h >> 15;
  h *= 0x846ca68bu;
  h ^= h >> 16;
  return float(h) / 4294967295.0;
}

vec2 sineWarp(vec2 p, float t, float amount) {
  float a = 1.35 * amount;
  for (int i = 0; i < 8; i++) {
    if (i >= uDetail) break;
    float phase = float(i) * 1.618;
    p.x += a * sin(p.y * 1.25 + t * 0.16 + phase * 2.39);
    p.y += a * cos(p.x * 1.85 + t * 0.12 + phase * 1.73);
    a *= 0.52;
  }
  return p;
}

float band(float lo, float hi, float x) {
  float c = (lo + hi) * 0.5;
  float w = (hi - lo) * 0.5 * uSoft;
  return smoothstep(c - w, c + w + 1e-4, x);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  vec2 st = uv - 0.5;
  st.x *= uRes.x / uRes.y;

  vec2 toMouse = st - uMouse.xy;
  float pull = exp(-dot(toMouse, toMouse) / 0.07) * uMouse.z;
  st -= uDrag * pull;

  float ca = cos(uAngle);
  float sa = sin(uAngle);
  st = mat2(ca, sa, -sa, ca) * st;
  st *= 2.2 / max(uScale, 0.05);

  float reveal = uIntro * uIntro * (3.0 - 2.0 * uIntro);
  vec2 wp = sineWarp(st, uTime, uWarp * mix(0.35, 1.0, reveal));

  float m1 = sin((wp.x * 1.55 + wp.y * 0.95) * uBands) * 0.5 + 0.5;
  float m2 = sin((wp.x * 0.85 - wp.y * 1.35) * uBands + uTime * 0.08) * 0.5 + 0.5;
  float pattern = mix(m1, m2, 0.12);

  vec3 color = uC0;
  color = mix(color, uC1, band(0.08, 0.52, pattern));
  color = mix(color, uC2, band(0.6, 0.86, pattern));
  color = mix(color, uC3, band(0.84, 0.97, pattern));

  float sheenWave = sin(wp.x * 0.22 + wp.y * 0.12 - uTime * 0.4) * 0.5 + 0.5;
  float sheen = pow(sheenWave, 8.0) * uSheen;
  float low = 1.0 - smoothstep(0.5, 0.66, pattern);
  color += uC2 * 0.22 * sheen * low;
  color += uC3 * 0.38 * sheen * (1.0 - low);

  color = mix(uC0, color, reveal);

  uvec2 cell = uvec2(floor(frag / (1.6 * uDpr)));
  uint seed = uint(mod(floor(uClock * 24.0), 4096.0));
  float raw = (hash(uvec3(cell, seed)) + hash(uvec3(cell + uvec2(7919u, 104729u), seed + 4099u))) * 0.5;
  float g = smoothstep(0.2, 0.8, raw) - 0.5;
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  color += g * luma * (1.0 - luma) * 4.0 * 0.18 * uGrain;

  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

const toRgb = (hex: string): [number, number, number] => {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.replace(/./g, c => c + c) : value;
  const n = parseInt(full.slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export function EtherFabric({
  colors = ['#120f17', '#2b1650', '#a855f7', '#f0e1ff'],
  speed = 0.5,
  scale = 1.15,
  warp = 1,
  detail = 6,
  bands = 0.9,
  angle = 25,
  sheen = 0.8,
  softness = 1,
  grain = 0.5,
  mouseInfluence = 0.6,
  intro = true,
  className = ''
}: EtherFabricProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ colors, speed, scale, warp, detail, bands, angle, sheen, softness, grain, mouseInfluence });
  live.current = { colors, speed, scale, warp, detail, bands, angle, sheen, softness, grain, mouseInfluence };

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
      'uC0',
      'uC1',
      'uC2',
      'uC3',
      'uScale',
      'uWarp',
      'uDetail',
      'uBands',
      'uAngle',
      'uSheen',
      'uSoft',
      'uGrain',
      'uMouse',
      'uDrag'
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
    const mouse = { x: 0, y: 0, strength: 0, target: 0, dx: 0, dy: 0, lastX: 0, lastY: 0, has: false };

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
      const palette = s.colors && s.colors.length >= 4 ? s.colors : ['#120f17', '#2b1650', '#a855f7', '#f0e1ff'];
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform1f(u.uDpr, dpr);
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uClock, clock);
      gl.uniform1f(u.uIntro, introT);
      gl.uniform3fv(u.uC0, toRgb(palette[0]));
      gl.uniform3fv(u.uC1, toRgb(palette[1]));
      gl.uniform3fv(u.uC2, toRgb(palette[2]));
      gl.uniform3fv(u.uC3, toRgb(palette[3]));
      gl.uniform1f(u.uScale, s.scale);
      gl.uniform1f(u.uWarp, Math.max(0, s.warp));
      gl.uniform1i(u.uDetail, Math.max(1, Math.min(8, Math.round(s.detail))));
      gl.uniform1f(u.uBands, Math.max(0.05, s.bands));
      gl.uniform1f(u.uAngle, (s.angle * Math.PI) / 180);
      gl.uniform1f(u.uSheen, Math.max(0, s.sheen));
      gl.uniform1f(u.uSoft, Math.max(0.05, s.softness));
      gl.uniform1f(u.uGrain, Math.max(0, s.grain));
      gl.uniform3f(u.uMouse, mouse.x, mouse.y, mouse.strength * Math.max(0, s.mouseInfluence));
      gl.uniform2f(u.uDrag, mouse.dx, mouse.dy);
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
      if (introT < 1) introT = Math.min(1, introT + dt / 2.2);
      mouse.strength += (mouse.target - mouse.strength) * (1 - Math.exp(-dt * 3));
      const decay = Math.exp(-dt * 2.2);
      mouse.dx *= decay;
      mouse.dy *= decay;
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
      const x = ((event.clientX - rect.left) / rect.width - 0.5) * (rect.width / rect.height);
      const y = 0.5 - (event.clientY - rect.top) / rect.height;
      if (inside && mouse.has) {
        mouse.dx = Math.max(-0.6, Math.min(0.6, mouse.dx + (x - mouse.lastX) * 0.9));
        mouse.dy = Math.max(-0.6, Math.min(0.6, mouse.dy + (y - mouse.lastY) * 0.9));
      }
      mouse.lastX = x;
      mouse.lastY = y;
      mouse.has = inside;
      mouse.x = x;
      mouse.y = y;
      mouse.target = inside ? 1 : 0;
    };

    const onLeave = () => {
      mouse.target = 0;
      mouse.has = false;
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
