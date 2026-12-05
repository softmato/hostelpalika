// Film-clock ports of React Bits' SplashCursor (fluid ink) and FlexCarousel (card row bent by an invisible lens).
// Plain WebGL2, no pointer input: the film scripts the strokes and the scroll, so every frame is reproducible.
(() => {
  const ctx = (canvas) => canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  const program = (gl, vs, fs, attrib) => {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    if (attrib) gl.bindAttribLocation(p, 0, attrib);
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  };
  const parseColor = (v) => { let h = String(v).replace("#", ""); if (h.length === 3) h = [...h].map((c) => c + c).join(""); const n = parseInt(h.slice(0, 6), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

  // ───────────── SplashCursor ─────────────
  const VERTEX = `#version 300 es
precision highp float;
in vec2 aPosition;
uniform vec2 texelSize;
out vec2 vUv; out vec2 vL; out vec2 vR; out vec2 vT; out vec2 vB;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0); vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y); vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;
  const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv; in vec2 vL; in vec2 vR; in vec2 vT; in vec2 vB;
out vec4 outColor;
`;
  const SH = {
    clear: `uniform sampler2D uTexture; uniform float value; void main() { outColor = value * texture(uTexture, vUv); }`,
    splat: `uniform sampler2D uTarget; uniform float aspectRatio; uniform vec3 color; uniform vec2 pointA; uniform vec2 pointB; uniform float radius;
void main() {
  vec2 scale = vec2(aspectRatio, 1.0); vec2 pa = (vUv - pointA) * scale; vec2 ba = (pointB - pointA) * scale;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0); vec2 d = pa - ba * h;
  vec3 base = texture(uTarget, vUv).xyz; outColor = vec4(base + exp(-dot(d, d) / radius) * color, 1.0);
}`,
    burst: `uniform sampler2D uTarget; uniform float aspectRatio; uniform vec2 point; uniform float radius; uniform float strength; uniform float seed;
void main() {
  vec2 d = (vUv - point) * vec2(aspectRatio, 1.0); float distance = length(d); vec2 direction = d / max(distance, 0.00001);
  float angle = atan(d.y, d.x); float petals = 0.78 + 0.22 * sin(angle * 5.0 + seed) * sin(angle * 3.0 - seed * 1.7);
  vec2 twist = vec2(-direction.y, direction.x) * 0.3 * sin(angle * 4.0 + seed * 2.3);
  float falloff = exp(-dot(d, d) / radius) * distance / sqrt(radius);
  outColor = vec4(texture(uTarget, vUv).xy + (direction * petals + twist) * falloff * strength, 0.0, 1.0);
}`,
    crown: `uniform sampler2D uTarget; uniform float aspectRatio; uniform vec2 point; uniform float radius; uniform vec3 colorA; uniform vec3 colorB; uniform float seed;
void main() {
  vec2 d = (vUv - point) * vec2(aspectRatio, 1.0); vec3 ink = exp(-dot(d, d) / (radius * 0.45)) * colorA;
  for (int i = 0; i < 7; i++) {
    float index = float(i); float angle = seed + index * 0.8975979 + sin(seed * 3.0 + index * 1.9) * 0.35;
    float reach = sqrt(radius) * (0.75 + 0.45 * fract(sin(seed * 7.1 + index * 3.7) * 43.7));
    float drop = radius * (0.08 + 0.12 * fract(sin(seed * 2.9 + index * 5.3) * 31.9));
    vec2 q = d - vec2(cos(angle), sin(angle)) * reach; ink += exp(-dot(q, q) / drop) * mix(colorA, colorB, fract(index * 0.37 + 0.2));
  }
  outColor = vec4(texture(uTarget, vUv).xyz + ink, 1.0);
}`,
    advection: `uniform sampler2D uVelocity; uniform sampler2D uSource; uniform vec2 texelSize; uniform float dt; uniform float dissipation;
void main() { vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * texelSize; outColor = texture(uSource, coord) / (1.0 + dissipation * dt); }`,
    divergence: `uniform sampler2D uVelocity;
void main() {
  float L = texture(uVelocity, vL).x; float R = texture(uVelocity, vR).x; float T = texture(uVelocity, vT).y; float B = texture(uVelocity, vB).y;
  vec2 C = texture(uVelocity, vUv).xy;
  if (vL.x < 0.0) L = -C.x; if (vR.x > 1.0) R = -C.x; if (vT.y > 1.0) T = -C.y; if (vB.y < 0.0) B = -C.y;
  outColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,
    curl: `uniform sampler2D uVelocity;
void main() {
  float L = texture(uVelocity, vL).y; float R = texture(uVelocity, vR).y; float T = texture(uVelocity, vT).x; float B = texture(uVelocity, vB).x;
  outColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,
    vorticity: `uniform sampler2D uVelocity; uniform sampler2D uCurl; uniform float curl; uniform float dt;
void main() {
  float L = texture(uCurl, vL).x; float R = texture(uCurl, vR).x; float T = texture(uCurl, vT).x; float B = texture(uCurl, vB).x; float C = texture(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L)); force /= length(force) + 0.0001; force *= curl * C; force.y *= -1.0;
  vec2 velocity = texture(uVelocity, vUv).xy + force * dt; outColor = vec4(clamp(velocity, -1000.0, 1000.0), 0.0, 1.0);
}`,
    pressure: `uniform sampler2D uPressure; uniform sampler2D uDivergence;
void main() {
  float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x; float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;
  outColor = vec4((L + R + B + T - texture(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`,
    gradient: `uniform sampler2D uPressure; uniform sampler2D uVelocity;
void main() {
  float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x; float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;
  outColor = vec4(texture(uVelocity, vUv).xy - vec2(R - L, T - B), 0.0, 1.0);
}`,
    display: `uniform sampler2D uTexture; uniform vec2 texelSize; uniform float shading;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = texture(uTexture, vUv).rgb;
  if (shading > 0.0) {
    float dx = length(texture(uTexture, vR).rgb) - length(texture(uTexture, vL).rgb);
    float dy = length(texture(uTexture, vT).rgb) - length(texture(uTexture, vB).rgb);
    vec3 n = normalize(vec3(dx, dy, length(texelSize))); c *= mix(1.0, clamp(n.z + 0.7, 0.7, 1.0), shading);
  }
  c = max(c, 0.0); float peak = max(c.r, max(c.g, c.b));
  c = max(c + (hash(gl_FragCoord.xy) - 0.5) / 255.0 * smoothstep(0.0, 0.03, peak), 0.0);
  float alpha = clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0); outColor = vec4(min(c, vec3(alpha)), alpha);
}`,
  };

  function fluid(canvas, opts = {}) {
    const s = Object.assign({ colors: ["#12a95d", "#8af5b4", "#0a8a4b"], colorSpeed: 1, intensity: 1, size: 1, force: 1, swirl: 3, trail: 1, momentum: 1, shading: 1, sim: 128, iterations: 20 }, opts);
    const palette = s.colors.map(parseColor);
    const gl = ctx(canvas); gl.getExtension("EXT_color_buffer_float"); gl.getExtension("EXT_color_buffer_half_float");
    const P = Object.fromEntries(Object.entries(SH).map(([k, src]) => [k, program(gl, VERTEX, HEADER + src, "aPosition")]));
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const W = canvas.width, H = canvas.height, aspect = W / H;
    const res = (base) => { const a = Math.max(W, H) / Math.min(W, H), sh = Math.round(base), lg = Math.round(base * a); return W > H ? [lg, sh] : [sh, lg]; };
    const all = [];
    const target = (w, h, internal, format, filter) => {
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
      const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const t = { fbo, w, h, tx: 1 / w, ty: 1 / h, attach: (unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); return unit; } };
      all.push(t); return t;
    };
    const double = (w, h, i, f, filter) => { const d = { read: target(w, h, i, f, filter), write: target(w, h, i, f, filter), tx: 1 / w, ty: 1 / h,
      swap() { [d.read, d.write] = [d.write, d.read]; } }; return d; };
    const [sw, sh] = res(s.sim), [dw, dh] = res(Math.max(s.sim, Math.min(1440, W, H)));
    const dye = double(dw, dh, gl.RGBA16F, gl.RGBA, gl.LINEAR), vel = double(sw, sh, gl.RG16F, gl.RG, gl.LINEAR);
    const prs = double(sw, sh, gl.R16F, gl.RED, gl.NEAREST), div = target(sw, sh, gl.R16F, gl.RED, gl.NEAREST), crl = target(sw, sh, gl.R16F, gl.RED, gl.NEAREST);
    const use = (k) => { gl.useProgram(P[k].p); return P[k].u; };
    const blit = (t) => { if (t) { gl.viewport(0, 0, t.w, t.h); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); } else { gl.viewport(0, 0, W, H); gl.bindFramebuffer(gl.FRAMEBUFFER, null); } gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
    const radiusFor = (k) => (0.2 * s.size * k / 100) * (aspect > 1 ? aspect : 1);
    const colorAt = (offset, now) => {
      const ph = (((offset + now * s.colorSpeed * 0.6) % 1) + 1) % 1, pos = ph * palette.length, a = palette[Math.floor(pos) % palette.length], b = palette[(Math.floor(pos) + 1) % palette.length];
      const t = pos - Math.floor(pos), e = t * t * (3 - 2 * t); return a.map((v, i) => v + (b[i] - v) * e);
    };
    const splat = (ax, ay, bx, by, vx, vy, color, radius) => {
      const u = use("splat"); gl.uniform1i(u.uTarget, vel.read.attach(0)); gl.uniform1f(u.aspectRatio, aspect);
      gl.uniform2f(u.pointA, ax, ay); gl.uniform2f(u.pointB, bx, by); gl.uniform3f(u.color, vx, vy, 0); gl.uniform1f(u.radius, radius); blit(vel.write); vel.swap();
      gl.uniform1i(u.uTarget, dye.read.attach(0)); gl.uniform3f(u.color, ...color); blit(dye.write); dye.swap();
    };
    return {
      reset() { gl.clearColor(0, 0, 0, 0); for (const t of all) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clear(gl.COLOR_BUFFER_BIT); }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clear(gl.COLOR_BUFFER_BIT); },
      // one pointer move from (px,py) to (x,y), uv coords with y up
      stroke(px, py, x, y, dt, now, offset = 0, gain = 1) {
        const len = Math.hypot((x - px) * aspect, y - py); if (len > 0.35 || len === 0) return;
        let dx = x - px, dy = y - py; if (aspect < 1) dx *= aspect; else dy /= aspect;
        const radius = radiusFor(1), spread = 1 + len / (1.77 * Math.sqrt(radius)), push = 6000 * s.force / Math.sqrt(spread);
        const amount = 0.15 * s.intensity * gain * Math.min(dt * 60, 1) / Math.sqrt(spread);
        splat(px, py, x, y, dx * push, dy * push, colorAt(offset, now).map((c) => c * amount), radius);
      },
      burst(x, y, now, seed = 1.3, offset = 0, gain = 1) {
        let u = use("burst"); gl.uniform1i(u.uTarget, vel.read.attach(0)); gl.uniform1f(u.aspectRatio, aspect); gl.uniform2f(u.point, x, y);
        gl.uniform1f(u.radius, radiusFor(3)); gl.uniform1f(u.strength, 1100 * s.force); gl.uniform1f(u.seed, seed); blit(vel.write); vel.swap();
        const amt = 1.6 * s.intensity * gain, a = colorAt(offset, now).map((c) => c * amt), b = colorAt(offset + 0.3, now).map((c) => c * amt);
        u = use("crown"); gl.uniform1i(u.uTarget, dye.read.attach(0)); gl.uniform1f(u.aspectRatio, aspect); gl.uniform2f(u.point, x, y);
        gl.uniform1f(u.radius, radiusFor(1.6)); gl.uniform3f(u.colorA, ...a); gl.uniform3f(u.colorB, ...b); gl.uniform1f(u.seed, seed); blit(dye.write); dye.swap();
      },
      step(dt) {
        gl.disable(gl.BLEND);
        let u = use("curl"); gl.uniform2f(u.texelSize, vel.tx, vel.ty); gl.uniform1i(u.uVelocity, vel.read.attach(0)); blit(crl);
        u = use("vorticity"); gl.uniform2f(u.texelSize, vel.tx, vel.ty); gl.uniform1i(u.uVelocity, vel.read.attach(0)); gl.uniform1i(u.uCurl, crl.attach(1));
        gl.uniform1f(u.curl, s.swirl); gl.uniform1f(u.dt, dt); blit(vel.write); vel.swap();
        u = use("divergence"); gl.uniform2f(u.texelSize, vel.tx, vel.ty); gl.uniform1i(u.uVelocity, vel.read.attach(0)); blit(div);
        u = use("clear"); gl.uniform1i(u.uTexture, prs.read.attach(0)); gl.uniform1f(u.value, 0.1); blit(prs.write); prs.swap();
        u = use("pressure"); gl.uniform2f(u.texelSize, vel.tx, vel.ty); gl.uniform1i(u.uDivergence, div.attach(0));
        for (let i = 0; i < s.iterations; i++) { gl.uniform1i(u.uPressure, prs.read.attach(1)); blit(prs.write); prs.swap(); }
        u = use("gradient"); gl.uniform2f(u.texelSize, vel.tx, vel.ty); gl.uniform1i(u.uPressure, prs.read.attach(0)); gl.uniform1i(u.uVelocity, vel.read.attach(1)); blit(vel.write); vel.swap();
        u = use("advection"); gl.uniform2f(u.texelSize, vel.tx, vel.ty); gl.uniform1i(u.uVelocity, vel.read.attach(0)); gl.uniform1i(u.uSource, vel.read.attach(0));
        gl.uniform1f(u.dt, dt); gl.uniform1f(u.dissipation, 2 / s.momentum); blit(vel.write); vel.swap();
        gl.uniform1i(u.uVelocity, vel.read.attach(0)); gl.uniform1i(u.uSource, dye.read.attach(1)); gl.uniform1f(u.dissipation, 3.5 / s.trail); blit(dye.write); dye.swap();
      },
      render() { const u = use("display"); gl.uniform2f(u.texelSize, 1 / W, 1 / H); gl.uniform1i(u.uTexture, dye.read.attach(0)); gl.uniform1f(u.shading, s.shading); blit(null); },
    };
  }

  // ───────────── FlexCarousel lens ─────────────
  const LENS_VS = `#version 300 es
in vec2 position; void main() { gl_Position = vec4(position, 0.0, 1.0); }`;
  const LENS_FS = `#version 300 es
precision highp float;
uniform sampler2D tScene; uniform vec2 uResolution; uniform vec2 uCenter; uniform vec2 uHalf; uniform float uAngle; uniform float uExponent;
uniform float uInner; uniform float uOuter; uniform float uFlow; uniform float uCurl; uniform float uDispersion; uniform float uStrength; uniform float uSceneAlpha;
out vec4 fragColor;
void main() {
  vec2 frag = gl_FragCoord.xy; vec2 uv = frag / uResolution;
  vec2 rel = frag - vec2(uCenter.x, uResolution.y - uCenter.y);
  float ca = cos(uAngle); float sa = sin(uAngle);
  vec2 local = vec2(ca * rel.x + sa * rel.y, -sa * rel.x + ca * rel.y);
  vec2 k = max(abs(local) / uHalf, vec2(1e-5));
  float nd = pow(pow(k.x, uExponent) + pow(k.y, uExponent), 1.0 / uExponent);
  vec2 grad = pow(k, vec2(uExponent - 1.0)) * sign(local) / uHalf * pow(nd, 1.0 - uExponent);
  float glen = max(length(grad), 1e-6); float edge = (nd - 1.0) / glen; vec2 outward = grad / glen;
  vec2 normal = vec2(ca * outward.x - sa * outward.y, sa * outward.x + ca * outward.y); vec2 along = vec2(-normal.y, normal.x);
  float t = clamp((edge + uInner) / (uInner + uOuter), 0.0, 1.0);
  float ramp = t * t * t * (t * (t * 6.0 - 15.0) + 10.0); float slope = 16.0 * t * t * (1.0 - t) * (1.0 - t);
  float reachX = rel.x / (uResolution.x * 0.5);
  float side = smoothstep(0.02, 0.3, abs(reachX)) * (uCurl == 0.0 ? sign(reachX) : uCurl);
  float lift = ramp * side * uFlow * uStrength;
  vec2 swirl = along * along.y * side * slope * uFlow * uStrength * 0.35;
  vec2 shifted = uv + (vec2(0.0, -lift) - swirl) / uResolution;
  vec4 color = texture(tScene, shifted);
  vec2 spread = vec2(0.0, side * slope * uFlow * uStrength) / uResolution * uDispersion;
  float spreadPx = length(spread * uResolution);
  if (color.a > 0.002 && spreadPx > 0.25) {
    vec3 base = color.rgb / color.a; vec3 sumC = vec3(0.0); vec3 sumW = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float s = (float(i) + 0.5) / 12.0; vec4 c = texture(tScene, shifted + spread * (s - 0.5));
      vec3 w = max(1.0 - abs(vec3(s) - vec3(0.15, 0.5, 0.85)) * 2.6, 0.0) * c.a;
      sumC += c.rgb * (w / max(c.a, 0.002)); sumW += w;
    }
    vec3 split = mix(base, sumC / max(sumW, vec3(1e-4)), clamp(sumW * 2.0, 0.0, 1.0));
    color.rgb = mix(color.rgb, clamp(split, 0.0, 1.0) * color.a, smoothstep(0.25, 1.5, spreadPx));
  }
  fragColor = color * uSceneAlpha;
}`;
  const PRESETS = { liquid: { lensWidth: .74, lensHeight: 1.18, tilt: 62, roundness: 1, bend: .34, reach: .38, curl: 0, dispersion: .45 } };

  function flex(canvas, opts = {}) {
    const s = Object.assign({}, PRESETS.liquid, { radius: 26 }, opts);
    const gl = ctx(canvas), W = canvas.width, H = canvas.height;
    const off = document.createElement("canvas"); off.width = W; off.height = H; const c2 = off.getContext("2d");
    const L = program(gl, LENS_VS, LENS_FS);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const halfW = s.lensWidth * W / 2, halfH = s.lensHeight * W / 2, inner = Math.max(4, s.reach * (halfW + halfH) * .5);
    return {
      // cards: [{ img, x, y, w, h, alpha }] — centre coords in canvas px; strength 0..1 eases the bend in
      draw(cards, strength = 1, sceneAlpha = 1) {
        c2.clearRect(0, 0, W, H);
        for (const c of cards) {
          if (!c.img.complete || !c.img.naturalWidth || c.alpha <= 0) continue;
          const x = c.x - c.w / 2, y = c.y - c.h / 2, r = Math.min(s.radius, c.w / 2, c.h / 2);
          c2.save(); c2.globalAlpha = c.alpha; c2.beginPath(); c2.roundRect(x, y, c.w, c.h, r); c2.clip();
          const iw = c.img.naturalWidth, ih = c.img.naturalHeight, k = Math.max(c.w / iw, c.h / ih);
          c2.drawImage(c.img, (iw - c.w / k) / 2, 0, c.w / k, c.h / k, x, y, c.w, c.h); c2.restore();
        }
        gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, off);
        gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(L.p); const u = L.u;
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u.tScene, 0);
        gl.uniform2f(u.uResolution, W, H); gl.uniform2f(u.uCenter, W / 2, H / 2); gl.uniform2f(u.uHalf, halfW, halfH);
        gl.uniform1f(u.uAngle, s.tilt * Math.PI / 180); gl.uniform1f(u.uExponent, 2 + Math.pow(1 - s.roundness, 1.5) * 10);
        gl.uniform1f(u.uInner, inner); gl.uniform1f(u.uOuter, inner * 1.6); gl.uniform1f(u.uFlow, s.bend * (halfW + halfH) * .45);
        gl.uniform1f(u.uCurl, s.curl); gl.uniform1f(u.uDispersion, s.dispersion * .12); gl.uniform1f(u.uStrength, strength); gl.uniform1f(u.uSceneAlpha, sceneAlpha);
        gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
    };
  }

  window.FX = { fluid, flex };
})();
