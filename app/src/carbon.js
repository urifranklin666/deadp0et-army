// Woven carbon fibre (2x2 twill), lit. Red light runs along single tows, passing over and under the weave.
const VS = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
const N = 24;
const FS = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 u_res; uniform float u_dpr,u_tow,u_time,u_voice; uniform vec2 u_light; uniform vec4 u_run[${N}]; uniform float u_hot[${N}];
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
void main(){
  vec2 px=vec2(gl_FragCoord.x,u_res.y-gl_FragCoord.y)/u_dpr, size=u_res/u_dpr;
  // a voice makes the cloth breathe
  float w=u_voice*5.; px+=w*vec2(sin(px.y*.021+u_time*5.),cos(px.x*.017-u_time*4.3));
  vec2 g=px/u_tow, c=floor(g), f=fract(g);
  float up=mod(c.x-c.y,4.); bool warp=up<2.;                       // is the upright tow on top here?
  float along=warp?f.y:f.x, across=(warp?f.x:f.y)*2.-1.;
  // where we are along this two-cell float, -1..1
  float second=warp?(mod(c.x-c.y,4.)<1.?1.:0.):(mod(c.x-c.y,4.)<3.?0.:1.);
  float t=(second+along)-1.;
  float line=warp?c.x:c.y+1000.;
  // fibres: fine, running with the tow
  float s=across*11.+h1(line)*20.; float fib=h1(floor(s*2.)+line*31.)*.55+h1(floor(s*5.)+line*17.)*.45;
  // a rounded tow that dives at both ends
  vec3 n=normalize(vec3(warp?across*.62:t*.95, warp?t*.95:across*.62, 1.));
  vec3 dir=warp?vec3(0,1,-t*.95):vec3(1,0,-t*.95); dir=normalize(dir);
  vec3 L=normalize(vec3((u_light-px)/size.y*1.5,.75)), V=vec3(0,0,1), H=normalize(L+V);
  float TH=dot(dir,H), aniso=pow(max(0.,1.-TH*TH),34.);             // hair-like highlight: why carbon flashes in checks
  float edge=smoothstep(1.,.72,abs(across))*smoothstep(1.,.8,abs(t));
  float diff=max(0.,dot(n,L));
  vec3 col=vec3(.0035,.0038,.0044)+vec3(.0085,.0093,.0105)*diff*(.55+.6*fib);
  col+=vec3(.068,.073,.081)*aniso*(.22+1.05*fib)*diff;
  col*=mix(.16,1.,edge);
  // a broad soft reflection in the clear coat
  float coat=pow(max(0.,1.-length((px-u_light)/size.y)*.82),3.); col+=vec3(.012,.0134,.016)*coat;
  col*=.34+.95*smoothstep(1.25,.0,length((px-u_light)/size.y));
  // red light inside the tows
  vec3 red=vec3(0);
  for(int i=0;i<${N};i++){ vec4 r=u_run[i]; if(r.w==0.)continue; bool v=r.x<.5; float me=v?c.x:c.y; float d=((v?px.y:px.x)-r.z)*r.w;
    float tail=u_hot[i];
    float body=d>0.?exp(-d*d/90.):exp(d/170.);                     // bright head, long fading tail
    if(me==r.y){ bool top=v==warp; float core=exp(-across*across*2.6); 
      red+=tail*body*(top?vec3(1.,.012,.008)*(core*(.6+.9*fib)+.10)*edge*1.15+vec3(1.,.20,.09)*core*edge*smoothstep(.75,1.,body)*.6:vec3(.34,.003,.002)*(1.-edge*.9)); }
    else { float off=(abs((v?g.x:g.y)-(r.y+.5))-.5); red+=tail*body*vec3(.40,.004,.003)*exp(-off*1.15)*(.10+.32*aniso+.14*diff)*edge; } }
  col+=red; col+=u_voice*vec3(.10,.004,.003)*(.3+fib)*edge;
  col=col/(1.+col*.35); col=pow(col,vec3(.4545)); col+=(h2(gl_FragCoord.xy)-.5)/255.;
  o=vec4(col,1);
}`;
export function carbon(canvas) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
  const none = { run() {}, sent() {}, arrived() {}, tick() {}, voice() {}, speak() {}, shine() {}, stop() {} }; if (!gl) return none;
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; }, p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(p) || gl.getShaderInfoLog(gl.getAttachedShaders(p)[1])); return none; }
  gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray()); const u = (n) => gl.getUniformLocation(p, n);
  const U = Object.fromEntries(['u_res', 'u_dpr', 'u_tow', 'u_time', 'u_voice', 'u_light', 'u_run', 'u_hot'].map((n) => [n, u(n)]));
  let W = 0, H = 0, scale = Math.min(devicePixelRatio || 1, 1.5), tow = 15, light = [0, 0], aim = [0, 0], voice = 0, loud = 0, runs = [], raf = 0, last = 0, slow = 0, dead = false;
  const size = () => { W = innerWidth; H = innerHeight; tow = W < 700 ? 11 : 13; canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale); gl.viewport(0, 0, canvas.width, canvas.height); if (!light[0]) light = aim = [W * .68, H * .2]; wake(); };
  const wake = () => { if (!raf && !dead && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
  function frame(now) {
    raf = 0; const dt = last ? Math.min(.05, (now - last) / 1000) : .016;
    if (last && runs.length) { slow = slow * .9 + (now - last) * .1; if (slow > 30 && scale > .8) { scale = Math.max(.75, scale * .8); slow = 16; size(); } } last = now;
    light = light.map((v, i) => v + (aim[i] - v) * Math.min(1, dt * 5)); voice += (loud - voice) * Math.min(1, dt * 10);
    const data = new Float32Array(N * 4), hot = new Float32Array(N);
    runs = runs.filter((r) => { if (r.wait > 0) { r.wait -= dt; return true; } r.at += r.v * dt; r.age += dt; const far = r.v > 0 ? r.at - 900 > (r.axis ? W : H) : r.at + 900 < 0; return !far; });
    runs.slice(-N).forEach((r, i) => { if (r.wait > 0) return; data.set([r.axis, r.line, r.at, r.v < 0 ? -1 : 1], i * 4); hot[i] = r.hot * Math.min(1, r.age * 12); });
    gl.uniform2f(U.u_res, canvas.width, canvas.height); gl.uniform1f(U.u_dpr, canvas.width / W); gl.uniform1f(U.u_tow, tow); gl.uniform1f(U.u_time, now / 1000 % 1000); gl.uniform1f(U.u_voice, voice); gl.uniform2f(U.u_light, light[0], light[1]);
    gl.uniform4fv(U.u_run, data); gl.uniform1fv(U.u_hot, hot); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (runs.length || voice > .003 || loud || Math.hypot(aim[0] - light[0], aim[1] - light[1]) > .6) raf = requestAnimationFrame(frame); else last = 0;
  }
  const look = (e) => { if (still.matches || e.pointerType === 'touch') return; aim = [e.clientX, e.clientY]; wake(); };
  const lost = (e) => { e.preventDefault(); dead = true; };
  addEventListener('resize', size); addEventListener('pointermove', look, { passive: true }); document.addEventListener('visibilitychange', wake); canvas.addEventListener('webglcontextlost', lost); size();
  const run = (axis, px, v, hot = 1, wait = 0) => { if (still.matches) return; runs.push({ axis, line: Math.floor(px / tow), at: v > 0 ? -20 : (axis ? W : H) + 20, v, hot, wait, age: 0 }); if (runs.length > N) runs.shift(); wake(); };
  return {
    run,
    /** leaves from where you're typing and climbs away */
    sent(x = W * .6) { [0, 2, -1, 4, -3].forEach((k, i) => run(0, x + k * tow, -(1150 - i * 90), 1.15 - i * .17, i * .045)); },
    /** comes in from the far side and falls towards you */
    arrived(x = W * .5) { [0, -2, 1, 3].forEach((k, i) => run(0, x + k * tow, 820 - i * 60, 1 - i * .17, i * .07)); run(1, H * .3, 900, .5, .1); },
    tick() { run(Math.random() < .5 ? 0 : 1, Math.random() * (Math.random() < .5 ? W : H), (Math.random() < .5 ? -1 : 1) * 1300, .6); },
    /** a voice: threads light up with it, spreading from the middle */
    speak(v) { const now = performance.now(); if (v < .22 || now - (this.said ?? 0) < 110) return; this.said = now; const s = Math.random() < .5 ? 1 : -1; run(0, W * (W > 800 ? .62 : .5) + s * Math.random() ** 1.6 * W * .3, (Math.random() < .5 ? 1 : -1) * 1200, .25 + v * .7); },
    shine(x, y) { aim = [x, y]; wake(); },
    voice(v) { loud = still.matches ? 0 : v; wake(); },
    stop() { dead = true; cancelAnimationFrame(raf); removeEventListener('resize', size); removeEventListener('pointermove', look); },
  };
}
