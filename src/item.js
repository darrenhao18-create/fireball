// 懸浮在手掌上的立體物件：描出文字或圖片的輪廓，往後拉出厚度，再依光線方向替正面和側面上色。

export const DEFAULT_ITEM = { kind: 'text', text: '', color: '#ffd27a', image: '', size: 50 };
const EDGE = 512, FONT = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif';

/** 四周留透明邊，邊緣的光影才算得出來 */
function padded(w, h) {
  const pad = Math.ceil(Math.max(w, h) * 0.05), canvas = new OffscreenCanvas(Math.ceil(w) + pad * 2, Math.ceil(h) + pad * 2);
  return { canvas, pad, g: canvas.getContext('2d', { willReadFrequently: true }) };
}

function drawText(text, color) {
  const lines = text.trim().split('\n').map((l) => l.trim()), probe = new OffscreenCanvas(1, 1).getContext('2d');
  const font = (px) => `700 ${px}px ${FONT}`; // 再粗的話，筆劃多的中文字會糊在一起
  probe.font = font(100);
  const widest = Math.max(...lines.map((l) => probe.measureText(l).width), 1);
  const px = Math.min(260, (100 * EDGE * 2) / widest, (EDGE * 2) / (lines.length * 1.15)), line = px * 1.15;
  const { canvas, pad, g } = padded((widest * px) / 100 + px * 0.1, lines.length * line);
  g.font = font(px);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = color;
  lines.forEach((l, i) => g.fillText(l, canvas.width / 2, pad + line * (i + 0.5)));
  return canvas;
}

async function drawImage(dataUrl) {
  // 會議網頁的安全規則可能擋掉 data: 網址，所以自己解碼
  const [head, body] = dataUrl.split(','), bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: head.slice(5).split(';')[0] }));
  const { canvas, pad, g } = padded(bitmap.width, bitmap.height);
  g.drawImage(bitmap, pad, pad);
  bitmap.close();
  return canvas;
}

/** 依設定做出要懸浮的圖；沒有內容時回傳 null */
export async function buildItem(item) {
  if (item?.kind === 'text' && item.text.trim()) return drawText(item.text, item.color);
  if (item?.kind === 'image' && item.image) return drawImage(item.image);
  return null;
}

/** 把使用者選的圖檔縮小、裁掉透明邊，轉成可以儲存的文字格式 */
export async function readImage(file) {
  const img = new Image(), url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    // 沒寫尺寸的 SVG 會是 0
    const w = img.naturalWidth || EDGE, h = img.naturalHeight || EDGE, k = Math.min(1, (EDGE * 2) / Math.max(w, h));
    const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
    canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const box = opaqueBox(g.getImageData(0, 0, canvas.width, canvas.height));
    if (!box) return null;
    const out = document.createElement('canvas'), o = out.getContext('2d'), s = Math.min(1, EDGE / Math.max(box.w, box.h));
    out.width = Math.max(1, Math.round(box.w * s)); out.height = Math.max(1, Math.round(box.h * s));
    if (box.solid) { // 沒有去背的照片：切成圓角卡片
      o.beginPath(); o.roundRect(0, 0, out.width, out.height, Math.min(out.width, out.height) * 0.08); o.clip();
    }
    o.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
    return out.toDataURL('image/webp', 0.9); // 不支援 webp 的瀏覽器會自動改用 png
  } finally { URL.revokeObjectURL(url); }
}

/** 不透明部分的範圍；solid = 完全沒有透明的地方；整張透明時回傳 null */
export function opaqueBox({ data, width, height }) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1, solid = true;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = data[(y * width + x) * 4 + 3];
    if (a < 250) solid = false;
    if (a < 20) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, solid };
}

/**
 * 手掌姿態 → 物件在畫面上的位置（座標同 flock.js：y 由 -1 到 1，x 由 -aspect 到 aspect）。
 * shape = 圖的寬高比；size = 使用者設定的大小 0~100
 */
export function place({ x, y, scale, grow, time, lean = 0 }, aspect, shape, size, mirror, calm) {
  const back = grow - 1, pop = 1 + 2.2 * back ** 3 + 1.2 * back ** 2, settle = 1 - (1 - grow) ** 3;
  const want = scale * 0.17 * (0.4 + size * 0.012), lift = scale * 0.035;
  // 寬的東西用寬度限制；離畫面頂端不夠時縮小，不要被切掉
  const height = Math.min(want * Math.min(1, 1.9 / shape), Math.max(0.1, y - lift - 0.05));
  const bob = calm ? 0 : Math.sin(time * 2.1) * 0.035 * height;
  const px = mirror ? 1 - x : x, tilt = mirror ? -lean : lean;
  return {
    x: (px * 2 - 1) * aspect, palm: 1 - y * 2,
    y: 1 - 2 * (y - (lift + height * 0.55 + bob) * settle),
    height: Math.max(0, height * 2 * pop), width: Math.max(0, height * 2 * pop * shape),
    yaw: Math.sin(time * 0.95) * 0.55 - (calm ? 0 : (1 - settle) * 6.283), pitch: 0.12 + Math.sin(time * 0.7) * 0.06, roll: -tilt,
    grow,
  };
}

/**
 * 描出不透明部分的輪廓，切成一小段一小段，每段之後會往後拉成一片側牆。
 * 回傳 Float32Array，每段 11 個數字：起點 x y、起點法線、終點 x y、終點法線、顏色 rgb（座標 -1~1，y 朝上）
 */
export function outline({ data, width: w, height: h }) {
  const alpha = new Float32Array(w * h), soft = new Float32Array(w * h), out = [];
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3] / 255;
  const at = (a, x, y) => a[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { // 法線用模糊過的外形算，光影才平滑
    let sum = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) sum += at(alpha, x + i, y + j);
    soft[y * w + x] = sum / 25;
  }
  const point = (x, y) => {
    const X = Math.round(x), Y = Math.round(y);
    const nx = at(soft, X - 1, Y) - at(soft, X + 1, Y), ny = at(soft, X, Y + 1) - at(soft, X, Y - 1), n = Math.hypot(nx, ny) || 1;
    return [((x + 0.5) / w) * 2 - 1, 1 - ((y + 0.5) / h) * 2, nx / n, ny / n];
  };
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    // 四個角由左上順時針；輪廓從「一邊實心、一邊透明」的邊穿過
    const v = [at(alpha, x, y), at(alpha, x + 1, y), at(alpha, x + 1, y + 1), at(alpha, x, y + 1)];
    const cuts = [];
    for (let e = 0; e < 4; e++) {
      const p = v[e], q = v[(e + 1) % 4];
      if ((p > 0.5) === (q > 0.5)) continue;
      const t = (0.5 - p) / (q - p);
      cuts.push([[x + t, y], [x + 1, y + t], [x + 1 - t, y + 1], [x, y + 1 - t]][e]);
    }
    for (let c = 0; c + 1 < cuts.length; c += 2) {
      const A = point(...cuts[c]), B = point(...cuts[c + 1]);
      // 顏色往內側取一點，避開半透明的邊
      const i = (Math.min(h - 1, Math.max(0, Math.round(cuts[c][1] + A[3] * 2))) * w + Math.min(w - 1, Math.max(0, Math.round(cuts[c][0] - A[2] * 2)))) * 4;
      out.push(...A, ...B, data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    }
  }
  return new Float32Array(out);
}

const SOLID = `#version 300 es
precision highp float;
uniform vec4 uBox; uniform vec3 uRot; uniform float uAspect, uDepth; // uBox: x y 半寬 半高
mat3 turn(){                     // 先轉左右，再點頭，最後歪頭
  vec3 c = cos(uRot), s = sin(uRot);
  mat3 yaw = mat3(c.x,0,-s.x, 0,1,0, s.x,0,c.x), pitch = mat3(1,0,0, 0,c.y,s.y, 0,-s.y,c.y), roll = mat3(c.z,s.z,0, -s.z,c.z,0, 0,0,1);
  return roll*pitch*yaw;
}
vec4 project(vec3 p){            // 以物件自己為中心的透視，近的大遠的小
  float w = 1.-p.z*.35/max(uBox.z,uBox.w);
  return vec4((uBox.x*w+p.x)/uAspect, uBox.y*w+p.y, -p.z*.2*w, w);
}
const vec3 LIGHT = vec3(-.39,.65,.65);`;
const WALL_V = `${SOLID}
in vec4 aA, aB; in vec3 aColor; out vec3 vColor;
void main(){
  vec4 e = gl_VertexID<2 ? aA : aB; float front = float(gl_VertexID&1);
  mat3 m = turn();
  gl_Position = project(m*vec3(e.xy*uBox.zw, (front-.5)*uDepth));
  vColor = aColor*(.14+.5*max(dot(m*vec3(e.zw,0),LIGHT),0.))*mix(.7,1.,front);
}`;
const WALL_F = `#version 300 es
precision highp float; in vec3 vColor; out vec4 o; uniform float uAlpha;
void main(){ o = vec4(vColor,1)*uAlpha; }`;
const FACE_V = `${SOLID}
uniform float uFace; out vec2 uv; flat out mat3 vTurn;
void main(){
  vec2 q = vec2(gl_VertexID&1, gl_VertexID>>1);
  uv = vec2(q.x, 1.-q.y); vTurn = turn();
  gl_Position = project(vTurn*vec3((q*2.-1.)*uBox.zw, uFace*.5*uDepth));
}`;
const FACE_F = `${SOLID}
in vec2 uv; flat in mat3 vTurn; out vec4 o;
uniform sampler2D uTex; uniform float uAlpha, uFace;
float solid(vec2 c){ return textureLod(uTex,c,2.5).a; }
void main(){
  vec4 t = texture(uTex,uv);
  if(t.a<.02) discard;
  vec2 d = 5./vec2(textureSize(uTex,0));
  vec2 slope = vec2(solid(uv-vec2(d.x,0))-solid(uv+vec2(d.x,0)), solid(uv+vec2(0,d.y))-solid(uv-vec2(0,d.y))); // 邊緣做出圓滑的倒角
  vec3 n = vTurn*normalize(vec3(slope*.9, uFace));
  float lit = max(dot(n,LIGHT),0.), shine = pow(max(dot(n,normalize(LIGHT+vec3(0,0,1))),0.),40.);
  vec3 c = t.rgb/t.a*(.62+.46*lit)+.22*shine;
  o = vec4(min(c,1.)*t.a,t.a)*uAlpha;
}`;
const SHADOW_V = `#version 300 es
uniform vec4 uBox; uniform float uAspect; out vec2 uv;
void main(){ uv = vec2(gl_VertexID&1, gl_VertexID>>1)*2.-1.; gl_Position = vec4((uBox.x+uv.x*uBox.z)/uAspect, uBox.y+uv.y*uBox.w, 0, 1); }`;
const SHADOW_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform float uAlpha;
void main(){ o = vec4(0,0,0,uAlpha*pow(max(1.-dot(uv,uv),0.),1.5)); }`;

function program(gl, vs, fs) {
  const id = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(id, s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id));
  return { id, at: (name) => gl.getUniformLocation(id, name) };
}

/** 把物件畫進目前的 WebGL 畫布；鏡頭畫面和設定裡的預覽共用 */
export class ItemView {
  constructor(gl) {
    this.gl = gl;
    this.wall = program(gl, WALL_V, WALL_F);
    this.face = program(gl, FACE_V, FACE_F);
    this.shadow = program(gl, SHADOW_V, SHADOW_F);
    this.vao = gl.createVertexArray();
    this.walls = gl.createVertexArray();
    this.edges = gl.createBuffer();
    gl.bindVertexArray(this.walls);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.edges);
    for (const [name, size, offset] of [['aA', 4, 0], ['aB', 4, 16], ['aColor', 3, 32]]) {
      const l = gl.getAttribLocation(this.wall.id, name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, 44, offset);
      gl.vertexAttribDivisor(l, 1);
    }
    this.tex = gl.createTexture();
  }

  load(canvas) {
    const gl = this.gl;
    this.shape = canvas.width / canvas.height;
    const k = Math.min(1, 360 / Math.max(canvas.width, canvas.height));
    const small = new OffscreenCanvas(Math.ceil(canvas.width * k), Math.ceil(canvas.height * k)), g = small.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(canvas, 0, 0, small.width, small.height);
    const edges = outline(g.getImageData(0, 0, small.width, small.height));
    this.count = edges.length / 11;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.edges);
    gl.bufferData(gl.ARRAY_BUFFER, edges, gl.STATIC_DRAW);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
  }

  /** p 是 place() 的結果 */
  draw(p, aspect) {
    const gl = this.gl, { wall, face, shadow } = this, alpha = Math.min(1, p.grow * 4);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (p.palm !== undefined) {
      const wide = Math.min(p.width, p.height * 1.3) * 0.5;
      gl.useProgram(shadow.id);
      gl.uniform4f(shadow.at('uBox'), p.x, p.palm, wide, wide * 0.3);
      gl.uniform1f(shadow.at('uAspect'), aspect);
      gl.uniform1f(shadow.at('uAlpha'), 0.4 * p.grow);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    // 先畫側牆，再蓋上朝著鏡頭的那一面；深度測試負責前後遮擋
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    for (const { id, at } of [wall, face]) {
      gl.useProgram(id);
      gl.uniform4f(at('uBox'), p.x, p.y, p.width / 2, p.height / 2);
      gl.uniform3f(at('uRot'), p.yaw, p.pitch, p.roll);
      gl.uniform1f(at('uAspect'), aspect);
      gl.uniform1f(at('uDepth'), Math.min(p.width, p.height) * 0.14);
      gl.uniform1f(at('uAlpha'), alpha);
      if (id === wall.id) {
        gl.bindVertexArray(this.walls);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
        gl.bindVertexArray(this.vao);
      } else {
        gl.uniform1f(at('uFace'), Math.cos(p.yaw) < 0 ? -1 : 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  }
}
