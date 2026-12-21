/**
 * WebGL 显像层
 *
 * 透明画布，叠在黑底页面与 2D 声波层之间，只画实体模型与导盲砖。
 *
 * 光照（与验证页一致）：漫反射压低，靠边缘光与顶面天光读出体积，
 * 远处指数雾融进黑，最后做 Reinhard 软压缩。
 *
 * 一个模型由若干"部件"组成（车架/轮胎/灯罩…），每个部件有自己的颜色与自发光，
 * 所以自行车不再是通体一色。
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
  float rim = pow(1.0 - max(dot(n, V), 0.0), 2.2);
  float top = max(n.y, 0.0);
  // 补光：主光只照朝南/朝上的面，朝北/朝西的面几乎全黑（撞毁车从西边看就是这样不见的）
  float fill = max(dot(n, normalize(vec3(0.55, 0.18, -0.60))), 0.0);

  vec3 col = uColor * (0.05 + 0.42 * diff + 0.22 * top + 0.16 * fill);
  col += vec3(0.12, 0.28, 0.55) * rim * 0.80;
  col += uColor * uGlow * 0.85;

  float fog = 1.0 - exp(-pow(vDist * 0.10, 2.0));
  col = mix(col, vec3(0.004, 0.006, 0.012), clamp(fog, 0.0, 1.0));
  col = col / (1.0 + col);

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

/* ------------------------- 几何 ------------------------- */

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

  /** 水平圆环（桶口、底座这类绕 y 轴的圈） */
  torusY(cx, cy, cz, R, r, major = 16, minor = 4) {
    const p = (i, j) => {
      const a = (i / major) * Math.PI * 2;
      const b = (j / minor) * Math.PI * 2;
      const rr = R + Math.cos(b) * r;
      return [cx + Math.cos(a) * rr, cy + Math.sin(b) * r, cz + Math.sin(a) * rr];
    };

    for (let i = 0; i < major; i++) {
      for (let j = 0; j < minor; j++) {
        this.quad(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
      }
    }
  }

  /** 水平圆面（封口） */
  disk(cx, cy, cz, r, segs = 16) {
    const c = [cx, cy, cz];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const b = ((i + 1) / segs) * Math.PI * 2;
      this.tri(
        c,
        [cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r],
        [cx + Math.cos(b) * r, cy, cz + Math.sin(b) * r]
      );
    }
  }

  /** 带上下底的圆柱 */
  cylinder(cx, cy, cz, r, h, segs = 16) {
    this.tube([cx, cy, cz], [cx, cy + h, cz], r, r, segs);
    this.disk(cx, cy + h, cz, r, segs);
    this.disk(cx, cy, cz, r, segs);
  }

  /** 沿任意水平方向的长条：盲道砖的底板与凸棱都用它 */
  beam(cx, cy, cz, ux, uz, len, width, height) {
    const px = -uz;
    const pz = ux;
    const hl = len / 2;
    const hw = width / 2;

    const c = (su, sp, y) => [
      cx + ux * su * hl + px * sp * hw,
      y,
      cz + uz * su * hl + pz * sp * hw
    ];

    const y0 = cy;
    const y1 = cy + height;

    const v = [
      c(-1, -1, y0), c(1, -1, y0), c(1, 1, y0), c(-1, 1, y0),
      c(-1, -1, y1), c(1, -1, y1), c(1, 1, y1), c(-1, 1, y1)
    ];

    this.quad(v[0], v[1], v[2], v[3]);
    this.quad(v[4], v[5], v[6], v[7]);
    this.quad(v[0], v[1], v[5], v[4]);
    this.quad(v[1], v[2], v[6], v[5]);
    this.quad(v[2], v[3], v[7], v[6]);
    this.quad(v[3], v[0], v[4], v[7]);
  }

  build() {
    return {
      pos: new Float32Array(this.pos),
      nrm: new Float32Array(this.nrm),
      count: this.pos.length / 3
    };
  }
}

/** 把一次建模拆成多个部件，每个部件一种颜色 */
class Parts {
  constructor() {
    this.parts = [];
  }

  begin(color, glow = 0) {
    const b = new Builder();
    this.parts.push({ b, color, glow });
    return b;
  }

  finish() {
    return this.parts.map((p) => ({
      mesh: p.b.build(),
      color: p.color,
      glow: p.glow
    }));
  }
}

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let gl = null;
let prog = null;
let loc = null;
let ok = false;

const vboCache = new Map();
const modelCache = new Map();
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
    premultipliedAlpha: true,
    depth: true
  });

  if (!gl) {
    console.warn('[webgl] 这个浏览器没有 WebGL，实体显像关闭');
    return false;
  }

  // —— WebGL 上下文丢失 / 恢复（v10 #6「防失稳」）——
  // 上下文丢失后 preventDefault 一下，浏览器才可能把上下文还回来；
  // 恢复后旧的 shader/buffer 都失效，清缓存并重建（见 setupGL）。
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    ok = false;
    console.warn('[webgl] WebGL 上下文丢失，等待恢复…');
  }, false);

  canvas.addEventListener('webglcontextrestored', () => {
    console.info('[webgl] WebGL 上下文已恢复，重建着色器与缓冲');
    vboCache.clear();
    modelCache.clear();
    tactileMesh = null;
    tactileSceneId = null;
    try {
      if (setupGL()) console.info('[webgl] 显像已恢复');
    } catch (err) {
      console.warn('[webgl] 恢复失败：', err && err.message);
    }
  }, false);

  return setupGL();
}

/** 编译着色器 / 建 program / 取 uniform 位置 / 设 GL 状态（init 与 contextrestored 共用）。 */
function setupGL() {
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

function upload(mesh) {
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.pos, gl.STATIC_DRAW);

  const nbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, nbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.nrm, gl.STATIC_DRAW);

  return { vbo, nbo, count: mesh.count };
}

/* ------------------------- 配色 ------------------------- */

const C = {
  metal: [0.36, 0.52, 0.70],
  tire: [0.16, 0.20, 0.26],
  panel: [0.32, 0.55, 0.75],
  frame: [0.44, 0.50, 0.58],
  post: [0.42, 0.46, 0.52],
  stone: [0.40, 0.47, 0.56],
  foliage: [0.24, 0.50, 0.36],
  soil: [0.16, 0.13, 0.11],
  lamp: [0.58, 0.80, 1.0],
  brick: [0.55, 0.48, 0.34],
  concrete: [0.36, 0.40, 0.46],
  dark: [0.10, 0.12, 0.15],

  // —— 隐藏剧情地图（西门外 · 十字路口）——
  carPaint: [0.42, 0.46, 0.54],
  glass: [0.12, 0.17, 0.24],
  cone: [0.84, 0.30, 0.08],
  white: [0.76, 0.79, 0.84],
  tail: [0.78, 0.10, 0.10],
  amber: [0.86, 0.60, 0.12],
  green: [0.20, 0.70, 0.36],
  smoke: [0.26, 0.27, 0.30],
  window: [0.92, 0.82, 0.55],
  wood: [0.46, 0.34, 0.20]
};

/* ------------------------- 模型 ------------------------- */

const WHEEL_R = 0.325;

/**
 * 一辆自行车。
 * 轮胎/车架/坐垫分三个部件，辐条与牙盘用细管，尽量靠几何而不是贴图表达。
 */
function bikeParts(P, cx, cz, yaw) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const at = (x, y, z) => [cx + x * cos + z * sin, y, cz - x * sin + z * cos];

  const tireB = P.begin(C.tire);
  const frameB = P.begin(C.metal);
  const softB = P.begin(C.frame);
  const saddleB = P.begin(C.dark);

  for (const zc of [-0.42, 0.42]) {
    const c = at(0, WHEEL_R, zc);
    tireB.torusZ(c[0], c[1], c[2], WHEEL_R, 0.026, 14, 5);

    // 辐条：8 根细管
    const hub = at(0, WHEEL_R, zc);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rim = at(0, WHEEL_R + Math.sin(a) * WHEEL_R * 0.90, zc + Math.cos(a) * WHEEL_R * 0.90);
      softB.tube(hub, rim, 0.006, 0.004, 4);
    }
  }

  const rHub = at(0, WHEEL_R, -0.42);
  const bracket = at(0, 0.30, -0.02);
  const seatTop = at(0, 0.74, -0.13);
  const headTop = at(0, 0.80, 0.33);
  const fHub = at(0, WHEEL_R, 0.42);

  frameB.tube(rHub, seatTop, 0.014, 0.012, 6);
  frameB.tube(rHub, bracket, 0.013, 0.016, 6);
  frameB.tube(bracket, seatTop, 0.016, 0.014, 6);
  frameB.tube(bracket, headTop, 0.018, 0.015, 6);
  frameB.tube(seatTop, headTop, 0.015, 0.014, 6);
  frameB.tube(headTop, fHub, 0.016, 0.012, 6);

  // 前叉两片
  softB.tube(at(-0.036, 0.80, 0.33), at(-0.036, WHEEL_R, 0.42), 0.008, 0.007, 4);
  softB.tube(at(0.036, 0.80, 0.33), at(0.036, WHEEL_R, 0.42), 0.008, 0.007, 4);

  // 车把
  frameB.tube(at(-0.17, 0.86, 0.36), at(0.17, 0.86, 0.36), 0.012, 0.012, 6);
  softB.tube(at(-0.17, 0.86, 0.36), at(-0.19, 0.84, 0.30), 0.010, 0.010, 4);
  softB.tube(at(0.17, 0.86, 0.36), at(0.19, 0.84, 0.30), 0.010, 0.010, 4);

  // 坐垫
  const s = at(0, 0.775, -0.11);
  saddleB.box(s[0], s[1], s[2], 0.10, 0.035, 0.17);

  // 牙盘 + 曲柄
  const ring = at(0.06, 0.30, -0.02);
  softB.tube([ring[0] - 0.004, ring[1], ring[2]], [ring[0] + 0.004, ring[1], ring[2]], 0.09, 0.09, 10);
  softB.tube([ring[0], ring[1], ring[2]], at(0.12, 0.22, -0.02), 0.008, 0.008, 4);
  softB.box(...at(0.12, 0.22, -0.02), 0.04, 0.012, 0.09);
}

function buildBikes(rect) {
  const P = new Parts();
  const [x, z, rw, rh] = rect;
  const cz = z + rh / 2;

  for (let i = 0; i < 3; i++) {
    const bx = x + (rw * (i + 0.5)) / 3;
    // 车头朝东西（垂直于来路）：从人行道看过去是整车侧影（两轮 + 车架三角），
    // 原来几乎是正对车尾，只剩几根竖线，根本认不出是自行车。
    bikeParts(P, bx, cz + (i - 1) * 0.22, Math.PI / 2 + (i - 1) * 0.12);
  }

  return P.finish();
}

function buildSign(sign, baseY, topY) {
  const P = new Parts();
  const [sx, sz] = sign.pos;

  const dir = ((typeof sign.facing === 'number' ? sign.facing : 270) * Math.PI) / 180;
  const eastWest = Math.abs(Math.cos(dir)) > 0.5;

  const w = 1.1;
  const h = topY - baseY;
  const cy = (baseY + topY) / 2;

  const panel = P.begin(C.panel, 0.12);
  panel.box(sx, cy, sz, eastWest ? 0.05 : w, h, eastWest ? w : 0.05);

  const frame = P.begin(C.frame);
  frame.box(sx, cy, sz, eastWest ? 0.07 : w + 0.07, h + 0.07, eastWest ? w + 0.07 : 0.07);

  const posts = P.begin(C.post);
  for (const u of [-0.35, 0.35]) {
    const px = sx + (eastWest ? 0 : u);
    const pz = sz + (eastWest ? u : 0);
    posts.tube([px, 0, pz], [px, baseY, pz], 0.032, 0.028, 7);
    posts.box(px, 0.02, pz, 0.14, 0.04, 0.14);
  }

  return P.finish();
}

function buildLamp(rect) {
  const P = new Parts();
  const [x, z, rw, rh] = rect;
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const H = 3.4;

  const metal = P.begin(C.metal);
  metal.box(cx, 0.05, cz, 0.34, 0.10, 0.34);
  metal.tube([cx, 0.08, cz], [cx, H, cz], 0.105, 0.07, 10);
  metal.tube([cx, H, cz], [cx + 0.62, H + 0.02, cz], 0.05, 0.045, 7);
  metal.box(cx + 0.53, H - 0.06, cz, 0.40, 0.14, 0.24);

  const lens = P.begin(C.lamp, 1.0);
  lens.box(cx + 0.53, H - 0.14, cz, 0.34, 0.02, 0.18);

  return P.finish();
}

function buildBin(rect) {
  const P = new Parts();
  const [x, z, rw, rh] = rect;
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const r = Math.min(rw, rh) * 0.42;
  const H = 0.84;

  // 桶身：带上下底的圆柱。之前是开口管，从上方能看见内壁
  const body = P.begin(C.metal);
  body.cylinder(cx, 0.05, cz, r, H - 0.05, 16);

  // 上下两道桶箍：水平圆环。
  // 之前误用了 torusZ（绕 x 轴），在桶口上是个竖着的圈，看着像穿了个环。
  const rim = P.begin(C.frame);
  rim.torusY(cx, H, cz, r, 0.022, 16, 4);
  rim.torusY(cx, 0.08, cz, r, 0.022, 16, 4);

  // 盖子：略大一圈的圆台 + 顶面，形状跟着桶走（原来是方盒子盖圆桶）
  const lid = P.begin(C.dark);
  lid.tube([cx, H, cz], [cx, H + 0.06, cz], r * 1.04, r * 0.92, 16);
  lid.disk(cx, H + 0.06, cz, r * 0.92, 16);

  // 盖上的小把手
  lid.box(cx, H + 0.10, cz, 0.10, 0.03, 0.03);

  return P.finish();
}

function buildPlanter(rect) {
  const P = new Parts();
  const [x, z, rw, rh] = rect;

  const stone = P.begin(C.stone);
  for (const c of [
    { y: 0.08, inset: 0.00, h: 0.16 },
    { y: 0.24, inset: 0.03, h: 0.16 },
    { y: 0.40, inset: 0.06, h: 0.14 }
  ]) {
    stone.box(x + rw / 2, c.y, z + rh / 2, rw - c.inset * 2, c.h, rh - c.inset * 2);
  }

  const soil = P.begin(C.soil);
  soil.box(x + rw / 2, 0.46, z + rh / 2, rw - 0.18, 0.03, rh - 0.18);

  const leaf = P.begin(C.foliage);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    const bx = x + rw / 2 + Math.cos(a) * rw * 0.22;
    const bz = z + rh / 2 + Math.sin(a) * rh * 0.22;
    const tip = [bx + Math.cos(a) * 0.10, 0.92, bz + Math.sin(a) * 0.10];
    leaf.tube([bx, 0.46, bz], tip, 0.012, 0.004, 4);
  }

  return P.finish();
}

function buildWall(rect) {
  const P = new Parts();
  const [x, z, rw, rh] = rect;
  const H = 3.0;

  const wall = P.begin(C.concrete);
  wall.box(x + rw / 2, H / 2, z + rh / 2, rw, H, rh);

  const trim = P.begin(C.stone);
  trim.box(x + rw / 2, H + 0.06, z + rh / 2, rw + 0.12, 0.12, rh + 0.12);

  const dark = P.begin(C.dark);
  dark.box(x + rw * 0.5, 1.05, z + rh + 0.03, rw * 0.36, 2.1, 0.06);
  for (const u of [0.16, 0.84]) {
    dark.box(x + rw * u, 1.55, z + rh + 0.03, rw * 0.15, 0.8, 0.05);
  }

  return P.finish();
}

function buildFallback(rect, baseY, topY) {
  const P = new Parts();
  const [x, z, rw, rh] = rect;
  const b = P.begin(C.stone);
  b.box(x + rw / 2, (baseY + topY) / 2, z + rh / 2, rw, topY - baseY, rh);
  return P.finish();
}

/* ------------------------- 恐怖地图道具 ------------------------- */

/**
 * 「西门外 · 十字路口」的建模（content/scene_horror.json）。
 *
 * 约定：id 以 `h_` 开头 → modelFor 交给 buildHorrorModel 分派。
 * 每个 builder 只吃 rect = [x, z, w, h]（和障碍物共用同一份数据，不另存坐标）。
 * 长条物体（车、护栏、长椅、公交站）按 w >= h 决定横放还是竖放。
 */

function hCenter(rect) {
  const [x, z, w, h] = rect;
  return { x, z, w, h, cx: x + w / 2, cz: z + h / 2 };
}

/** 车辆。wrecked=true：缺一个轮、车头塌、车尾翘、冒烟。 */
function buildCar(rect, wrecked = false) {
  const P = new Parts();
  const { cx, cz, w, h } = hCenter(rect);
  const alongX = w >= h;
  const L = alongX ? w : h;
  const W = alongX ? h : w;

  const ax = alongX ? 1 : 0;
  const az = alongX ? 0 : 1;

  const at = (u, v) => [cx + ax * u + (alongX ? 0 : v), cz + az * u + (alongX ? v : 0)];

  const paint = P.begin(C.carPaint);
  const glass = P.begin(C.glass);
  const tire = P.begin(C.tire);
  const head = P.begin(C.lamp, 1.0);
  const tail = P.begin(C.tail, 0.8);
  const dark = P.begin(C.dark);

  const bx = (b, u, y, v, lu, ly, lv) => {
    const [px, pz] = at(u, v);
    if (alongX) b.box(px, y, pz, lu, ly, lv);
    else b.box(px, y, pz, lv, ly, lu);
  };

  const drop = wrecked ? 0.1 : 0;

  bx(paint, 0, 0.58 - drop, 0, L * 0.94, 0.5, W * 0.98);      // 车身
  bx(glass, -0.2, 1.08 - drop, 0, L * 0.46, 0.5, W * 0.84);   // 车舱
  bx(paint, -0.2, 1.36 - drop, 0, L * 0.42, 0.06, W * 0.8);   // 车顶

  if (wrecked) {
    bx(paint, L * 0.36, 0.42, 0, L * 0.22, 0.28, W * 0.9);     // 塌掉的车头
    bx(paint, -L * 0.44, 0.68, 0, L * 0.1, 0.18, W * 0.94);    // 翘起的车尾
  }

  for (const s of [-1, 1]) {
    bx(head, L * 0.45, 0.62 - drop, s * W * 0.3, 0.1, 0.12, 0.2);
    bx(tail, -L * 0.45, 0.64 - drop, s * W * 0.3, 0.1, 0.12, 0.18);
  }

  const wheelU = [-L * 0.31, L * 0.31];
  const wheelV = [-W * 0.44, W * 0.44];

  wheelU.forEach((u, iu) => {
    wheelV.forEach((v, iv) => {
      if (wrecked && iu === 0 && iv === 0) return;   // 撞掉一个轮子
      const [px1, pz1] = at(u, v - 0.11);
      const [px2, pz2] = at(u, v + 0.11);
      tire.tube([px1, 0.33 - drop * 0.5, pz1], [px2, 0.33 - drop * 0.5, pz2], 0.33, 0.33, 12);
    });
  });

  bx(dark, L * 0.48, 0.45 - drop, 0, 0.08, 0.2, W * 0.9);     // 前保险杠
  bx(dark, -L * 0.48, 0.45 - drop, 0, 0.08, 0.2, W * 0.9);    // 后保险杠

  if (wrecked) {
    const smoke = P.begin(C.smoke, 0.1);
    const [sx, sz] = at(L * 0.3, 0);
    smoke.box(sx, 1.2, sz, 0.5, 0.55, 0.5);
    smoke.box(sx + 0.1, 1.8, sz - 0.1, 0.72, 0.55, 0.7);
    smoke.box(sx + 0.25, 2.5, sz - 0.2, 0.95, 0.6, 0.95);
    smoke.box(sx + 0.45, 3.3, sz - 0.3, 1.2, 0.65, 1.2);
  }

  return P.finish();
}

/** 路锥：方形底座 + 锥体 + 白色反光带 */
function buildCone(rect) {
  const P = new Parts();
  const { cx, cz } = hCenter(rect);

  const orange = P.begin(C.cone, 0.18);
  orange.box(cx, 0.02, cz, 0.38, 0.04, 0.38);
  orange.tube([cx, 0.04, cz], [cx, 0.66, cz], 0.155, 0.022, 10);

  const band = P.begin(C.white, 0.22);
  band.tube([cx, 0.28, cz], [cx, 0.4, cz], 0.122, 0.096, 10);

  return P.finish();
}

/** 护栏：立柱 + 上下两道横杆 */
function buildGuard(rect) {
  const P = new Parts();
  const { x, z, w, h, cx, cz } = hCenter(rect);
  const alongX = w >= h;
  const len = alongX ? w : h;

  const metal = P.begin(C.frame);

  const n = Math.max(2, Math.round(len / 1.6));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const px = alongX ? x + w * t : cx;
    const pz = alongX ? cz : z + h * t;
    metal.box(px, 0.45, pz, 0.06, 0.9, 0.06);
  }

  for (const y of [0.72, 0.46]) {
    const a = alongX ? [x, y, cz] : [cx, y, z];
    const b = alongX ? [x + w, y, cz] : [cx, y, z + h];
    metal.tube(a, b, y > 0.6 ? 0.035 : 0.03, y > 0.6 ? 0.035 : 0.03, 6);
  }

  return P.finish();
}

/** 长椅：坐面 + 靠背 + 四条腿 */
function buildBench(rect) {
  const P = new Parts();
  const { cx, cz, w, h } = hCenter(rect);
  const alongX = w >= h;
  const len = Math.max(w, h);
  const depth = Math.min(w, h);

  const wood = P.begin(C.wood);
  const metal = P.begin(C.post);

  const bx = (b, du, y, dv, lu, ly, lv) => {
    b.box(cx + (alongX ? du : dv), y, cz + (alongX ? dv : du),
      alongX ? lu : lv, ly, alongX ? lv : lu);
  };

  bx(wood, 0, 0.46, 0, len, 0.08, depth);                 // 坐面
  bx(wood, 0, 0.78, -depth * 0.4, len, 0.55, 0.07);       // 靠背

  for (const su of [-1, 1]) {
    for (const sv of [-1, 1]) {
      bx(metal, su * len * 0.4, 0.21, sv * depth * 0.3, 0.07, 0.42, 0.07);
    }
  }

  return P.finish();
}

/** 公交站牌：立杆 + 牌面 + 候车亭顶 */
function buildBusStop(rect) {
  const P = new Parts();
  const { cx, cz, w, h } = hCenter(rect);
  const alongX = w >= h;
  const len = Math.max(w, h);

  const post = P.begin(C.post);
  post.tube([cx, 0, cz], [cx, 2.55, cz], 0.055, 0.04, 8);

  const panel = P.begin(C.panel, 0.16);
  panel.box(cx, 2.2, cz + 0.04, 0.78, 0.5, 0.06);

  const metal = P.begin(C.metal);
  metal.tube([cx, 2.45, cz], [cx, 2.45, cz + (alongX ? 0.2 : 0.2)], 0.05, 0.05, 6);
  metal.box(cx, 2.56, cz, alongX ? len : 1.2, 0.08, alongX ? 1.2 : len);

  return P.finish();
}

/** 路牌：立杆 + 蓝白方形牌 */
function buildRoadSign(rect) {
  const P = new Parts();
  const { cx, cz } = hCenter(rect);

  const post = P.begin(C.post);
  post.tube([cx, 0, cz], [cx, 2.5, cz], 0.05, 0.04, 8);

  const plate = P.begin(C.panel, 0.2);
  plate.box(cx, 2.25, cz, 0.72, 0.72, 0.05);

  const mark = P.begin(C.white, 0.1);
  mark.box(cx, 2.25, cz + 0.04, 0.38, 0.07, 0.02);
  mark.box(cx, 2.25, cz + 0.04, 0.07, 0.38, 0.02);

  return P.finish();
}

/** 信号灯：杆 + 挑臂 + 灯箱 + 红黄绿三灯 */
function buildTrafficLight(rect) {
  const P = new Parts();
  const { cx, cz } = hCenter(rect);

  const post = P.begin(C.post);
  post.tube([cx, 0, cz], [cx, 3.2, cz], 0.07, 0.06, 8);
  post.tube([cx, 3.1, cz], [cx + 0.55, 3.1, cz], 0.045, 0.045, 6);

  const box = P.begin(C.dark);
  box.box(cx + 0.55, 2.78, cz, 0.24, 0.78, 0.24);

  const red = P.begin(C.tail, 1.0);
  red.box(cx + 0.55, 3.05, cz + 0.14, 0.17, 0.17, 0.03);

  const amber = P.begin(C.amber, 0.25);
  amber.box(cx + 0.55, 2.8, cz + 0.14, 0.17, 0.17, 0.03);

  const green = P.begin(C.green, 0.2);
  green.box(cx + 0.55, 2.55, cz + 0.14, 0.17, 0.17, 0.03);

  return P.finish();
}

/** 北侧的楼：体块 + 亮着灯的窗 + 檐口 */
function buildBuilding(rect) {
  const P = new Parts();
  const { x, z, w, h, cx, cz } = hCenter(rect);
  const H = 9;

  const body = P.begin(C.concrete);
  body.box(cx, H / 2, cz, w, H, h);

  const roof = P.begin(C.stone);
  roof.box(cx, H + 0.25, cz, w + 0.4, 0.5, h + 0.4);

  const win = P.begin(C.window, 0.5);
  for (let row = 0; row < 3; row++) {
    const y = 1.8 + row * 2.3;
    for (let i = 0; i < Math.floor(w / 2.4); i++) {
      const wx = x + 1.2 + i * 2.4;
      win.box(wx, y, z + h + 0.03, 1.25, 1.15, 0.06);
    }
  }

  return P.finish();
}

/** 碎片：几块散落的玻璃/车壳 */
function buildDebris(rect) {
  const P = new Parts();
  const { x, z, w, h, cx, cz } = hCenter(rect);

  const glass = P.begin(C.glass);
  const metal = P.begin(C.frame);

  let seed = 7;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

  for (let i = 0; i < 9; i++) {
    const px = x + rnd() * w;
    const pz = z + rnd() * h;
    const s = 0.06 + rnd() * 0.14;
    if (i % 3 === 0) glass.box(px, 0.02, pz, s * 2, 0.03, s);
    else metal.box(px, 0.02, pz, s, 0.04, s * 1.4);
  }

  return P.finish();
}

function buildHorrorModel(id, rect) {
  if (!id || id.slice(0, 2) !== 'h_') return null;

  if (id === 'h_wreck') return buildCar(rect, true);
  if (id.indexOf('h_car') === 0) return buildCar(rect, false);
  if (id.indexOf('h_cone') === 0) return buildCone(rect);
  if (id.indexOf('h_guard') === 0) return buildGuard(rect);
  if (id === 'h_bench') return buildBench(rect);
  if (id === 'h_busstop') return buildBusStop(rect);
  if (id === 'h_roadsign') return buildRoadSign(rect);
  if (id === 'h_light') return buildTrafficLight(rect);
  if (id === 'h_building') return buildBuilding(rect);
  if (id === 'h_debris') return buildDebris(rect);
  if (id.indexOf('h_lamp') === 0) return buildLamp(rect);
  if (id === 'h_bin') return buildBin(rect);
  if (id === 'h_planter') return buildPlanter(rect);

  return null;
}

/* ------------------------- 盲道 ------------------------- */

/**
 * 导盲砖。
 *
 * 按真实的铺法做：
 *   · 每块砖 30×30 cm，砖与砖之间留 8 mm 缝（缝里露出下面的路面，形成分格）
 *   · 行进方向铺 4 条纵向凸棱（约 55 mm 宽、8 mm 高），棱两端也留缝
 *   · 折角处换成"圆点提示砖"：3×3 的圆点，提示"这里要转"
 *
 * 分成底板 / 凸棱 / 圆点三个部件，各自有颜色 —— 底板暗一点，
 * 凸棱和圆点被摸得发亮，所以更亮。
 */
const TILE_LEN = 0.30;
const BAR_W = 0.055;
const BAR_H = 0.008;
const BASE_H = 0.012;
const GROUT = 0.008;

function buildTactile(scene) {
  const base = new Builder();
  const bars = new Builder();
  const dots = new Builder();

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

      const tiles = Math.max(1, Math.round(len / TILE_LEN));
      const step = len / tiles;

      for (let k = 0; k < tiles; k++) {
        const t = (k + 0.5) / tiles;
        const cx = a.x + dx * t;
        const cz = a.z + dz * t;

        // 底板：四周各缩进一点，缝就出来了
        base.beam(cx, 0.004, cz, ux, uz, step - GROUT, width - GROUT, BASE_H);

        // 4 条纵向凸棱
        for (let r = 0; r < 4; r++) {
          const off = -halfW + (r + 0.5) * width / 4;
          bars.beam(
            cx + px * off, 0.004 + BASE_H, cz + pz * off,
            ux, uz, step - 0.03, BAR_W, BAR_H
          );
        }
      }

      // 折角：铺一块圆点提示砖
      if (i < pts.length - 2) {
        for (let gx = -1; gx <= 1; gx++) {
          for (let gz = -1; gz <= 1; gz++) {
            const dxp = bb.x + gx * 0.085;
            const dzp = bb.z + gz * 0.085;
            dots.tube([dxp, 0.016, dzp], [dxp, 0.024, dzp], 0.026, 0.023, 8);
            dots.disk(dxp, 0.024, dzp, 0.023, 8);
          }
        }
      }
    }
  }

  const parts = [
    { mesh: base.build(), color: [0.46, 0.40, 0.26], glow: 0.0 },
    { mesh: bars.build(), color: [0.66, 0.56, 0.34], glow: 0.10 },
    { mesh: dots.build(), color: [0.70, 0.58, 0.36], glow: 0.14 }
  ];

  // —— 路面标线（只在 scene.json 带 marks 时生成）：斑马线 / 车道虚线 ——
  const marks = (scene.json && scene.json.marks) || [];
  if (marks.length) {
    const white = new Builder();
    const yellow = new Builder();

    for (const m of marks) {
      if (m.type === 'crosswalk' && Array.isArray(m.rect)) {
        const [mx, mz, mw, mh] = m.rect;
        const n = m.stripes || 8;
        const step = mh / n;
        for (let i = 0; i < n; i++) {
          white.beam(mx + mw / 2, 0.010, mz + (i + 0.5) * step, 0, 1, step * 0.55, mw * 0.96, 0.004);
        }
      } else if (m.type === 'laneDashes') {
        for (let mx = m.from; mx < m.to; mx += m.dash + m.gap) {
          yellow.beam(mx + m.dash / 2, 0.010, m.z, 1, 0, m.dash, m.width, 0.004);
        }
      }
    }

    parts.push({ mesh: white.build(), color: [0.82, 0.84, 0.86], glow: 0.05 });
    parts.push({ mesh: yellow.build(), color: [0.80, 0.66, 0.28], glow: 0.05 });
  }

  // —— 环境地面：混凝土 / 草地 ——
  // 以前敲杖只照得亮盲道砖，一离开盲道就"没有环境"了。
  // 现在把 scene.json 里所有 rect 类型的地面也铺成 2m 见方的格子，
  // 由 sonar 的 reveal 半径一起点亮（比盲道砖照得远：整圈 CANE_RANGE）。
  const groundConcrete = new Builder();
  const groundGrass = new Builder();
  const CELL = 2.0;
  const GAP = 0.06;

  for (const r of (scene.rects || [])) {
    if (!r || !Array.isArray(r.rect)) continue;
    const [rx, rz, rw, rh] = r.rect;
    if (!(rw > 0) || !(rh > 0)) continue;

    let b = null;
    if (r.type === 'concrete') b = groundConcrete;
    else if (r.type === 'grass') b = groundGrass;
    if (!b) continue;

    const cols = Math.max(1, Math.ceil(rw / CELL));
    const rows = Math.max(1, Math.ceil(rh / CELL));
    const cw = rw / cols;
    const ch = rh / rows;

    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const x0 = rx + i * cw + GAP / 2;
        const z0 = rz + j * ch + GAP / 2;
        const x1 = rx + (i + 1) * cw - GAP / 2;
        const z1 = rz + (j + 1) * ch - GAP / 2;
        b.quad([x0, 0.003, z0], [x0, 0.003, z1], [x1, 0.003, z1], [x1, 0.003, z0]);
      }
    }
  }

  const gcMesh = groundConcrete.build();
  if (gcMesh.count > 0) {
    parts.push({
      mesh: gcMesh, color: [0.50, 0.58, 0.70], glow: 0.02,
      ground: true, alphaMul: 0.78
    });
  }
  const ggMesh = groundGrass.build();
  if (ggMesh.count > 0) {
    parts.push({
      mesh: ggMesh, color: [0.30, 0.58, 0.38], glow: 0.02,
      ground: true, alphaMul: 0.78
    });
  }

  return parts;
}

export function tactileMeshFor(scene) {
  if (!ok) return null;
  if (tactileSceneId === scene.id && tactileMesh) return tactileMesh;
  tactileSceneId = scene.id;
  tactileMesh = buildTactile(scene);
  return tactileMesh;
}

/* ------------------------- 帧 ------------------------- */

const camera = { x: 0, z: 0, heading: 0 };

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

export function drawMesh(mesh, color, glow, alpha, fadeRadius = 999) {
  if (!ok || alpha <= 0.01 || !mesh) return;

  if (!mesh.__gpu) mesh.__gpu = upload(mesh);
  const rec = mesh.__gpu;

  const rad = (camera.heading * Math.PI) / 180;
  const cp = Math.cos((12 * Math.PI) / 180);
  const sp = Math.sin((12 * Math.PI) / 180);

  const eye = [camera.x, 1.6, camera.z];
  const dir = [Math.sin(rad) * cp, -sp, -Math.cos(rad) * cp];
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

/** 目标对应的部件数组：[{ mesh, color, glow }] */
export function modelFor(target) {
  if (!ok || !target) return null;

  const key = target.kind === 'sign'
    ? 'sign:' + target.sign.id
    : 'obs:' + target.id;

  if (modelCache.has(key)) return modelCache.get(key);

  let parts = null;

  if (target.kind === 'sign') {
    parts = buildSign(target.sign, target.baseY, target.topY);
  } else {
    const rect = target.rect;
    switch (target.id) {
      case 'bikes': parts = buildBikes(rect); break;
      case 'lamp': parts = buildLamp(rect); break;
      case 'bin': parts = buildBin(rect); break;
      case 'planter': parts = buildPlanter(rect); break;
      case 'teach_wall': parts = buildWall(rect); break;
      default: {
        const horror = buildHorrorModel(target.id, rect);
        parts = horror || buildFallback(rect, target.baseY, target.topY);
      }
    }
  }

  modelCache.set(key, parts);
  return parts;
}

export default { init, clear, setCamera, drawMesh, modelFor, tactileMeshFor };
