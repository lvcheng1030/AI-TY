/**
 * WebGL 鏄惧儚灞?
 *
 * 閫忔槑鐢诲竷锛屽彔鍦ㄩ粦搴曢〉闈笌 2D 澹版尝灞備箣闂达紝鍙敾瀹炰綋妯″瀷涓庡鐩茬爾銆?
 *
 * 鍏夌収锛堜笌楠岃瘉椤典竴鑷达級锛氭极鍙嶅皠鍘嬩綆锛岄潬杈圭紭鍏変笌椤堕潰澶╁厜璇诲嚭浣撶Н锛?
 * 杩滃鎸囨暟闆捐瀺杩涢粦锛屾渶鍚庡仛 Reinhard 杞帇缂┿€?
 *
 * 涓€涓ā鍨嬬敱鑻ュ共"閮ㄤ欢"缁勬垚锛堣溅鏋?杞儙/鐏僵鈥︼級锛屾瘡涓儴浠舵湁鑷繁鐨勯鑹蹭笌鑷彂鍏夛紝
 * 鎵€浠ヨ嚜琛岃溅涓嶅啀鏄€氫綋涓€鑹层€?
 */

/* ------------------------- 鐫€鑹插櫒 ------------------------- */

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

  vec3 col = uColor * (0.04 + 0.42 * diff + 0.22 * top);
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

/* ------------------------- 鐭╅樀 ------------------------- */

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

/* ------------------------- 鍑犱綍 ------------------------- */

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

  /** 姘村钩鍦嗙幆锛堟《鍙ｃ€佸簳搴ц繖绫荤粫 y 杞寸殑鍦堬級 */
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

  /** 姘村钩鍦嗛潰锛堝皝鍙ｏ級 */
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

  /** 甯︿笂涓嬪簳鐨勫渾鏌?*/
  cylinder(cx, cy, cz, r, h, segs = 16) {
    this.tube([cx, cy, cz], [cx, cy + h, cz], r, r, segs);
    this.disk(cx, cy + h, cz, r, segs);
    this.disk(cx, cy, cz, r, segs);
  }

  /** 娌夸换鎰忔按骞虫柟鍚戠殑闀挎潯锛氱洸閬撶爾鐨勫簳鏉夸笌鍑告１閮界敤瀹?*/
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

/** 鎶婁竴娆″缓妯℃媶鎴愬涓儴浠讹紝姣忎釜閮ㄤ欢涓€绉嶉鑹?*/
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

/* ------------------------- 鐘舵€?------------------------- */

let canvas = null;
let gl = null;
let prog = null;
let loc = null;
let ok = false;

const vboCache = new Map();
const modelCache = new Map();
let tactileMesh = null;
let tactileSceneId = null;

/* ------------------------- 鍒濆鍖?------------------------- */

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
    console.warn('[webgl] 杩欎釜娴忚鍣ㄦ病鏈?WebGL锛屽疄浣撴樉鍍忓叧闂?);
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
    console.warn('[webgl] 閾炬帴澶辫触锛?, gl.getProgramInfoLog(prog));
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
  console.info('[webgl] 瀹炰綋鏄惧儚宸插惎鐢?);
  return true;
}

function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.warn('[webgl] shader 缂栬瘧澶辫触锛?, gl.getShaderInfoLog(s));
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

/* ------------------------- 閰嶈壊 ------------------------- */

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

  // 鈥斺€?闅愯棌鍓ф儏鍦板浘锛堣タ闂ㄥ 路 鍗佸瓧璺彛锛夆€斺€?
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

/* ------------------------- 妯″瀷 ------------------------- */

const WHEEL_R = 0.325;

/**
 * 涓€杈嗚嚜琛岃溅銆?
 * 杞儙/杞︽灦/鍧愬灚鍒嗕笁涓儴浠讹紝杈愭潯涓庣墮鐩樼敤缁嗙锛屽敖閲忛潬鍑犱綍鑰屼笉鏄创鍥捐〃杈俱€?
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

    // 杈愭潯锛? 鏍圭粏绠?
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

  // 鍓嶅弶涓ょ墖
  softB.tube(at(-0.036, 0.80, 0.33), at(-0.036, WHEEL_R, 0.42), 0.008, 0.007, 4);
  softB.tube(at(0.036, 0.80, 0.33), at(0.036, WHEEL_R, 0.42), 0.008, 0.007, 4);

  // 杞︽妸
  frameB.tube(at(-0.17, 0.86, 0.36), at(0.17, 0.86, 0.36), 0.012, 0.012, 6);
  softB.tube(at(-0.17, 0.86, 0.36), at(-0.19, 0.84, 0.30), 0.010, 0.010, 4);
  softB.tube(at(0.17, 0.86, 0.36), at(0.19, 0.84, 0.30), 0.010, 0.010, 4);

  // 鍧愬灚
  const s = at(0, 0.775, -0.11);
  saddleB.box(s[0], s[1], s[2], 0.10, 0.035, 0.17);

  // 鐗欑洏 + 鏇叉焺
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
    bikeParts(P, bx, cz, (i - 1) * 0.09);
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

  // 妗惰韩锛氬甫涓婁笅搴曠殑鍦嗘煴銆備箣鍓嶆槸寮€鍙ｇ锛屼粠涓婃柟鑳界湅瑙佸唴澹?
  const body = P.begin(C.metal);
  body.cylinder(cx, 0.05, cz, r, H - 0.05, 16);

  // 涓婁笅涓ら亾妗剁畭锛氭按骞冲渾鐜€?
  // 涔嬪墠璇敤浜?torusZ锛堢粫 x 杞达級锛屽湪妗跺彛涓婃槸涓珫鐫€鐨勫湀锛岀湅鐫€鍍忕┛浜嗕釜鐜€?
  const rim = P.begin(C.frame);
  rim.torusY(cx, H, cz, r, 0.022, 16, 4);
  rim.torusY(cx, 0.08, cz, r, 0.022, 16, 4);

  // 鐩栧瓙锛氱暐澶т竴鍦堢殑鍦嗗彴 + 椤堕潰锛屽舰鐘惰窡鐫€妗惰蛋锛堝師鏉ユ槸鏂圭洅瀛愮洊鍦嗘《锛?
  const lid = P.begin(C.dark);
  lid.tube([cx, H, cz], [cx, H + 0.06, cz], r * 1.04, r * 0.92, 16);
  lid.disk(cx, H + 0.06, cz, r * 0.92, 16);

  // 鐩栦笂鐨勫皬鎶婃墜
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

/* ------------------------- 鎭愭€栧湴鍥鹃亾鍏?------------------------- */

/**
 * 銆岃タ闂ㄥ 路 鍗佸瓧璺彛銆嶇殑寤烘ā锛坈ontent/scene_horror.json锛夈€?
 *
 * 绾﹀畾锛歩d 浠?`h_` 寮€澶?鈫?modelFor 浜ょ粰 buildHorrorModel 鍒嗘淳銆?
 * 姣忎釜 builder 鍙悆 rect = [x, z, w, h]锛堝拰闅滅鐗╁叡鐢ㄥ悓涓€浠芥暟鎹紝涓嶅彟瀛樺潗鏍囷級銆?
 * 闀挎潯鐗╀綋锛堣溅銆佹姢鏍忋€侀暱妞呫€佸叕浜ょ珯锛夋寜 w >= h 鍐冲畾妯斁杩樻槸绔栨斁銆?
 */

function hCenter(rect) {
  const [x, z, w, h] = rect;
  return { x, z, w, h, cx: x + w / 2, cz: z + h / 2 };
}

/** 杞﹁締銆倃recked=true锛氱己涓€涓疆銆佽溅澶村銆佽溅灏剧繕銆佸啋鐑熴€?*/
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

  bx(paint, 0, 0.58 - drop, 0, L * 0.94, 0.5, W * 0.98);      // 杞﹁韩
  bx(glass, -0.2, 1.08 - drop, 0, L * 0.46, 0.5, W * 0.84);   // 杞﹁埍
  bx(paint, -0.2, 1.36 - drop, 0, L * 0.42, 0.06, W * 0.8);   // 杞﹂《

  if (wrecked) {
    bx(paint, L * 0.36, 0.42, 0, L * 0.22, 0.28, W * 0.9);     // 濉屾帀鐨勮溅澶?
    bx(paint, -L * 0.44, 0.68, 0, L * 0.1, 0.18, W * 0.94);    // 缈樿捣鐨勮溅灏?
  }

  for (const s of [-1, 1]) {
    bx(head, L * 0.45, 0.62 - drop, s * W * 0.3, 0.1, 0.12, 0.2);
    bx(tail, -L * 0.45, 0.64 - drop, s * W * 0.3, 0.1, 0.12, 0.18);
  }

  const wheelU = [-L * 0.31, L * 0.31];
  const wheelV = [-W * 0.44, W * 0.44];

  wheelU.forEach((u, iu) => {
    wheelV.forEach((v, iv) => {
      if (wrecked && iu === 0 && iv === 0) return;   // 鎾炴帀涓€涓疆瀛?
      const [px1, pz1] = at(u, v - 0.11);
      const [px2, pz2] = at(u, v + 0.11);
      tire.tube([px1, 0.33 - drop * 0.5, pz1], [px2, 0.33 - drop * 0.5, pz2], 0.33, 0.33, 12);
    });
  });

  bx(dark, L * 0.48, 0.45 - drop, 0, 0.08, 0.2, W * 0.9);     // 鍓嶄繚闄╂潬
  bx(dark, -L * 0.48, 0.45 - drop, 0, 0.08, 0.2, W * 0.9);    // 鍚庝繚闄╂潬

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

/** 璺敟锛氭柟褰㈠簳搴?+ 閿ヤ綋 + 鐧借壊鍙嶅厜甯?*/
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

/** 鎶ゆ爮锛氱珛鏌?+ 涓婁笅涓ら亾妯潌 */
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

/** 闀挎锛氬潗闈?+ 闈犺儗 + 鍥涙潯鑵?*/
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

  bx(wood, 0, 0.46, 0, len, 0.08, depth);                 // 鍧愰潰
  bx(wood, 0, 0.78, -depth * 0.4, len, 0.55, 0.07);       // 闈犺儗

  for (const su of [-1, 1]) {
    for (const sv of [-1, 1]) {
      bx(metal, su * len * 0.4, 0.21, sv * depth * 0.3, 0.07, 0.42, 0.07);
    }
  }

  return P.finish();
}

/** 鍏氦绔欑墝锛氱珛鏉?+ 鐗岄潰 + 鍊欒溅浜《 */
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

/** 璺墝锛氱珛鏉?+ 钃濈櫧鏂瑰舰鐗?*/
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

/** 淇″彿鐏細鏉?+ 鎸戣噦 + 鐏 + 绾㈤粍缁夸笁鐏?*/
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

/** 鍖椾晶鐨勬ゼ锛氫綋鍧?+ 浜潃鐏殑绐?+ 妾愬彛 */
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

/** 纰庣墖锛氬嚑鍧楁暎钀界殑鐜荤拑/杞﹀３ */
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

/* ------------------------- 鐩查亾 ------------------------- */

/**
 * 瀵肩洸鐮栥€?
 *
 * 鎸夌湡瀹炵殑閾烘硶鍋氾細
 *   路 姣忓潡鐮?30脳30 cm锛岀爾涓庣爾涔嬮棿鐣?8 mm 缂濓紙缂濋噷闇插嚭涓嬮潰鐨勮矾闈紝褰㈡垚鍒嗘牸锛?
 *   路 琛岃繘鏂瑰悜閾?4 鏉＄旱鍚戝嚫妫憋紙绾?55 mm 瀹姐€? mm 楂橈級锛屾１涓ょ涔熺暀缂?
 *   路 鎶樿澶勬崲鎴?鍦嗙偣鎻愮ず鐮?锛?脳3 鐨勫渾鐐癸紝鎻愮ず"杩欓噷瑕佽浆"
 *
 * 鍒嗘垚搴曟澘 / 鍑告１ / 鍦嗙偣涓変釜閮ㄤ欢锛屽悇鑷湁棰滆壊 鈥斺€?搴曟澘鏆椾竴鐐癸紝
 * 鍑告１鍜屽渾鐐硅鎽稿緱鍙戜寒锛屾墍浠ユ洿浜€?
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

        // 搴曟澘锛氬洓鍛ㄥ悇缂╄繘涓€鐐癸紝缂濆氨鍑烘潵浜?
        base.beam(cx, 0.004, cz, ux, uz, step - GROUT, width - GROUT, BASE_H);

        // 4 鏉＄旱鍚戝嚫妫?
        for (let r = 0; r < 4; r++) {
          const off = -halfW + (r + 0.5) * width / 4;
          bars.beam(
            cx + px * off, 0.004 + BASE_H, cz + pz * off,
            ux, uz, step - 0.03, BAR_W, BAR_H
          );
        }
      }

      // 鎶樿锛氶摵涓€鍧楀渾鐐规彁绀虹爾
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

  // 鈥斺€?璺潰鏍囩嚎锛堝彧鍦?scene.json 甯?marks 鏃剁敓鎴愶級锛氭枒椹嚎 / 杞﹂亾铏氱嚎 鈥斺€?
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

  // 鈥斺€?鐜鍦伴潰锛氭贩鍑濆湡 / 鑽夊湴 鈥斺€?
  // 浠ュ墠鏁叉潠鍙収寰椾寒鐩查亾鐮栵紝涓€绂诲紑鐩查亾灏?娌℃湁鐜"浜嗐€?
  // 鐜板湪鎶?scene.json 閲屾墍鏈?rect 绫诲瀷鐨勫湴闈篃閾烘垚 2m 瑙佹柟鐨勬牸瀛愶紝
  // 鐢?sonar 鐨?reveal 鍗婂緞涓€璧风偣浜紙姣旂洸閬撶爾鐓у緱杩滐細鏁村湀 CANE_RANGE锛夈€?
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

/* ------------------------- 甯?------------------------- */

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

/** 鐩爣瀵瑰簲鐨勯儴浠舵暟缁勶細[{ mesh, color, glow }] */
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
