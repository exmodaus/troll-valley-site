// Troll Valley — yard diorama. The game's own yard props and the troll, rendered with a vendored three.js (r185, MIT).
// Fails soft: if WebGL is missing or the models don't load, the screenshot in the stage stays put.
//
// Look: scene -> MSAA render target -> one fullscreen-quad shader (sky gradient behind, tilt-shift blur at the
// top/bottom, a cheap highlight bloom and a vignette). One extra pass, no EffectComposer.
// Troll: a 2.4 MB copy (textures 1024/512 JPG, same mesh/rig/animations) loads by default; the 11 MB original
// is one click away ("Sharper troll").
import * as THREE from './vendor/three/three.module.min.js';
import { GLTFLoader } from './vendor/three/loaders/GLTFLoader.js';

const PROPS = [
  // file, x, z, rotation-y (radians). Metres, same scale as in the game.
  ['garden_bed.glb',  -1.15, -0.70,  0.10],
  ['fence_gate.glb',   0.75, -2.05,  0.00],
  ['workbench.glb',    1.75,  0.10, -1.20],
  ['cart.glb',         1.05, -1.05, -0.90],
  ['water_bucket.glb', -0.55,  1.30,  0.30],
  ['hen_feeder.glb',  -2.05,  0.95,  0.85],
];
const TROLL_LITE = 'troll-lite.glb';
const TROLL_HD = 'troll.glb';

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}
function ground(obj) { const box = new THREE.Box3().setFromObject(obj); obj.position.y -= box.min.y; }

const POST_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const POST_FRAG = /* glsl */`
  uniform sampler2D tScene;
  uniform vec2 uTexel;
  uniform vec3 uSkyTop, uSkyBottom;
  uniform float uBlur;
  varying vec2 vUv;
  vec4 tap(vec2 o) { return texture2D(tScene, vUv + o * uTexel); }
  void main() {
    vec4 c = tap(vec2(0.0));
    // tilt-shift: blur grows away from a horizontal band a little below centre (miniature look)
    float band = smoothstep(0.16, 0.5, abs(vUv.y - 0.44)) * uBlur;
    vec4 b = c;
    if (band > 0.01) {
      float r = band * 3.2;
      b = (c * 2.0 + tap(vec2( r, 0.0)) + tap(vec2(-r, 0.0)) + tap(vec2(0.0,  r)) + tap(vec2(0.0, -r))
           + tap(vec2( r,  r) * 0.7) + tap(vec2(-r,  r) * 0.7) + tap(vec2( r, -r) * 0.7) + tap(vec2(-r, -r) * 0.7)) / 10.0;
    }
    vec4 s = mix(c, b, clamp(band * 1.6, 0.0, 1.0));
    // sky behind (scene renders with a transparent clear)
    vec3 sky = mix(uSkyBottom, uSkyTop, smoothstep(0.0, 1.0, vUv.y));
    vec3 col = mix(sky, s.rgb, s.a);
    // cheap bloom: brighten what is already bright, sampled from the wide taps
    vec3 wide = (tap(vec2(6.0, 0.0)).rgb + tap(vec2(-6.0, 0.0)).rgb + tap(vec2(0.0, 6.0)).rgb + tap(vec2(0.0, -6.0)).rgb) * 0.25;
    col += max(wide - 0.62, 0.0) * 0.55;
    // vignette
    vec2 d = vUv - 0.5; d.x *= 1.25;
    col *= mix(1.0, 0.62, smoothstep(0.32, 0.85, length(d)));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

export async function mountDiorama(stage, { reducedMotion = false } = {}) {
  if (!hasWebGL()) throw new Error('no WebGL');
  const status = stage.querySelector('[data-stage-status]');
  const hdBtn = stage.querySelector('[data-troll]');
  const base = new URL('./models/', import.meta.url);

  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'low-power' });
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(dpr);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const isGL2 = renderer.capabilities.isWebGL2;
  const rt = new THREE.WebGLRenderTarget(4, 4, { samples: isGL2 ? 4 : 0, type: THREE.HalfFloatType });
  const post = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: rt.texture }, uTexel: { value: new THREE.Vector2(1, 1) },
      uSkyTop: { value: new THREE.Color(0x9fd3e0) }, uSkyBottom: { value: new THREE.Color(0xf6dfa6) },
      uBlur: { value: reducedMotion ? 0.6 : 1.0 },
    },
    vertexShader: POST_VERT, fragmentShader: POST_FRAG, depthTest: false, depthWrite: false,
  });
  const postScene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post); quad.frustumCulled = false;
  postScene.add(quad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xfff1d6, 0x6b5a43, 1.9));
  const sun = new THREE.DirectionalLight(0xffe2b0, 2.6);
  sun.position.set(4, 7, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 20 });
  sun.shadow.bias = -0.0008;
  scene.add(sun);

  const farm = new THREE.Group();
  scene.add(farm);
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(3.3, 3.1, 0.35, 48),
    [new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 }),
     new THREE.MeshStandardMaterial({ color: 0x7d9a4e, roughness: 1 }),
     new THREE.MeshStandardMaterial({ color: 0x5a3e27, roughness: 1 })]);
  disc.position.y = -0.175; disc.receiveShadow = true; farm.add(disc);
  const dirt = new THREE.Mesh(new THREE.CircleGeometry(1.45, 32), new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 1 }));
  dirt.rotation.x = -Math.PI / 2; dirt.position.set(-1.15, 0.004, -0.70); dirt.receiveShadow = true; farm.add(dirt);

  const loader = new GLTFLoader();
  const load = (name, onProgress) => new Promise((res, rej) => loader.load(new URL(name, base).href, res, onProgress, rej));

  const results = await Promise.allSettled(PROPS.map(([f]) => load(f)));
  let ok = 0;
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') { console.warn('diorama: missing', PROPS[i][0]); return; }
    const [, x, z, ry] = PROPS[i];
    const obj = r.value.scene;
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    ground(obj);
    obj.position.set(x, obj.position.y, z); obj.rotation.y = ry;
    farm.add(obj); ok++;
  });
  if (ok < 4) { renderer.dispose(); throw new Error('only ' + ok + ' of ' + PROPS.length + ' props loaded'); }

  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'A small 3D farm made from the game\'s own models, with the troll standing in it. Drag to turn it.');
  canvas.setAttribute('role', 'img');
  const fb = stage.querySelector('.stage-fallback');
  if (fb) fb.after(canvas); else stage.prepend(canvas);

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    rt.setSize(Math.round(w * dpr), Math.round(h * dpr));
    post.uniforms.uTexel.value.set(1 / (w * dpr), 1 / (h * dpr));
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? 44 : 30;
    camera.updateProjectionMatrix();
  }
  resize();
  new ResizeObserver(resize).observe(stage);

  // ---- motion: slow auto-orbit, scroll progress, drag with inertia, pointer-tracked sway ----
  let yaw = 0.35, spin = 0, autoYaw = 0, dragging = false, lastX = 0, downX = 0, scrollP = 0;
  let swayX = 0, swayY = 0, swayTX = 0, swayTY = 0;
  const radius = 8.4;
  canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = downX = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    swayTX = ((e.clientX - r.left) / r.width - 0.5) * 2; swayTY = ((e.clientY - r.top) / r.height - 0.5) * 2;
    if (dragging) { const dx = e.clientX - lastX; lastX = e.clientX; yaw += dx * 0.01; spin = dx * 0.01; }
    wake();
  });
  canvas.addEventListener('pointerleave', () => { swayTX = swayTY = 0; wake(); });
  const end = (e) => {
    if (dragging && Math.abs(e.clientX - downX) < 5) poke(e);
    dragging = false;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', () => { dragging = false; });

  function readScroll() {
    const r = stage.getBoundingClientRect(), vh = window.innerHeight;
    scrollP = Math.min(1, Math.max(0, (vh - r.top) / (vh + r.height)));
  }
  if (!reducedMotion) window.addEventListener('scroll', () => { readScroll(); wake(); }, { passive: true });
  readScroll();

  let mixer = null, actions = {}, current = null, troll = null, nextPose = 5;
  let lastT = performance.now();
  let visible = true, running = false, firstFrame = true;

  function place() {
    swayX += (swayTX - swayX) * 0.06; swayY += (swayTY - swayY) * 0.06;
    const tilt = reducedMotion ? 0.5 : 0.34 + scrollP * 0.3 - swayY * 0.07;
    const turn = yaw + autoYaw + (reducedMotion ? 0 : (scrollP - 0.5) * 0.9 + swayX * 0.18);
    camera.position.set(Math.sin(turn) * Math.cos(tilt) * radius, Math.sin(tilt) * radius + 0.4, Math.cos(turn) * Math.cos(tilt) * radius);
    camera.lookAt(0.1, 0.25, 0.1);
  }
  function fadeTo(name, once) {
    const next = actions[name];
    if (!next || next === current) return;
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    next.clampWhenFinished = !!once;
    next.play();
    if (current) current.crossFadeTo(next, 0.35, false);
    current = next;
  }
  function poke(e) {
    if (!troll) return;
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, camera);
    if (ray.intersectObject(troll, true).length) { fadeTo('HappyJump', true); nextPose = 4; }
  }

  function tick() {
    running = false;
    if (!visible || document.hidden) return;
    const t = performance.now();
    const dt = Math.min((t - lastT) / 1000, 0.05); lastT = t;
    if (!dragging) { yaw += spin; spin *= 0.92; if (Math.abs(spin) < 1e-4) spin = 0; }
    if (!reducedMotion) autoYaw += dt * 0.1;
    if (mixer) {
      mixer.update(dt);
      if (!reducedMotion) {
        nextPose -= dt;
        if (nextPose <= 0) {
          if (current === actions.Idle) { fadeTo(Math.random() < 0.5 ? 'Wave' : 'HappyJump', true); nextPose = 2.6; }
          else { fadeTo('Idle'); nextPose = 5 + Math.random() * 3; }
        }
      }
    }
    place();
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
    if (firstFrame) { firstFrame = false; stage.classList.add('is-3d'); }
    const settling = Math.abs(swayTX - swayX) + Math.abs(swayTY - swayY) > 0.002;
    if (!reducedMotion || spin !== 0 || dragging || settling || mixer) wake();
  }
  function wake() { if (!running) { running = true; requestAnimationFrame(tick); } }

  new IntersectionObserver((en) => { visible = en[0].isIntersecting; if (visible) { lastT = performance.now(); wake(); } }).observe(stage);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastT = performance.now(); wake(); } });
  wake();

  // ---- the troll ----
  function addTroll(gltf) {
    const t = gltf.scene;
    t.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    const box = new THREE.Box3().setFromObject(t);
    const h = box.max.y - box.min.y;
    if (h > 0 && (h < 0.8 || h > 3)) t.scale.setScalar(1.6 / h);
    ground(t);
    t.position.x = 0.35; t.position.z = 0.85; t.rotation.y = 0.45;
    const time = current ? current.time : 0, name = current ? current.getClip().name : 'Idle';
    if (troll) { farm.remove(troll); troll.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); } }); }
    troll = t; farm.add(t);
    mixer = null; actions = {}; current = null;
    if (gltf.animations && gltf.animations.length) {
      mixer = new THREE.AnimationMixer(t);
      gltf.animations.forEach((clip) => { actions[clip.name] = mixer.clipAction(clip); });
      mixer.addEventListener('finished', () => { fadeTo('Idle'); nextPose = 5; });
      const first = actions[name] || actions.Idle || mixer.clipAction(gltf.animations[0]);
      first.play(); first.time = time; current = first;
    }
    wake();
  }
  try {
    if (status) status.textContent = 'Waking the troll…';
    addTroll(await load(TROLL_LITE));
    if (status) status.textContent = '';
  } catch (err) {
    console.warn('diorama: lite troll failed', err);
    if (status) status.textContent = '';
  }

  if (hdBtn) {
    hdBtn.hidden = false;
    hdBtn.addEventListener('click', async () => {
      hdBtn.disabled = true;
      hdBtn.textContent = 'Loading the sharp troll…';
      try {
        const gltf = await load(TROLL_HD, (ev) => {
          if (!status || !ev.total) return;
          status.textContent = (ev.loaded / 1048576).toFixed(1) + ' / ' + (ev.total / 1048576).toFixed(1) + ' MB';
        });
        addTroll(gltf);
        hdBtn.hidden = true;
        if (status) status.textContent = '';
      } catch (err) {
        console.warn('diorama: HD troll failed', err);
        hdBtn.textContent = 'Try again';
        hdBtn.disabled = false;
        if (status) status.textContent = 'The sharp troll didn\'t load. This one is still here.';
      }
    });
  }
}
