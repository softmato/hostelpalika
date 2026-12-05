// Shader backgrounds for the launch film — React Bits' Grainient, ColorBends, Iridescence and GradientASCII,
// ported to plain WebGL2 and drawn from the film clock (seek-safe: every frame is a pure function of t).
// Pointer / click interaction is dropped; the film has no cursor over them.
(() => {
  const VERT = `#version 300 es
out vec2 vUv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const ctx = (canvas, alpha = true) => canvas.getContext("webgl2", { alpha, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  const prog = (gl, fs) => {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ""); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  };
  const hex = (h) => { h = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lab = (c) => { const [r, g, b] = hex(c).map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
      s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
  const ramp = (colors) => { const a = new Float32Array(24); colors.slice(0, 8).forEach((c, i) => a.set(lab(c), i * 3)); return a; };
  const target = (gl, n, w, h) => {
    const tex = Array.from({ length: n }, () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); return t; });
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); return { tex, fb, w, h };
  };
  const NOISE = `
vec2 hash2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy) * 2.0 - 1.0; }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*f*(f*(f*6.0-15.0)+10.0);
  return 0.5 + 0.5 * mix(mix(dot(hash2(i), f), dot(hash2(i + vec2(1,0)), f - vec2(1,0)), u.x), mix(dot(hash2(i + vec2(0,1)), f - vec2(0,1)), dot(hash2(i + vec2(1,1)), f - vec2(1,1)), u.x), u.y); }
float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 labToRgb(vec3 lab){ float l = lab.x + 0.3963377774*lab.y + 0.2158037573*lab.z, m = lab.x - 0.1055613458*lab.y - 0.0638541728*lab.z, s = lab.x - 0.0894841775*lab.y - 1.2914855480*lab.z;
  l = l*l*l; m = m*m*m; s = s*s*s; return vec3(4.0767416621*l - 3.3077115913*m + 0.2309699292*s, -1.2684380046*l + 2.6097574011*m - 0.3413193965*s, -0.0041960863*l - 0.7034186147*m + 1.7076147010*s); }
vec3 encode(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }`;

  // ── Grainient: drifting, silky, grainy gradient (uLift pushes the whole field toward the highlight) ──
  function grainient(canvas) {
    const gl = ctx(canvas, false), vao = gl.createVertexArray();
    const F = prog(gl, `#version 300 es
precision highp float; precision highp int;
uniform float uAspect, uTime, uExtent, uBands, uSoftness, uFlow, uScale, uSilk, uLift; uniform vec3 uRamp[8]; uniform int uCount, uType; uniform vec2 uDir, uSeed;
in vec2 vUv; out vec4 outColor; ${NOISE}
vec2 drift(vec2 p, float t){ vec2 w1 = vec2(noise(p*0.85 + vec2(t*0.11, t*0.07)), noise(p*0.85 + vec2(4.1,1.7) - vec2(t*0.08, t*0.12)));
  vec2 w2 = vec2(noise(p*1.55 + w1*1.8 + vec2(1.3,7.1) + t*0.05), noise(p*1.55 + w1*1.8 + vec2(6.4,2.2) - t*0.06)); return (w1-0.5)*1.1 + (w2-0.5)*0.55; }
vec2 warp(vec2 p){ vec2 q = p / uScale; if (uType == 1) { float turn = uTime*0.35; q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * q; } else { q += vec2(-uDir.y, uDir.x) * uTime * 0.45; }
  return p + drift(q + uSeed, uTime) * uFlow * uScale; }
float coord(vec2 p){ vec2 w = warp(p); return (uType == 1 ? 1.0 - length(w)*1.1 : dot(w, uDir)/uExtent + 0.5) + uLift; }
void main(){ vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0); float raw = coord(p); float s = raw;
  if (uBands > 1.0) { s *= uBands; float c = floor(s); s = fract(s); if (mod(c, 2.0) > 0.5) s = 1.0 - s; }
  s = clamp(s, 0.0, 1.0); float sc = s * float(uCount - 1); int idx = int(min(floor(sc), float(uCount - 2))); float f = sc - float(idx);
  float edge = max(uSoftness*0.5, fwidth(sc)*0.75); float sh = smoothstep(0.5 - edge, 0.5 + edge, f);
  vec3 a = uRamp[0], b = uRamp[1]; for (int i = 0; i < 7; i++) if (i == idx) { a = uRamp[i]; b = uRamp[i+1]; }
  vec3 lab = mix(a, b, sh);
  if (uSilk > 0.0) { vec2 grad = vec2(coord(p + vec2(0.004,0.0)) - raw, coord(p + vec2(0.0,0.004)) - raw) / 0.004;
    vec2 slope = grad * sin(3.14159265 * clamp(raw, 0.0, 1.0) * uBands) * uSilk * 4.0; vec3 n = normalize(vec3(-slope, 1.0)); vec3 L = normalize(vec3(-uDir.y, uDir.x, 1.2));
    float d = dot(n, L) - L.z; lab = uRamp[0] + (lab - uRamp[0]) * (1.0 + (d*0.35 + max(d,0.0)*d*0.6) * uSilk); }
  outColor = vec4(encode(labToRgb(lab)), 1.0); }`);
    const C = prog(gl, `#version 300 es
precision highp float; uniform sampler2D uField; uniform float uGrain, uGrainSize, uFrame, uGain; in vec2 vUv; out vec4 outColor;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){ vec3 c = texture(uField, vUv).rgb * uGain; vec2 px = gl_FragCoord.xy + uFrame * vec2(17.0, 59.0);
  float g = hash(px) + hash(px + 7.13) - 1.0; float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c += g * uGrain * (0.45 + 2.2*l*(1.0-l)); outColor = vec4(clamp(c, 0.0, 1.0), 1.0); }`);
    const T = target(gl, 1, canvas.width >> 1, canvas.height >> 1);
    return { draw(t, o) {
      const aspect = canvas.width / canvas.height, r = (o.angle * Math.PI) / 180;
      gl.bindVertexArray(vao); gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb); gl.viewport(0, 0, T.w, T.h); gl.useProgram(F.p); const u = F.u;
      gl.uniform1f(u.uAspect, aspect); gl.uniform1f(u.uTime, t * 0.16 * o.speed); gl.uniform3fv(u.uRamp, o.ramp); gl.uniform1i(u.uCount, o.count);
      gl.uniform1i(u.uType, o.type); gl.uniform2f(u.uDir, Math.sin(r), Math.cos(r)); gl.uniform1f(u.uExtent, aspect * Math.abs(Math.sin(r)) + Math.abs(Math.cos(r)));
      gl.uniform1f(u.uBands, o.bands); gl.uniform1f(u.uSoftness, 1); gl.uniform1f(u.uFlow, o.flow); gl.uniform1f(u.uScale, o.scale); gl.uniform1f(u.uSilk, o.silk);
      gl.uniform2f(u.uSeed, o.variation * 3.17, o.variation * 1.91); gl.uniform1f(u.uLift, o.lift); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); gl.useProgram(C.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.tex[0]); gl.uniform1i(C.u.uField, 0);
      gl.uniform1f(C.u.uGrain, o.grain); gl.uniform1f(C.u.uGrainSize, 1.2); gl.uniform1f(C.u.uFrame, Math.floor(t * 24) % 97); gl.uniform1f(C.u.uGain, o.gain);
      gl.drawArrays(gl.TRIANGLES, 0, 3); } };
  }

  // ── ColorBends: warped bands of colour ──
  function bends(canvas) {
    const gl = ctx(canvas), vao = gl.createVertexArray();
    const P = prog(gl, `#version 300 es
precision highp float;
uniform vec2 uCanvas, uRot, uPointer; uniform float uTime, uSpeed, uScale, uFrequency, uWarpStrength, uMouseInfluence, uParallax, uNoise, uIntensity, uBandWidth;
uniform int uColorCount, uIterations; uniform vec3 uColors[8]; in vec2 vUv; out vec4 outColor;
void main(){ float t = uTime * uSpeed; vec2 p = vUv * 2.0 - 1.0; p += uPointer * uParallax * 0.1;
  vec2 rp = vec2(p.x*uRot.x - p.y*uRot.y, p.x*uRot.y + p.y*uRot.x); vec2 q = vec2(rp.x * (uCanvas.x/uCanvas.y), rp.y);
  q /= max(uScale, 0.0001); q /= 0.5 + 0.2 * dot(q, q); q += 0.2 * cos(t) - 7.56; vec2 shift = vec2(0.2 * cos(t) - 7.56); q += (uPointer - rp) * uMouseInfluence * 0.2;
  for (int j = 0; j < 5; j++) { if (j >= uIterations - 1) break; vec2 rr = sin(1.5*(q.yx*uFrequency) + 2.0*cos(q*uFrequency)); q += (rr - q) * 0.15; shift *= 0.85; }
  vec2 s = q; vec3 sum = vec3(0.0); float cover = 0.0;
  for (int i = 0; i < 8; ++i) { if (i >= uColorCount) break; s -= 0.01; vec2 r = sin(1.5*(s.yx*uFrequency) + 2.0*cos(s*uFrequency));
    float m0 = length(r + sin(5.0*r.y*uFrequency - 3.0*t + float(i)) / 4.0); float kB = clamp(uWarpStrength, 0.0, 1.0); float kM = pow(kB, 0.3); float gain = 1.0 + max(uWarpStrength - 1.0, 0.0);
    vec2 w = s + (r - s) * kB * gain; float spare = 1.0 - kB * gain; if (spare != 0.0) w -= shift * spare;
    float m1 = length(w + sin(5.0*w.y*uFrequency - 3.0*t + float(i)) / 4.0); float m = mix(m0, m1, kM); float wt = 1.0 - exp(-uBandWidth / exp(uBandWidth * m));
    sum += uColors[i] * wt; cover = max(cover, wt); }
  vec3 col = clamp(sum, 0.0, 1.0) * uIntensity; float a = cover;
  if (uNoise > 0.0001) { float n = fract(sin(dot(gl_FragCoord.xy + vec2(uTime), vec2(12.9898, 78.233))) * 43758.5453123); col = clamp(col + (n - 0.5) * uNoise, 0.0, 1.0); }
  outColor = vec4(col * a, a); }`);
    return { draw(t, o) {
      const r = ((o.rotation + o.autoRotate * t) * Math.PI) / 180;
      gl.bindVertexArray(vao); gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(P.p); const u = P.u;
      gl.uniform2f(u.uCanvas, canvas.width, canvas.height); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uSpeed, o.speed); gl.uniform2f(u.uRot, Math.cos(r), Math.sin(r));
      gl.uniform1i(u.uColorCount, o.colors.length); gl.uniform3fv(u.uColors, new Float32Array(o.colors.flatMap(hex).concat(Array(24 - o.colors.length * 3).fill(0))));
      gl.uniform1f(u.uScale, o.scale); gl.uniform1f(u.uFrequency, o.frequency); gl.uniform1f(u.uWarpStrength, o.warp);
      gl.uniform2f(u.uPointer, 0.35 * Math.sin(t * 0.31), 0.3 * Math.cos(t * 0.23)); gl.uniform1f(u.uMouseInfluence, 0.6); gl.uniform1f(u.uParallax, 0.5);
      gl.uniform1f(u.uNoise, o.noise); gl.uniform1i(u.uIterations, o.iterations); gl.uniform1f(u.uIntensity, o.intensity); gl.uniform1f(u.uBandWidth, o.bandWidth);
      gl.drawArrays(gl.TRIANGLES, 0, 3); } };
  }

  // ── Iridescence: layered silky folds, tinted ──
  function iridescence(canvas) {
    const gl = ctx(canvas), vao = gl.createVertexArray();
    const P = prog(gl, `#version 300 es
precision highp float;
uniform vec2 uResolution; uniform float uTime, uScale, uRotation, uWarp, uSaturation, uBrightness, uContrast, uGrain, uSeed, uFade, uOpacity; uniform int uDetail; uniform vec3 uColor;
in vec2 vUv; out vec4 outColor;
float ss(float e, float x){ float t = clamp(x / e, 0.0, 1.0); return t*t*t*(t*(t*6.0-15.0)+10.0); }
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
void main(){ float mr = min(uResolution.x, uResolution.y); vec2 aspect = uResolution / mr; vec2 uv = (vUv * 2.0 - 1.0) * aspect;
  float c = cos(uRotation), s = sin(uRotation); uv = mat2(c, -s, s, c) * uv / uScale;
  float d = -uTime * 0.5, a = 0.0; for (int i = 0; i < 24; i++) { if (i >= uDetail) break; float fi = float(i); a += cos(fi - d - a * uv.x * uWarp); d += sin(uv.y * fi + a); }
  d += uTime * 0.5; vec3 col = vec3(cos(uv * vec2(d, a)) * 0.6 + 0.4, cos(a + d) * 0.5 + 0.5); col = cos(col * cos(vec3(d, a, 2.5)) * 0.5 + 0.5) * uColor;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722)); col = mix(vec3(l), col, uSaturation); col = (col - 0.5) * uContrast + 0.5; col *= uBrightness;
  col += (hash(gl_FragCoord.xy + uSeed) - 0.5) * uGrain * 0.12; col = clamp(col, 0.0, 1.0);
  float al = uOpacity; if (uFade > 0.0) { vec2 px = vUv * uResolution; float e = uFade * mr * 0.5; al *= ss(e, px.x) * ss(e, uResolution.x - px.x) * ss(e, px.y) * ss(e, uResolution.y - px.y); }
  outColor = vec4(col * al, al); }`);
    return { draw(t, o) {
      gl.bindVertexArray(vao); gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(P.p); const u = P.u;
      gl.uniform2f(u.uResolution, canvas.width, canvas.height); gl.uniform1f(u.uTime, t * o.speed); gl.uniform3f(u.uColor, ...hex(o.color));
      gl.uniform1f(u.uScale, o.scale); gl.uniform1f(u.uRotation, (o.rotation * Math.PI) / 180); gl.uniform1i(u.uDetail, o.detail); gl.uniform1f(u.uWarp, o.warp);
      gl.uniform1f(u.uSaturation, o.saturation); gl.uniform1f(u.uBrightness, o.brightness); gl.uniform1f(u.uContrast, o.contrast);
      gl.uniform1f(u.uGrain, o.grain); gl.uniform1f(u.uSeed, Math.floor(t * 24) % 997); gl.uniform1f(u.uFade, o.fade); gl.uniform1f(u.uOpacity, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3); } };
  }

  // ── GradientASCII: a light shape drawn in characters (field → halo blur → composite) ──
  function gradientAscii(canvas, opt) {
    const gl = ctx(canvas), vao = gl.createVertexArray();
    const FIELD = prog(gl, `#version 300 es
precision highp float; precision highp int;
uniform float uAspect, uTime, uScale, uSoftness, uFlow, uIntro, uFrame; uniform int uShape, uCount; uniform vec3 uRamp[8]; uniform vec2 uSeed;
in vec2 vUv; layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outAux; ${NOISE}
vec3 horizon(vec2 p, float t, out float o){ float span = 0.5*max(uAspect, 1.0); float x = p.x/span; float arch = -0.17 - 0.2*x*x + 0.02*sin(t*0.6); float soft = mix(0.05, 0.22, uSoftness);
  float e = p.y - arch; float rim = 0.38*smoothstep(-soft, 0.42, e); vec2 sun = vec2(0.08*sin(t*0.31)*span, 0.58); float sp = length((p - sun)/vec2(0.95*span, 0.75));
  float sky = mix(0.55, 1.0, smoothstep(0.2, 0.95, sp)); o = clamp(e*1.3, 0.0, 1.0); return vec3(rim, sky, smoothstep(0.18, 0.62, e)); }
vec3 pinch(vec2 p, float t, out float o){ float span = 0.5*max(uAspect, 0.75); float x = p.x/span; float sway = 0.02*sin(x*1.7 + t*0.55); float br = 1.0 + 0.06*sin(t*0.8);
  float w = (0.13 + 0.22*x*x)*br*mix(0.85, 1.2, uSoftness); float y = abs(p.y - sway)/w; float v = exp(-pow(y, 2.2))*(0.42 + 0.58*exp(-x*x*1.8));
  o = clamp(abs(p.y - sway)*2.4 + abs(x)*0.3, 0.0, 1.0); return vec3(v, v, 0.0); }
vec3 rise(vec2 p, float t, out float o){ float wide = max(uAspect, 0.9); vec2 c = vec2(0.05*sin(t*0.45)*wide, -0.7); vec2 r = vec2(0.82*wide, 0.64*(1.0 + 0.04*sin(t*0.8)));
  float d = length((p - c)/r); float soft = mix(0.6, 1.15, uSoftness); float v = clamp(pow(clamp(1.0 - d, 0.0, 1.0), soft)*1.35, 0.0, 1.0); o = clamp((d - 0.2)*1.3, 0.0, 1.0); return vec3(v, v, 0.0); }
vec3 eclipse(vec2 p, float t, out float o){ float fit = min(1.0, uAspect*1.25); float r = 0.23*fit*(1.0 + 0.015*sin(t*0.9)); float ang = atan(p.y, p.x);
  float rays = noise(vec2(cos(ang), sin(ang))*2.2 + t*0.08)*0.8 + 0.6; float d = length(p) - r; float reach = mix(0.07, 0.15, uSoftness)*rays*fit;
  float v = smoothstep(-0.006, 0.006 + 0.02*uSoftness, d)*exp(-max(d, 0.0)/reach); o = clamp(d*2.0, 0.0, 1.0); return vec3(v, v, 0.0); }
vec4 tone(float t){ float x = smoothstep(0.3, 1.0, t)*float(uCount - 1); int i = int(floor(x)); return vec4(mix(uRamp[i], uRamp[min(i + 1, uCount - 1)], fract(x)), smoothstep(0.0, 0.38, t)); }
void main(){ vec2 p = (vUv - 0.5)*vec2(uAspect, 1.0); float t = uTime; vec2 q = p/uScale;
  vec2 w = vec2(noise(q*1.6 + uSeed + vec2(0.0, t*0.3)), noise(q*1.6 + uSeed.yx + vec2(4.3, -t*0.24))) - 0.5; q += w*uFlow*(uShape == 3 ? 0.04 : 0.18);
  float o = 0.0; vec3 sh; if (uShape == 0) sh = horizon(q, t, o); else if (uShape == 1) sh = pinch(q, t, o); else if (uShape == 2) sh = rise(q, t, o); else sh = eclipse(q, t, o);
  float rv = clamp((uIntro*1.45 - o)/0.45, 0.0, 1.0); rv = rv*rv*(3.0 - 2.0*rv);
  vec2 tt = clamp(sh.xy*mix(0.7, 1.0, rv), 0.0, 1.0); vec4 mx = mix(tone(tt.x), tone(tt.y), sh.z); vec3 col = encode(labToRgb(mx.rgb)); float al = mx.a*rv;
  float dith = (hash12(gl_FragCoord.xy + uFrame*13.7) - 0.5)/255.0; outColor = clamp(vec4(col*al + dith, al + dith), 0.0, 1.0); outAux = vec4(rv, 0.0, 0.0, 1.0); }`);
    const GLY = `
uniform sampler2D uField, uAux, uAtlas; uniform vec2 uResolution, uCell, uOffset, uAtlasGrid; uniform float uCount, uDensity, uOpacity, uFlicker, uDepth, uGlyphTime, uSeedValue;
float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float sampleGlyph(float idx, vec2 local, vec2 coord, float soft){ float col = mod(idx, uAtlasGrid.x), row = floor(idx/uAtlasGrid.x);
  vec2 auv = vec2((col + local.x)/uAtlasGrid.x, (row + 1.0 - local.y)/uAtlasGrid.y); vec2 cont = coord/uAtlasGrid; float sc = exp2(soft);
  return textureGrad(uAtlas, auv, dFdx(cont)*sc, dFdy(cont)*sc).a; }
vec4 glyphAt(vec2 px){ vec2 coord = (px - uOffset)/uCell; vec2 cell = floor(coord); vec2 local = coord - cell;
  vec2 uv = clamp(((cell + 0.5)*uCell + uOffset)/uResolution, vec2(0.0), vec2(1.0)); vec4 field = texture(uField, uv); vec4 aux = texture(uAux, uv);
  float value = dot(field.rgb, vec3(0.2126, 0.7152, 0.0722)); float pick = hash12(cell + uSeedValue*7.31); float level = hash12(cell*1.73 + 4.1 + uSeedValue);
  float tick = floor(uGlyphTime*9.0 + level*9.0); float wob = (hash12(cell*2.31 + tick*17.7) - 0.5)*uFlicker*0.4 + (level - 0.5)*0.1;
  float tn = clamp(pow(value, 0.75) + wob, 0.0, 1.0); float idx = floor(tn*(uCount - 1.0) + 0.5); float dec = 1.0 - aux.r;
  if (dec > 0.02) { float fr = floor(uGlyphTime*20.0); if (hash12(cell*3.7 + fr*5.3) < dec*1.25) idx = 1.0 + floor(hash12(cell + fr*1.37)*(uCount - 1.0)); }
  float present = step(pick, uDensity*mix(1.0, 0.3 + tn*1.1, 0.55)); float cut = smoothstep(0.03, 0.1, value); float focus = step(hash12(cell*0.71 + 9.2 + uSeedValue), uDepth);
  float cov = sampleGlyph(idx, local, coord, focus*1.2); float al = uOpacity*present*cut*cov*mix(1.0, 0.35 + 0.65*level, 0.55)*(1.0 - focus*0.5);
  vec3 light = field.rgb*0.55 + vec3(0.03)*field.a; return vec4(light*al, 0.6*field.a*al); }`;
    const HALO = prog(gl, `#version 300 es
precision highp float; uniform float uDownscale; in vec2 vUv; out vec4 outColor; ${GLY}
void main(){ outColor = glyphAt(gl_FragCoord.xy*uDownscale); }`);
    const BLUR = prog(gl, `#version 300 es
precision highp float; uniform sampler2D uSource; uniform vec2 uStep; in vec2 vUv; out vec4 outColor;
void main(){ vec4 s = texture(uSource, vUv)*0.2270270270; s += texture(uSource, vUv + uStep*1.3846153846)*0.3162162162; s += texture(uSource, vUv - uStep*1.3846153846)*0.3162162162;
  s += texture(uSource, vUv + uStep*3.2307692308)*0.0702702703; s += texture(uSource, vUv - uStep*3.2307692308)*0.0702702703; outColor = s; }`);
    const COMP = prog(gl, `#version 300 es
precision highp float; uniform sampler2D uHalo; uniform float uGlow, uGradient, uGrain, uFrame; in vec2 vUv; out vec4 outColor; ${GLY}
void main(){ vec4 base = texture(uField, vUv)*uGradient; vec4 g = glyphAt(gl_FragCoord.xy); vec4 h = texture(uHalo, vUv)*uGlow; vec4 c = base + g + h;
  float gr = (hash12(gl_FragCoord.xy + uFrame*vec2(17.0, 59.0)) + hash12(gl_FragCoord.xy*1.31 + uFrame*7.0) - 1.0)*uGrain; c.rgb += gr*(0.25 + clamp(c.a, 0.0, 1.0))*0.5;
  c.a = clamp(c.a, 0.0, 1.0); c.rgb = clamp(c.rgb, 0.0, c.a); outColor = c; }`);
    const W = canvas.width, H = canvas.height;
    const field = target(gl, 2, W >> 1, H >> 1), hA = target(gl, 1, W >> 2, H >> 2), hB = target(gl, 1, W >> 2, H >> 2);
    // character atlas
    const chars = [...new Set([...opt.characters])], cols = Math.min(16, chars.length), rows = Math.ceil(chars.length / cols);
    const ac = document.createElement("canvas"); ac.width = 60 * cols; ac.height = 100 * rows; const x2 = ac.getContext("2d");
    x2.font = `300 78px ${opt.font}`; x2.textAlign = "center"; x2.textBaseline = "middle"; x2.fillStyle = "#fff";
    chars.forEach((ch, i) => x2.fillText(ch, (i % cols) * 60 + 30, Math.floor(i / cols) * 100 + 53));
    const atlas = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, atlas); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ac); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const rampA = ramp(opt.colors), cellH = opt.cellSize, cellW = cellH * 0.6;
    const bindGlyphs = (P, glyphTime) => { const u = P.u;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, field.tex[0]); gl.uniform1i(u.uField, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, field.tex[1]); gl.uniform1i(u.uAux, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, atlas); gl.uniform1i(u.uAtlas, 2);
      gl.uniform2f(u.uResolution, W, H); gl.uniform2f(u.uCell, cellW, cellH); gl.uniform2f(u.uOffset, (W - Math.ceil(W / cellW) * cellW) / 2, (H - Math.ceil(H / cellH) * cellH) / 2);
      gl.uniform2f(u.uAtlasGrid, cols, rows); gl.uniform1f(u.uCount, chars.length); gl.uniform1f(u.uDensity, opt.density); gl.uniform1f(u.uOpacity, opt.glyphOpacity);
      gl.uniform1f(u.uFlicker, opt.flicker); gl.uniform1f(u.uDepth, 0); gl.uniform1f(u.uGlyphTime, glyphTime); gl.uniform1f(u.uSeedValue, opt.variation); };
    return { draw(t, o) {  // o: { shape, intro (0..1), scale }
      const frame = Math.floor(t * 24) % 97;
      gl.bindVertexArray(vao); gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, field.fb); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); gl.viewport(0, 0, field.w, field.h); gl.useProgram(FIELD.p);
      const u = FIELD.u; gl.uniform1f(u.uAspect, W / H); gl.uniform1f(u.uTime, t * 0.5); gl.uniform1i(u.uShape, o.shape); gl.uniform3fv(u.uRamp, rampA); gl.uniform1i(u.uCount, opt.colors.length);
      gl.uniform1f(u.uScale, o.scale ?? 1); gl.uniform1f(u.uSoftness, opt.softness); gl.uniform1f(u.uFlow, opt.flow); gl.uniform2f(u.uSeed, opt.variation * 3.17, opt.variation * 1.91);
      gl.uniform1f(u.uIntro, o.intro); gl.uniform1f(u.uFrame, frame); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, hA.fb); gl.drawBuffers([gl.COLOR_ATTACHMENT0]); gl.viewport(0, 0, hA.w, hA.h); gl.useProgram(HALO.p); bindGlyphs(HALO, t);
      gl.uniform1f(HALO.u.uDownscale, W / hA.w); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(BLUR.p); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(BLUR.u.uSource, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, hB.fb); gl.bindTexture(gl.TEXTURE_2D, hA.tex[0]); gl.uniform2f(BLUR.u.uStep, 1 / hA.w, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, hA.fb); gl.bindTexture(gl.TEXTURE_2D, hB.tex[0]); gl.uniform2f(BLUR.u.uStep, 0, 1 / hA.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(COMP.p); bindGlyphs(COMP, t);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, hA.tex[0]); gl.uniform1i(COMP.u.uHalo, 3);
      gl.uniform1f(COMP.u.uGlow, opt.glow); gl.uniform1f(COMP.u.uGradient, opt.gradientOpacity); gl.uniform1f(COMP.u.uGrain, opt.grain); gl.uniform1f(COMP.u.uFrame, frame);
      gl.drawArrays(gl.TRIANGLES, 0, 3); } };
  }

  window.BG = { grainient, bends, iridescence, gradientAscii, ramp };
})();
