// Vendored from React Bits: the water of its ShaderTransition. `native-intro.tsx` has the rest of it.

const VERTEX = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = corners[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;
`;

const FORCE = `${HEAD}
uniform sampler2D uVelocity;
uniform vec2 uOrigin;
uniform float uAspect;
uniform float uCells;
uniform float uDt;
uniform float uTime;
uniform float uSeed;
uniform vec2 uFronts;
uniform vec2 uPower;
uniform float uStir;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float soft(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec2 curl(vec2 p) {
  float e = 0.02;
  float a = soft(p + vec2(0.0, e)) - soft(p - vec2(0.0, e));
  float b = soft(p + vec2(e, 0.0)) - soft(p - vec2(e, 0.0));
  return vec2(a, -b) / (2.0 * e);
}

float pick(float n) {
  return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453);
}

void main() {
  vec2 p = vUv * vec2(uAspect, 1.0);
  vec2 force = curl(p * 1.3 + vec2(uSeed * 7.3, uTime * 0.3)) * uStir;
  force += curl(p * 2.6 + vec2(-uTime * 0.4, uSeed * 3.1)) * uStir * 0.4;
  for (int ring = 0; ring < 2; ring++) {
    float front = ring == 0 ? uFronts.x : uFronts.y;
    float strength = ring == 0 ? uPower.x : uPower.y;
    float shift = float(ring) * 17.0;
    for (int i = 0; i < 6; i++) {
      float fi = float(i) + shift;
      float angle = (float(i) + pick(fi) * 0.6) / 6.0 * 6.2832 + uSeed * 2.4 + shift;
      vec2 dir = vec2(cos(angle), sin(angle));
      float power = (0.5 + pick(fi + 9.0)) * (i % 2 == 0 ? 1.0 : -0.75);
      vec2 push = dir + vec2(-dir.y, dir.x) * (pick(fi + 21.0) - 0.5) * 0.9;
      float width = 0.11 + front * 0.22;
      vec2 away = p - (uOrigin + dir * front * 0.75);
      force += push * power * strength * exp(-dot(away, away) / (width * width));
    }
  }
  vec2 velocity = texture(uVelocity, vUv).xy + force * uCells * uDt;
  outColor = vec4(velocity, 0.0, 1.0);
}`;

const DIVERGENCE = `${HEAD}
uniform sampler2D uVelocity;
uniform vec2 uTexel;
void main() {
  float l = texture(uVelocity, vUv - vec2(uTexel.x, 0.0)).x;
  float r = texture(uVelocity, vUv + vec2(uTexel.x, 0.0)).x;
  float b = texture(uVelocity, vUv - vec2(0.0, uTexel.y)).y;
  float t = texture(uVelocity, vUv + vec2(0.0, uTexel.y)).y;
  outColor = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}`;

const OPEN = `
float pressureAt(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return texture(uPressure, uv).x;
}`;

const PRESSURE = `${HEAD}
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
uniform vec2 uTexel;
${OPEN}
void main() {
  float l = pressureAt(vUv - vec2(uTexel.x, 0.0));
  float r = pressureAt(vUv + vec2(uTexel.x, 0.0));
  float b = pressureAt(vUv - vec2(0.0, uTexel.y));
  float t = pressureAt(vUv + vec2(0.0, uTexel.y));
  outColor = vec4((l + r + b + t - texture(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`;

const GRADIENT = `${HEAD}
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
uniform vec2 uTexel;
${OPEN}
void main() {
  float l = pressureAt(vUv - vec2(uTexel.x, 0.0));
  float r = pressureAt(vUv + vec2(uTexel.x, 0.0));
  float b = pressureAt(vUv - vec2(0.0, uTexel.y));
  float t = pressureAt(vUv + vec2(0.0, uTexel.y));
  outColor = vec4(texture(uVelocity, vUv).xy - 0.5 * vec2(r - l, t - b), 0.0, 1.0);
}`;

const SCALE = `${HEAD}
uniform sampler2D uSource;
uniform float uScale;
void main() {
  outColor = texture(uSource, vUv) * uScale;
}`;

const ADVECT = `${HEAD}
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uDt;
uniform float uKeep;
uniform float uCarry;
uniform float uBlend;
void main() {
  vec2 velocity = texture(uVelocity, vUv).xy;
  vec2 at = vUv - velocity * uTexel * uDt;
  vec2 value = texture(uSource, at).xy;
  vec2 around = texture(uSource, at + vec2(uTexel.x, 0.0)).xy + texture(uSource, at - vec2(uTexel.x, 0.0)).xy;
  around += texture(uSource, at + vec2(0.0, uTexel.y)).xy + texture(uSource, at - vec2(0.0, uTexel.y)).xy;
  value = mix(value, around * 0.25, uBlend);
  outColor = vec4((value + velocity * uCarry) * uKeep, 0.0, 1.0);
}`;

interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}

interface Pair {
  read: Target;
  write: Target;
  swap: () => void;
}

export interface Liquid {
  begin: (origin: [number, number], aspect: number) => void;
  step: (phase: number, elapsed: number, lead: number, trail: number, reach: number) => void;
  warp: () => WebGLTexture;
  ready: () => boolean;
  dispose: () => void;
}

const SPAN = 1.4;
const TICK = 1 / 120; // ours, was 1 / 240: half the work, and the eye does not see it

export const createLiquid = (gl: WebGL2RenderingContext): Liquid | null => {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null;

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const programs: WebGLProgram[] = [];
  const make = (source: string) => {
    const program = gl.createProgram()!;
    gl.attachShader(program, vertex);
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, source));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    programs.push(program);
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
    }
    return { program, uniforms };
  };
  const P = {
    force: make(FORCE),
    divergence: make(DIVERGENCE),
    pressure: make(PRESSURE),
    gradient: make(GRADIENT),
    scale: make(SCALE),
    advect: make(ADVECT)
  };
  if (Object.values(P).some(item => !item)) return null;

  const targets: Target[] = [];
  const target = (width: number, height: number, internal: number, format: number): Target | null => {
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, gl.HALF_FLOAT, null);
    const buffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const item = { texture, buffer, width, height };
    targets.push(item);
    return ok ? item : null;
  };
  const pair = (width: number, height: number, internal: number, format: number): Pair | null => {
    const a = target(width, height, internal, format);
    const b = target(width, height, internal, format);
    if (!a || !b) return null;
    const item = {
      read: a,
      write: b,
      swap: () => {
        const hold = item.read;
        item.read = item.write;
        item.write = hold;
      }
    };
    return item;
  };

  let field: { velocity: Pair; pressure: Pair; divergence: Target; warp: Pair } | null = null;
  let failed = false;
  const scene = { origin: [0.5, 0.5], aspect: 1, cells: 128, phase: -1, elapsed: 0, debt: 0, time: 0, seed: 1 };

  const release = () => {
    targets.forEach(item => {
      gl.deleteTexture(item.texture);
      gl.deleteFramebuffer(item.buffer);
    });
    targets.length = 0;
    field = null;
  };

  const allocate = (aspect: number) => {
    const cells = 128 / Math.min(1, aspect);
    const vw = Math.max(8, Math.round(cells * aspect));
    const vh = Math.max(8, Math.round(cells));
    if (field && field.velocity.read.width === vw && field.velocity.read.height === vh) return;
    release();
    const velocity = pair(vw, vh, gl.RG16F, gl.RG);
    const pressure = pair(vw, vh, gl.R16F, gl.RED);
    const divergence = target(vw, vh, gl.R16F, gl.RED);
    const warp = pair(vw * 2, vh * 2, gl.RG16F, gl.RG);
    if (!velocity || !pressure || !divergence || !warp) {
      release();
      failed = true;
      return;
    }
    field = { velocity, pressure, divergence, warp };
    scene.cells = cells;
  };

  const run = (
    item: NonNullable<ReturnType<typeof make>>,
    values: Record<string, number | number[] | WebGLTexture>,
    output: Target
  ) => {
    gl.useProgram(item.program);
    let unit = 0;
    Object.entries(values).forEach(([name, value]) => {
      const location = item.uniforms[name];
      if (!location) return;
      if (typeof value === 'number') gl.uniform1f(location, value);
      else if (Array.isArray(value)) {
        if (value.length === 2) gl.uniform2f(location, value[0], value[1]);
        else gl.uniform4f(location, value[0], value[1], value[2], value[3]);
      } else {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value);
        gl.uniform1i(location, unit);
        unit += 1;
      }
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, output.buffer);
    gl.viewport(0, 0, output.width, output.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const clear = (item: Target) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, item.buffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  const begin: Liquid['begin'] = (origin, aspect) => {
    if (failed) return;
    allocate(aspect);
    if (!field) return;
    scene.origin = [origin[0] * aspect, 1 - origin[1]];
    scene.aspect = aspect;
    scene.phase = -1;
    scene.elapsed = 0;
    scene.debt = 0;
    scene.seed = (scene.seed * 1.618 + 0.37) % 7;
    [
      field.velocity.read,
      field.velocity.write,
      field.pressure.read,
      field.pressure.write,
      field.warp.read,
      field.warp.write
    ].forEach(clear);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };

  const step: Liquid['step'] = (phase, elapsed, lead, trail, reach) => {
    if (!field || !P.force || !P.divergence || !P.pressure || !P.gradient || !P.scale || !P.advect) return;
    if (phase !== scene.phase) {
      scene.phase = phase;
      scene.elapsed = 0;
    }
    scene.debt += Math.min(0.06, Math.max(0, elapsed - scene.elapsed) * SPAN);
    scene.elapsed = elapsed;
    const count = Math.min(8, Math.floor(scene.debt / TICK));
    if (count < 1) return;
    const dt = scene.debt / count;
    scene.debt = 0;
    const push = (front: number) =>
      2.6 * Math.min(1, front / 0.04) * Math.min(1, Math.max(0, (reach * 0.85 - front) / 0.2));
    const vt = [1 / field.velocity.read.width, 1 / field.velocity.read.height];

    for (let n = 0; n < count; n++) {
      scene.time += dt;
      run(
        P.force,
        {
          uVelocity: field.velocity.read.texture,
          uOrigin: scene.origin,
          uAspect: scene.aspect,
          uCells: scene.cells,
          uDt: dt,
          uTime: scene.time,
          uSeed: scene.seed + phase * 1.7,
          uFronts: [lead, trail],
          uPower: [push(lead), push(trail)],
          uStir: 1.2
        },
        field.velocity.write
      );
      field.velocity.swap();
      run(P.divergence, { uVelocity: field.velocity.read.texture, uTexel: vt }, field.divergence);
      run(P.scale, { uSource: field.pressure.read.texture, uScale: 0.8 }, field.pressure.write);
      field.pressure.swap();
      for (let i = 0; i < 20; i++) {
        run(
          P.pressure,
          { uPressure: field.pressure.read.texture, uDivergence: field.divergence.texture, uTexel: vt },
          field.pressure.write
        );
        field.pressure.swap();
      }
      run(
        P.gradient,
        { uPressure: field.pressure.read.texture, uVelocity: field.velocity.read.texture, uTexel: vt },
        field.velocity.write
      );
      field.velocity.swap();
      run(
        P.advect,
        {
          uVelocity: field.velocity.read.texture,
          uSource: field.velocity.read.texture,
          uTexel: vt,
          uDt: dt,
          uKeep: Math.exp(-0.9 * dt),
          uCarry: 0,
          uBlend: 0.25
        },
        field.velocity.write
      );
      field.velocity.swap();
      run(
        P.advect,
        {
          uVelocity: field.velocity.read.texture,
          uSource: field.warp.read.texture,
          uTexel: vt,
          uDt: dt,
          uKeep: Math.exp(-1.6 * dt),
          uCarry: (dt / scene.cells) * 0.6,
          uBlend: 0.6
        },
        field.warp.write
      );
      field.warp.swap();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };

  return {
    begin,
    step,
    warp: () => (field ? field.warp.read.texture : null) as WebGLTexture,
    ready: () => !failed && !!field,
    dispose: () => {
      release();
      programs.forEach(program => gl.deleteProgram(program));
    }
  };
};
