import { crowMesh, featherMesh } from './meshes.js';
import { STRIDE } from './flock.js';

const QUAD = `#version 300 es
in vec2 p; uniform float uFlip; out vec2 uv;
void main(){ uv = vec2(p.x, uFlip*p.y)*.5+.5; gl_Position = vec4(p,0,1); }`;

const COMMON = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uVideo, uMask, uPlate;
uniform float uAspect;
float dilated(vec2 c){           // 往外擴張的人像範圍，避免身體邊緣混進背景
  float m = texture(uMask,c).g;
  for(int i=0;i<12;i++){
    float a = float(i)*2.0944/2., r = i<6 ? .018 : .036;
    if(i>=6) a += .52;
    m = max(m, texture(uMask, c+vec2(cos(a)/uAspect,sin(a))*r).g);
  }
  return m;
}`;

// 背景板：沒有人的像素慢慢更新，alpha 記錄「看過沒」（預乘，給 mipmap 補洞用）
const PLATE = `${COMMON}
uniform float uForce, uRate;
void main(){
  vec4 prev = texture(uPlate,uv);
  vec3 live = texture(uVideo,uv).rgb;
  if(uForce>.5){ o = vec4(live,1); return; }
  if(dilated(uv)>.12){ o = prev; return; }
  o = vec4(prev.a>.5 ? mix(prev.rgb,live,uRate) : live, 1);
}`;

const COMPOSITE = `${COMMON}
uniform float uMirror, uErosion, uPlateMix, uGrade, uFlash, uReach, uMoon, uIdle;
uniform vec2 uOrigin;
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
vec3 plate(vec2 c){              // 沒看過的區域用周圍顏色由細到粗補滿
  vec4 s = vec4(0);
  for(int l=0;l<11;l++){ s += (1.-s.a)*textureLod(uPlate,c,float(l)); if(s.a>.98) break; }
  return s.rgb/max(s.a,.001);
}
void main(){
  vec2 q = (uv-.5)*vec2(uAspect,1);
  if(uIdle>.5){                  // 開始畫面：紅天、白月
    vec3 sky = mix(vec3(.50,.035,.03), vec3(.80,.10,.055), smoothstep(-.6,.6,q.y+.25*sin(q.x)));
    float d = length(q-uOrigin);
    float moon = smoothstep(uMoon+.002,uMoon-.002,d);
    vec3 m = vec3(.97,.90,.84) - .10*noise(q*7.) - .05*noise(q*19.);
    o = vec4(mix(sky + .10*exp(-6.*max(d-uMoon,0.)), m, moon),1); return;
  }
  vec2 c = vec2(mix(uv.x,1.-uv.x,uMirror), uv.y);
  vec3 live = texture(uVideo,c).rgb;
  vec3 col = live;
  if(uErosion>-.25 || uPlateMix>0.){
    vec3 bg = plate(c);
    float body = smoothstep(.3,.7,texture(uMask,c).r);
    float cover = smoothstep(.08,.3,dilated(c));
    vec2 d = q-(uOrigin-.5)*vec2(uAspect,1);
    float ang = atan(d.y,d.x), len = length(d);
    // 沿放射方向拉長的雜訊，讓破口看起來像羽毛而不是圓形
    float n = .6*noise(vec2(ang*9.,len*7.)) + .4*noise(vec2(ang*26.,len*16.));
    float field = .05 + 1.7*len/uReach + n*.4;
    float gone = smoothstep(field-.02,field+.03,uErosion);
    float dark = smoothstep(field-.30,field-.04,uErosion)*body;
    live = mix(live, vec3(.012,.011,.015), dark*.96);
    col = mix(live, bg, max(gone*cover, uPlateMix));
  }
  float l = dot(col,vec3(.299,.587,.114));
  float vig = smoothstep(.25,.95,length((uv-.5)*vec2(1.25,1.1)));
  vec3 g = mix(vec3(l),col,.22);
  g = mix(g, g*g*(3.-2.*g), .55)*mix(vec3(1.03,1.01,.98),vec3(.36,.27,.28),vig);
  col = mix(col,g,uGrade);
  float inv = 1.-smoothstep(.10,.52,dot(col,vec3(.299,.587,.114)));
  col = mix(col, vec3(.80,.065,.02)*inv + vec3(.012,.01,.015), uFlash);
  o = vec4(col,1);
}`;

const BIRD_V = `#version 300 es
in vec3 aPos; in float aWing, aShade;
in vec3 iPos, iVel, iFwd, iUp; in vec4 iMisc; // scale phase rate alpha
uniform float uAspect, uBack;
out float vAlpha; out vec3 vCol;
void main(){
  float ph = iMisc.y - iMisc.z*uBack;
  vec3 p = aPos;
  if(aWing>.5){                  // 兩節翅膀：手腕比肩膀慢半拍
    float s = sign(p.x), d = max(abs(p.x)-.05,0.), L=.4;
    float a = .18+.95*sin(ph), b = a+.65*sin(ph-1.15)-.12;
    vec2 w = d<L ? d*vec2(cos(a),sin(a)) : L*vec2(cos(a),sin(a))+(d-L)*vec2(cos(b),sin(b));
    p.x = s*(.05+w.x); p.z += w.y;
  }
  vec3 f = normalize(iFwd+vec3(1e-4,0,0));
  vec3 r = normalize(cross(f, iUp+vec3(0,1e-3,1e-3)));
  vec3 u = cross(r,f);
  vec3 c = iPos - iVel*uBack;
  vec3 w = c + (r*p.x + f*p.y + u*p.z)*iMisc.x;
  float persp = (3.-w.z)/3.;
  gl_Position = vec4(w.x/uAspect, w.y, 0., max(persp,.01));
  vAlpha = iMisc.w*smoothstep(2.7,2.,w.z);
  vCol = vec3(.010,.009,.012) + vec3(.050,.052,.066)*max(aShade,0.)*(.5+.5*u.y);
}`;
const BIRD_F = `#version 300 es
precision highp float; in float vAlpha; in vec3 vCol; out vec4 o; uniform float uAlpha;
void main(){ float a=vAlpha*uAlpha; o=vec4(vCol*a,a); }`;

const BLUR = 4, BLUR_STEP = 0.009;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: true });
    if (!gl) throw new Error('NO_WEBGL2');
    this.plateProg = this.#program(QUAD, PLATE);
    this.compProg = this.#program(QUAD, COMPOSITE);
    this.birdProg = this.#program(BIRD_V, BIRD_F);
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    this.#buffer(new Float32Array([-1, -1, 3, -1, -1, 3]));
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.crow = this.#bird(crowMesh());
    this.feather = this.#bird(featherMesh());
    this.video = this.#texture(gl.LINEAR);
    this.mask = this.#texture(gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(2));
    this.plates = [];
    this.resize(canvas.width, canvas.height);
  }

  #program(vs, fs) {
    const gl = this.gl, id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(id, s);
    }
    if (vs === QUAD) gl.bindAttribLocation(id, 0, 'p');
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(id, i);
      u[name] = gl.getUniformLocation(id, name);
    }
    gl.useProgram(id);
    ['uVideo', 'uMask', 'uPlate'].forEach((n, i) => u[n] && gl.uniform1i(u[n], i));
    return { id, u };
  }

  #buffer(data, usage) {
    const gl = this.gl, b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage ?? gl.STATIC_DRAW);
    return b;
  }

  #texture(min) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  #bird(mesh) {
    const gl = this.gl, id = this.birdProg.id, vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const attr = (name, size, stride, offset, div) => {
      const l = gl.getAttribLocation(id, name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(l, div);
    };
    this.#buffer(mesh);
    attr('aPos', 3, 5, 0, 0); attr('aWing', 1, 5, 3, 0); attr('aShade', 1, 5, 4, 0);
    const inst = this.#buffer(new Float32Array(STRIDE * 200), gl.DYNAMIC_DRAW);
    attr('iPos', 3, STRIDE, 0, 1); attr('iVel', 3, STRIDE, 3, 1);
    attr('iFwd', 3, STRIDE, 6, 1); attr('iUp', 3, STRIDE, 9, 1); attr('iMisc', 4, STRIDE, 12, 1);
    return { vao, inst, count: mesh.length / 5 };
  }

  /** keep=true：只是解析度改變，把已經記住的背景縮放後留著 */
  resize(w, h, keep = false) {
    const gl = this.gl, old = this.plates, ow = this.canvas.width, oh = this.canvas.height;
    this.canvas.width = w; this.canvas.height = h;
    this.plates = [0, 1].map(() => {
      const tex = this.#texture(gl.LINEAR_MIPMAP_LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex, fbo };
    });
    if (keep && old.length) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old[0].fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.plates[0].fbo);
      gl.blitFramebuffer(0, 0, ow, oh, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, this.plates[0].tex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    old.forEach((p) => { gl.deleteTexture(p.tex); gl.deleteFramebuffer(p.fbo); });
  }

  setVideo(video) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.video);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
  }

  setMask(m) {
    // R = 原始人像；G = 往下補滿的人像。衣服常有一塊沒被認出來，但鏡頭前
    // 頭和肩膀以下幾乎都是身體，補滿後才不會把衣服記成背景。
    const gl = this.gl, { width: w, height: h } = m, rg = new Uint8Array(w * h * 2);
    for (let x = 0; x < w; x++) {
      let below = 0;
      for (let y = 0, i = x; y < h; y++, i += w) {
        if (m.data[i] > 150) below = 255;
        rg[i * 2] = m.data[i]; rg[i * 2 + 1] = Math.max(below, m.data[i]);
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, w, h, 0, gl.RG, gl.UNSIGNED_BYTE, rg);
  }

  #bind(prog) {
    const gl = this.gl;
    gl.useProgram(prog.id);
    [this.video, this.mask, this.plates[0].tex].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindVertexArray(this.quad);
    gl.disable(gl.BLEND);
    return (name, ...v) => prog.u[name] && gl[`uniform${v.length}f`](prog.u[name], ...v);
  }

  /** force=true：把現在整個畫面當成空背景 */
  updatePlate(force = false) {
    const gl = this.gl, [, back] = this.plates;
    const set = this.#bind(this.plateProg);
    set('uFlip', 1); set('uAspect', this.canvas.width / this.canvas.height);
    set('uForce', force ? 1 : 0); set('uRate', 0.08);
    gl.bindFramebuffer(gl.FRAMEBUFFER, back.fbo);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.plates.reverse();
    gl.bindTexture(gl.TEXTURE_2D, back.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  draw(s) {
    const gl = this.gl, aspect = this.canvas.width / this.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const set = this.#bind(this.compProg);
    set('uFlip', -1); set('uAspect', aspect);
    set('uIdle', s.idle ? 1 : 0); set('uMoon', s.moonSize ?? 0); set('uMirror', s.mirror ? 1 : 0);
    set('uErosion', s.erosion ?? -1); set('uPlateMix', s.plateMix ?? 0);
    set('uGrade', s.grade ?? 0); set('uFlash', s.flash ?? 0);
    set('uReach', s.flock?.reach ?? 1); set('uOrigin', ...(s.moon ?? s.flock?.origin ?? [0.5, 0.5]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!s.flock || !s.birds) return;

    gl.useProgram(this.birdProg.id);
    gl.uniform1f(this.birdProg.u.uAspect, aspect);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const [mesh, data, count, alphas] of [
      [this.feather, s.flock.featherData, s.flock.featherCount, [0.85, 0.3]],
      [this.crow, s.flock.crowData, s.flock.crowCount, [0.62, 0.42, 0.34, 0.26]],
    ]) {
      if (!count) continue;
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.inst);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * STRIDE);
      // 同一隻往回畫幾次，做出影片裡翅膀的連拍殘影
      for (let k = Math.min(BLUR, alphas.length) - 1; k >= 0; k--) {
        gl.uniform1f(this.birdProg.u.uBack, k * BLUR_STEP);
        gl.uniform1f(this.birdProg.u.uAlpha, alphas[k]);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, mesh.count, count);
      }
    }
  }
}
