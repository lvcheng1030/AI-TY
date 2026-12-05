/**
 * WebGL 显像层
 *
 * 独立的透明画布，叠在黑底页面与 2D 声波层之间。
 * 只负责画"实体"：模型的三角网格、地面导盲砖。
 * 声波与扫描环仍然由 sonar.js 的 2D 画布负责 —— 发光线条用 2D 更可控。
 *
 * 光照模型（与验证页一致）：
 *   漫反射压得很低，靠【边缘光】和【顶面天光】把轮廓读出来，
 *   远处用指数雾融进黑。
 *
 * 设计底线：init() 失败时静默返回 false，游戏照常跑（只是没有实体显像）。
 */

/* ------------------------- 着色器 ------------------------- */

const VS = `
attribute vec3 aPos;
attribute vec3 aNrm;
uniform mat4 uMVP;
uniform mat4 uModel;
uniform mat4 uView;
varying vec3 vN;
varying vec3 vW;
varying float vDist;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz;
  vN = mat3(uModel) * aNrm;
  vec4 v = uView * w;
  vDist = length(v.xyz);
  gl_Position = uMVP * vec4(aPos, 1.0);
}
`;

const FS = `
precision mediump float;
varying vec3 vN;
varying vec3 vW;
varying float vDist;

uniform vec3 uColor;
uniform vec3 uEye;
uniform vec3 uPlayer;
uniform float uGlow;
uniform float uAlpha;
uniform float uFadeRadius;

void main() {
  vec3 n = normalize(vN);
  vec3 L = normalize(vec3(-0.45, 0.78, 0.42));
  float diff = max(dot(n, L), 0.0);

  vec3 V = normalize(uEye - vW);
  float fres = 1.0 - max(dot(n, V), 0.0);
  float rim = pow(fres, 2.2);

  float top = max(n.y, 0.0);

  vec3 col = uColor * (0.04 + 0.42 * diff + 0.22 * top);
  col += vec3(0.12, 0.28, 0.55) * rim * 0.80;
  col += uColor * uGlow * 0.85;

  float fog = 1.0 - exp(-pow(vDist * 0.10, 2.0));
  col = mix(col, vec3(0.004, 0.006, 0.012), clamp(fog, 0.0, 1.0));

  col = col / (1.0 + col);

  // 距玩家的衰减：盲道只亮脚边，模型不受影响（uFadeRadius 很大）
  float d = length(vW.xz - uPlayer.xz);
  float fade = 1.0;
  if (uFadeRadius < 100.0) {
    fade = 1.0 - clamp((d - uFadeRadius * 0.55) / max(uFadeRadius * 0.45, 0.001), 0.0, 1.0);
  }

  gl_FragColor = vec4(col * uAlpha * fade, uAlpha * fade);
}
`;

/* ------------------------- 矩阵 ------------------------- */

function ident() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

function mul(a, b) {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
      o[i * 4 + j] = s;
    }
  }
  return o;
}

function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function lookAt(eye, center, up) {
  const z = norm(sub(eye, center));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1
  ]);
}

function translate(tx, ty, tz) {
  const m = ident();
  m[12] = tx; m[13] = ty; m[14] = tz;
  return m;
}

/* ------------------------- 几何 ------------------------- */

/** 一次构建里累积三角形 */
class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
  }

  tri(a, b, c) {
    const n = norm(cross(sub(b, a), sub(c, a)));
    for (const v of [a, b, c]) {
      this.pos.push(v[0], v[1], v[2]);
      this.nrm.push(n[0], n[1], n[2]);
    }
  }

  quad(a, b, c, d) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  box(cx, cy, cz, sx, sy, sz) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const p = (x, y, z) => [cx + x * hx, cy + y * hy, cz + z * hz];

    this.quad(p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1));
    this.quad(p(-1, -1, -1), p(-1, -1, 1), p(1, -1, 1), p(1, -1, -1));
    this.quad(p(-1, -1, 1), p(-1, 1, 1), p(1, 1, 1), p(1, -1, 1));
    this.quad(p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1), p(-1, -1, -1));
    this.quad(p(1, -1, 1), p(1, 1, 1), p(1, 1, -1), p(1, -1, -1));
    this.quad(p(-1, -1, -1), p(-1, 1, -1), p(-1, 1, 1), p(-1, -1, 1));
  }

  tube(p1, p2, r1, r2, segs = 8) {
    const axis = norm(sub(p2, p1));
    const up = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(axis, up));
    const v = cross(axis, u);

    const ring = (p, r) => {
      const out = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        out.push([
          p[0] + (u[0] * c + v[0] * s) * r,
          p[1] + (u[1] * c + v[1] * s) * r,
          p[2] + (u[2] * c + v[2] * s) * r
        ]);
      }
      return out;
    };

    const a = ring(p1, r1);
    const b = ring(p2, r2);

    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.quad(a[i], a[j], b[j], b[i]);
    }
  }

  torusZ(cx, cy, cz, R, r, major = 12, minor = 5) {
    const p = (i, j) => {
      const a = (i / major) * Math.PI * 2;
      const b = (j / minor) * Math.PI * 2;
      const rr = R + Math.cos(b) * r;
      return [cx, cy + Math.sin(a) * rr, cz + Math.cos(a) * rr];
    };

    for (let i = 0; i < major; i++) {
      for (let j = 0; j < minor; j++) {
        this.quad(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
      }
    }
  }

  build() {
    return {
      pos: new Float32Array(this.pos),
      nrm: new Float32Array(this.nrm),
      count: this.pos.length / 3
    };
  }
}

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let gl = null;
let prog = null;
let loc = null;
let ok = false;

const vboCache = new Map();
let tactileMesh = null;
let tactileSceneId = null;

/* ------------------------- 初始化 ------------------------- */

export function init() {
  if (ok || typeof document === 'undefined') return ok;

  canvas = document.createElement('canvas');
  canvas.id = 'cane-webgl';
  canvas.setAttribute('aria-hidden', 'true');

  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '49'
  });

  document.body.appendChild(canvas);

  gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: true,
    // 预乘 alpha：片元里输出的就是 col*a，浏览器再按预乘方式合成
    premultipliedAlpha: true,
    depth: true
  });

  if (!gl) {
    console.warn('[webgl] 这个浏览器没有 WebGL，实体显像关闭');
    return false;
  }

  const vs = compile(gl.VERTEX_SHADER, VS);
  const fs = compile(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return false;

  prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);

  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('[webgl] 链接失败：', gl.getProgramInfoLog(prog));
    return false;
  }

  gl.useProgram(prog);

  loc = {
    aPos: gl.getAttribLocation(prog, 'aPos'),
    aNrm: gl.getAttribLocation(prog, 'aNrm'),
    uMVP: gl.getUniformLocation(prog, 'uMVP'),
    uModel: gl.getUniformLocation(prog, 'uModel'),
    uView: gl.getUniformLocation(prog, 'uView'),
    uColor: gl.getUniformLocation(prog, 'uColor'),
    uEye: gl.getUniformLocation(prog, 'uEye'),
    uPlayer: gl.getUniformLocation(prog, 'uPlayer'),
    uGlow: gl.getUniformLocation(prog, 'uGlow'),
    uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
    uFadeRadius: gl.getUniformLocation(prog, 'uFadeRadius')
  };

  gl.enable(gl.BLEND);
  // 预乘颜色的加色混合：src 已经是 col*a，直接加到目标上。
  // 若用 (SRC_ALPHA, ONE) 会再乘一次 alpha，亮度被平方，实机会明显偏暗。
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);

  resize();
  window.addEventListener('resize', resize, { passive: true });

  ok = true;
  console.info('[webgl] 实体显像已启用');
  return true;
}

function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.warn('[webgl] shader 编译失败：', gl.getShaderInfoLog(s));
    return null;
  }
  return s;
}

function resize() {
  if (!gl) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  gl.viewport(0, 0, canvas.width, canvas.height);
}

/* ------------------------- 上传 ------------------------- */

function upload(key, mesh) {
  if (vboCache.has(key)) return vboCache.get(key);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.pos, gl.STATIC_DRAW);

  const nbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, nbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.nrm, gl.STATIC_DRAW);

  const rec = { vbo, nbo, count: mesh.count };
  vboCache.set(key, rec);
  return rec;
}

/* ------------------------- 模型 ------------------------- */

/**
 * 每个模型返回 { mesh, color, glow }
 * 颜色沿用 2D 版的冷色调，只是改由 GL 着色。
 */

const COLORS = {
  metal: [0.36, 0.52, 0.70],
  tire: [0.18, 0.22, 0.28],
  panel: [0.32, 0.55, 0.75],
  post: [0.42, 0.46, 0.52],
  stone: [0.40, 0.47, 0.56],
  foliage: [0.24, 0.48, 0.36],
  lamp: [0.55, 0.78, 1.0],
  brick: [0.55, 0.48, 0.34],
  concrete: [0.36, 0.40, 0.46]
};

function buildBike(offsetX, cz, yaw) {
  const b = new Builder();
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const P = (x, y, z) => [offsetX + x * cos + z * sin, y, cz - x * sin + z * cos];

  const R = 0.325;

  for (const zc of [-0.42, 0.42]) {
    const c = P(0, R, zc);
    b.torusZ(c[0], c[1], c[2], R, 0.028, 12, 4);
  }

  const rHub = P(0, R, -0.42);
  const bracket = P(0, 0.30, -0.02);
  const seatTop = P(0, 0.74, -0.13);
  const headTop = P(0, 0.80, 0.33);
  const fHub = P(0, R, 0.42);

  b.tube(rHub, seatTop, 0.014, 0.012, 5);
  b.tube(rHub, bracket, 0.013, 0.016, 5);
  b.tube(bracket, seatTop, 0.016, 0.014, 5);
  b.tube(bracket, headTop, 0.018, 0.015, 5);
  b.tube(seatTop, headTop, 0.015, 0.014, 5);
  b.tube(headTop, fHub, 0.016, 0.012, 5);

  b.tube(P(-0.17, 0.86, 0.36), P(0.17, 0.86, 0.36), 0.012, 0.012, 5);

  const s = P(0, 0.775, -0.11);
  b.box(s[0], s[1], s[2], 0.10, 0.035, 0.17);

  return b;
}

function buildBikes(rect) {
  const [x, z, rw, rh] = rect;
  const b = new Builder();
  const cz = z + rh / 2;

  for (let i = 0; i < 3; i++) {
    const bx = x + (rw * (i + 0.5)) / 3;
    const one = buildBike(bx, cz, (i - 1) * 0.09);
    b.pos.push(...one.pos);
    b.nrm.push(...one.nrm);
  }

  return { mesh: b.build(), color: COLORS.metal, glow: 0.0 };
}

function buildSign(sign, baseY, topY) {
  const b = new Builder();
  const [sx, sz] = sign.pos;

  const dir = ((typeof sign.facing === 'number' ? sign.facing : 270) * Math.PI) / 180;
  const eastWest = Math.abs(Math.cos(dir)) > 0.5;

  const w = 1.1;
  const h = topY - baseY;
  const cy = (baseY + topY) / 2;

  b.box(sx, cy, sz, eastWest ? 0.05 : w, h, eastWest ? w : 0.05);

  for (const u of [-0.35, 0.35]) {
    const px = sx + (eastWest ? 0 : u);
    const pz = sz + (eastWest ? u : 0);
    b.tube([px, 0, pz], [px, baseY, pz], 0.032, 0.028, 7);
  }

  return { mesh: b.build(), color: COLORS.panel, glow: 0.15 };
}

function buildLamp(rect) {
  const [x, z, rw, rh] = rect;
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const H = 3.4;

  const b = new Builder();
  b.box(cx, 0.05, cz, 0.34, 0.10, 0.34);
  b.tube([cx, 0.08, cz], [cx, H, cz], 0.105, 0.07, 9);
  b.tube([cx, H, cz], [cx + 0.62, H + 0.02, cz], 0.05, 0.045, 7);
  b.box(cx + 0.53, H - 0.06, cz, 0.40, 0.14, 0.24);

  return { mesh: b.build(), color: COLORS.metal, glow: 0.0 };
}

function buildLampGlow(rect) {
  const [x, z, rw, rh] = rect;
  const cx = x + rw / 2;
  const cz = z + rh / 2;

  const b = new Builder();
  b.box(cx + 0.53, 3.4 - 0.14, cz, 0.34, 0.02, 0.18);

  return { mesh: b.build(), color: COLORS.lamp, glow: 1.0 };
}

function buildBin(rect) {
  const [x, z, rw, rh] = rect;
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const r = Math.min(rw, rh) * 0.42;

  const b = new Builder();
  b.tube([cx, 0.04, cz], [cx, 0.86, cz], r, r, 12);
  b.torusZ(cx, 0.86, cz, r, 0.02, 12, 4);
  b.torusZ(cx, 0.05, cz, r, 0.02, 12, 4);

  return { mesh: b.build(), color: COLORS.metal, glow: 0.0 };
}

function buildPlanter(rect) {
  const [x, z, rw, rh] = rect;
  const b = new Builder();

  const courses = [
    { y: 0.08, inset: 0.00, h: 0.16 },
    { y: 0.24, inset: 0.03, h: 0.16 },
    { y: 0.40, inset: 0.06, h: 0.14 }
  ];

  for (const c of courses) {
    b.box(x + rw / 2, c.y, z + rh / 2, rw - c.inset * 2, c.h, rh - c.inset * 2);
  }

  return { mesh: b.build(), color: COLORS.stone, glow: 0.0 };
}

function buildWall(rect) {
  const [x, z, rw, rh] = rect;
  const H = 3.0;

  const b = new Builder();
  b.box(x + rw / 2, H / 2, z + rh / 2, rw, H, rh);
  b.box(x + rw / 2, H + 0.06, z + rh / 2, rw + 0.12, 0.12, rh + 0.12);

  return { mesh: b.build(), color: COLORS.concrete, glow: 0.0 };
}

/** 未知物体：一个盒子 */
function buildFallback(rect, baseY, topY) {
  const [x, z, rw, rh] = rect;
  const b = new Builder();
  b.box(x + rw / 2, (baseY + topY) / 2, z + rh / 2, rw, topY - baseY, rh);
  return { mesh: b.build(), color: COLORS.stone, glow: 0.0 };
}

/* ------------------------- 盲道 ------------------------- */

function buildTactile(scene) {
  const b = new Builder();

  for (const path of scene.tactilePaths || []) {
    const pts = path.points || [];
    if (pts.length < 2) continue;

    const width = path.width || 1.2;
    const halfW = width / 2;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const bb = pts[i + 1];
      const dx = bb.x - a.x;
      const dz = bb.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;

      const ux = dx / len;
      const uz = dz / len;
      const px = -uz;
      const pz = ux;

      const segs = Math.max(1, Math.round(len));
      for (let k = 0; k < segs; k++) {
        const t0 = k / segs;
        const t1 = (k + 1) / segs;
        const cx = a.x + dx * (t0 + t1) / 2;
        const cz = a.z + dz * (t0 + t1) / 2;
        const sl = len / segs;

        // 底板（很薄，只要一层）
        const c1 = [cx - ux * sl / 2 + px * halfW, 0.012, cz - uz * sl / 2 + pz * halfW];
        const c2 = [cx + ux * sl / 2 + px * halfW, 0.012, cz + uz * sl / 2 + pz * halfW];
        const c3 = [cx + ux * sl / 2 - px * halfW, 0.012, cz + uz * sl / 2 - pz * halfW];
        const c4 = [cx - ux * sl / 2 - px * halfW, 0.012, cz - uz * sl / 2 - pz * halfW];
        b.quad(c1, c2, c3, c4);
      }

      // 四条纵向凸棱
      for (let r = 0; r < 4; r++) {
        const off = -halfW + (r + 0.5) * width / 4;
        const cx = a.x + dx / 2 + px * off;
        const cz = a.z + dz / 2 + pz * off;
        b.box(cx, 0.018, cz, Math.abs(ux) * len + 0.055, 0.012, Math.abs(uz) * len + 0.055);
      }
    }
  }

  return b.build();
}

export function tactileMeshFor(scene) {
  if (!ok) return null;
  if (tactileSceneId === scene.id && tactileMesh) return tactileMesh;
  tactileSceneId = scene.id;
  tactileMesh = buildTactile(scene);
  return tactileMesh;
}

/* ------------------------- 帧 ------------------------- */

let camera = { x: 0, z: 0, heading: 0 };

export function setCamera(p) {
  camera.x = p.x;
  camera.z = p.z;
  camera.heading = p.heading;
}

export function clear() {
  if (!ok) return;
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
}

/** 画一个模型（世界坐标网格） */
export function drawMesh(key, mesh, color, glow, alpha, fadeRadius = 999) {
  if (!ok || alpha <= 0.01) return;

  const rec = upload(key, mesh);

  const rad = (camera.heading * Math.PI) / 180;
  const cp = Math.cos((12 * Math.PI) / 180);
  const sp = Math.sin((12 * Math.PI) / 180);

  // 眼在玩家位置、1.6 米高；朝 heading 方向、俯 12°
  const eye = [camera.x, 1.6, camera.z];
  const dir = [
    Math.sin(rad) * cp,
    -sp,
    -Math.cos(rad) * cp
  ];
  const center = [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]];

  const view = lookAt(eye, center, [0, 1, 0]);
  const proj = perspective((62 * Math.PI) / 180, canvas.width / canvas.height, 0.1, 80);

  const model = ident();
  const mvp = mul(proj, mul(view, model));

  gl.bindBuffer(gl.ARRAY_BUFFER, rec.vbo);
  gl.enableVertexAttribArray(loc.aPos);
  gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, rec.nbo);
  gl.enableVertexAttribArray(loc.aNrm);
  gl.vertexAttribPointer(loc.aNrm, 3, gl.FLOAT, false, 0, 0);

  gl.uniformMatrix4fv(loc.uModel, false, model);
  gl.uniformMatrix4fv(loc.uMVP, false, mvp);
  gl.uniformMatrix4fv(loc.uView, false, view);
  gl.uniform3fv(loc.uColor, new Float32Array(color));
  gl.uniform3fv(loc.uEye, new Float32Array(eye));
  gl.uniform3fv(loc.uPlayer, new Float32Array([camera.x, 0, camera.z]));
  gl.uniform1f(loc.uGlow, glow);
  gl.uniform1f(loc.uAlpha, alpha);
  gl.uniform1f(loc.uFadeRadius, fadeRadius);

  gl.drawArrays(gl.TRIANGLES, 0, rec.count);
}

/** 按物体类型构建并缓存模型 */
export function modelFor(target) {
  if (!ok || !target) return null;

  const key = target.kind === 'sign'
    ? 'sign:' + target.sign.id
    : 'obs:' + target.id;

  if (vboCache.has('__model__' + key)) {
    return vboCache.get('__model__' + key);
  }

  let model = null;

  if (target.kind === 'sign') {
    model = buildSign(target.sign, target.baseY, target.topY);
  } else {
    const rect = target.rect;
    switch (target.id) {
      case 'bikes': model = buildBikes(rect); break;
      case 'lamp': model = buildLamp(rect); break;
      case 'bin': model = buildBin(rect); break;
      case 'planter': model = buildPlanter(rect); break;
      case 'teach_wall': model = buildWall(rect); break;
      default: model = buildFallback(rect, target.baseY, target.topY);
    }
  }

  if (model) vboCache.set('__model__' + key, model);
  return model;
}

/** 路灯的发光灯罩要单独画一层 */
export function lampGlowFor(target) {
  if (!ok || !target || target.id !== 'lamp') return null;
  const key = 'lampglow:' + target.id;
  if (vboCache.has(key)) return vboCache.get(key);
  const m = buildLampGlow(target.rect);
  vboCache.set(key, m);
  return m;
}

export default { init, clear, setCamera, drawMesh, modelFor, tactileMeshFor, lampGlowFor };
