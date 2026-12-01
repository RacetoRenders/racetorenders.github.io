// Quest VR for the kitchen walkthrough: tracked hands (near grab by pinch or grip, poke panel, pinch teleport),
// with controllers as a fallback. All motion goes through the page's own moveTo(), so the collision limits are the same.
import * as THREE from 'three';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BRASS = 0xc9a56a;
const PINCH_ON = 0.018, PINCH_OFF = 0.034;        // thumb tip to index tip, metres (hysteresis)
const FIST_ON = 0.062, FIST_OFF = 0.085;          // fingertips to palm
const REACH_HANDLE = 0.085, REACH_FRONT = 0.03, HOVER = 0.16;
const HOLD_BREAK = 0.40;                          // let go if the hand wanders this far from what it holds
const STEP_U = 0.04;                              // largest opening step tested against collisions at once

export function initXR(k) {
  const { renderer, scene, rig, camera, movers } = k;
  const V = () => new THREE.Vector3();
  const head = V(), headQ = new THREE.Quaternion(), _a = V(), _b = V(), _c = V(), _d = V(), _m = new THREE.Matrix4();
  const inXR = () => renderer.xr.isPresenting;
  let ar = false, arSpot = null;                    // phone walking (immersive-ar): screen rays instead of hands, controllers and the panel

  // ---------- small click sound ----------
  let ac = null;
  function tick(freq = 1400, gain = 0.05) {
    try {
      ac = ac || new AudioContext(); const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = freq; g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.06);
    } catch (e) {}
  }

  const newPoint = () => ({ on: false, t: 0, o: V(), d: V(), fresh: true, hist: [], prev: V(), hasPrev: false, fast: 0, arm: null, cool: 0 });

  // ---------- input slots ----------
  // Skinned hands (WebXR input profiles' generic hand). If a file can't load, that hand falls back to spheres and bones.
  const HAND_PATH = 'https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0/dist/profiles/generic-hand/';
  const balls = new XRHandModelFactory();
  const skinMat = () => {
    const m = new THREE.MeshStandardMaterial({ color: 0xc4a189, roughness: 0.72, metalness: 0, envMapIntensity: 0.55, transparent: true, opacity: 1 });
    m.onBeforeCompile = sh => {                                      // a cheap warm glow toward the edges, as if light came through the skin
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rim = 1.0 - abs( dot( normalize( vViewPosition ), normal ) ); totalEmissiveRadiance += vec3( 0.13, 0.042, 0.026 ) * rim * rim;`);
    };
    return m;
  };
  function loadSkin(s) {
    const L = new GLTFLoader();
    return { load(name, done) { L.load(HAND_PATH + name, g => { try { done(g); s.skin = s.model.getObjectByProperty('type', 'SkinnedMesh');
        s.skin.material = s.skinMat = skinMat(); s.skin.castShadow = s.skin.receiveShadow = false; s.skin.renderOrder = 2;
        const pre = new THREE.SkinnedMesh(s.skin.geometry, new THREE.MeshBasicMaterial({ colorWrite: false })); pre.bind(s.skin.skeleton, s.skin.bindMatrix); pre.frustumCulled = false; pre.renderOrder = 1;
        s.skin.parent.add(pre); s.handKind = 'mesh'; } catch (e) { fallback(s, e); } }, undefined, e => fallback(s, e)); } };       // depth first, so a see-through hand doesn't show its own inside
  }
  function fallback(s, e) {
    if (s.handKind === 'spheres') return; console.warn('hand model failed, using spheres', e); s.handKind = 'spheres'; s.model.visible = false;
    s.model = balls.createHandModel(s.hand, 'spheres'); s.hand.add(s.model); if (s.src) s.hand.dispatchEvent({ type: 'connected', data: s.src });
    setTimeout(() => { const hm = s.model.motionController?.handMesh; if (hm) hm.material = handMat; }, 0);
  }
  const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
  const BONES = [['wrist', 'thumb-metacarpal'], ['thumb-metacarpal', 'thumb-phalanx-proximal'], ['thumb-phalanx-proximal', 'thumb-phalanx-distal'], ['thumb-phalanx-distal', 'thumb-tip']];
  for (const f of FINGERS) BONES.push(['wrist', f + '-metacarpal'], [f + '-metacarpal', f + '-phalanx-proximal'], [f + '-phalanx-proximal', f + '-phalanx-intermediate'],
    [f + '-phalanx-intermediate', f + '-phalanx-distal'], [f + '-phalanx-distal', f + '-tip']);
  const handMat = new THREE.MeshStandardMaterial({ color: 0xd8c3ad, roughness: 0.65, metalness: 0, envMapIntensity: 0.5 });
  const boneGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
  const hlGeo = new THREE.BoxGeometry(1, 1, 1);
  const slots = [0, 1].map(i => {
    const ctrl = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i), hand = renderer.xr.getHand(i);
    rig.add(ctrl, grip, hand);
    const bones = new THREE.InstancedMesh(boneGeo, handMat, BONES.length); bones.frustumCulled = false; bones.count = 0; hand.add(bones);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.08, 4, 10), new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.5 }));
    body.rotation.x = Math.PI / 2; body.visible = false; grip.add(body);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), new THREE.Vector3(0, 0, -1)]),
      new THREE.LineBasicMaterial({ color: BRASS, transparent: true, opacity: 0.7 }));
    line.visible = false; ctrl.add(line);
    const hl = new THREE.Mesh(hlGeo, new THREE.MeshBasicMaterial({ color: 0xffd58a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    hl.visible = false; scene.add(hl);
    const s = { i, ctrl, grip, hand, model: null, bones, handKind: 'loading', skin: null, skinMat: null, body, line, hl, src: null, isHand: false, pinch: false, fist: false, near: null, grab: null, tele: null,
                pt: newPoint(), pokeZ: 1, pokeArmed: true, poking: false, point: V(), tip: V(), dist: 1 };
    s.model = new XRHandModelFactory(loadSkin(s)).createHandModel(hand, 'mesh'); hand.add(s.model);
    ctrl.addEventListener('connected', e => {
      s.src = e.data; s.isHand = !!e.data.hand; body.visible = !s.isHand && !ar;
    });
    ctrl.addEventListener('disconnected', () => { drop(s); s.tele = null; s.src = null; s.near = null; s.pinch = s.fist = false; body.visible = line.visible = hl.visible = false; });
    ctrl.addEventListener('selectstart', () => onSelect(s, 'select')); ctrl.addEventListener('selectend', () => onSelectEnd(s, 'select'));
    ctrl.addEventListener('squeezestart', () => { if (!s.isHand) onSelect(s, 'squeeze'); }); ctrl.addEventListener('squeezeend', () => { if (!s.isHand) onSelectEnd(s, 'squeeze'); });
    return s;
  });
  const pulse = (s, a, ms) => { try { s.src?.gamepad?.hapticActuators?.[0]?.pulse(a, ms); } catch (e) {} };

  // ---------- hands ----------
  const up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion(), _s = V();
  function updateBones(s) {
    const J = s.hand.joints; let n = 0;
    for (const [p, c] of BONES) {
      const a = J[p], b = J[c]; if (!a || !b || !a.visible || !b.visible) continue;
      _a.copy(b.position).sub(a.position); const L = _a.length(); if (L < 1e-4) continue;
      const r = 0.92 * Math.min(a.jointRadius || 0.008, b.jointRadius || 0.008);
      _q.setFromUnitVectors(up, _a.divideScalar(L)); _s.set(r, L, r);
      _b.copy(a.position).add(b.position).multiplyScalar(0.5);
      s.bones.setMatrixAt(n++, _m.compose(_b, _q, _s));
    }
    s.bones.count = n; s.bones.instanceMatrix.needsUpdate = true;
  }
  function readHand(s) {
    const J = s.hand.joints, th = J['thumb-tip'], ix = J['index-finger-tip'];
    if (!th || !ix || !ix.visible || !th.visible) return false;
    th.getWorldPosition(_a); ix.getWorldPosition(s.tip); s.point.copy(_a).add(s.tip).multiplyScalar(0.5);
    const d = _a.distanceTo(s.tip); s.pinchDist = d;
    const was = s.pinch; s.pinch = was ? d < PINCH_OFF : d < PINCH_ON;
    const palm = J['middle-finger-metacarpal'];
    if (palm && palm.visible) {
      palm.getWorldPosition(_b); let m = 0;
      for (const f of ['middle-finger', 'ring-finger', 'pinky-finger']) { const t = J[f + '-tip']; if (t) { t.getWorldPosition(_c); m = Math.max(m, _c.distanceTo(_b)); } }
      s.fist = s.fist ? m < FIST_OFF : m < FIST_ON;
      if (s.fist && !s.pinch) s.point.copy(_b);       // a closed grip is centred on the palm
    }
    if (s.grab?.mode === 'pinch') { th.getWorldPosition(_a); s.point.copy(_a).add(s.tip).multiplyScalar(0.5); }
    else if (s.grab?.mode === 'fist' && palm?.visible) palm.getWorldPosition(s.point);
    if (s.handKind === 'spheres') updateBones(s); else s.bones.count = 0;
    return true;
  }

  // ---------- what is in reach ----------
  const isHandle = n => /Pull|Handle/i.test(n);
  const frontRe = /Door|Panel|Drawer(?!.*Box)|Pull-out(?!.*Box)|Susan_Door/;
  function grabbables(m) {
    if (m.gp) return m.gp;
    m.gp = k.partsOf(m).map(p => ({ p, handle: isHandle(p.mesh.name) && !/Pull-out/i.test(p.mesh.name), front: p.mesh.userData.face !== undefined || frontRe.test(p.mesh.name) && !/Box/.test(p.mesh.name) }))
      .filter(g => g.handle || g.front);
    return m.gp;
  }
  function nearest(pt) {
    let best = null;
    for (const m of movers) for (const g of grabbables(m)) {
      const o = g.p.obb; if (!g.p.c || g.p.c.distanceTo(pt) > g.p.r + HOVER) continue;
      o.clampPoint(pt, _d); const d = _d.distanceTo(pt), reach = g.handle ? REACH_HANDLE : REACH_FRONT, score = d - (g.handle ? 0.05 : 0);
      if (d < HOVER && (!best || score < best.score)) best = { m, part: g.p, handle: g.handle, d, reach, score, inReach: d <= reach };
    }
    return best;
  }
  function highlight(s, n, held) {
    const h = s.hl; const t = held ? 1 : n ? THREE.MathUtils.clamp(1 - (n.d - n.reach) / (HOVER - n.reach), 0, 1) : 0;
    if (t <= 0.02) { h.visible = false; return; }
    const o = (held || n).part.obb;
    h.visible = true; h.material.opacity = (held ? 0.5 : 0.10 + 0.4 * t * t) * ((held || n).handle ? 1 : 0.35);
    h.position.copy(o.center); _m.setFromMatrix3(o.rotation); h.quaternion.setFromRotationMatrix(_m);
    h.scale.copy(o.halfSize).multiplyScalar(2).addScalar(0.009);
  }

  // ---------- grabbing ----------
  const held = k.held;
  function startNear(s, n) {
    if (held.has(n.m)) return;
    k.loadContents(); const m = n.m; m.u = m.u ?? 0; m.coast = 0; m.soft = false; m.target = m.t = m.from = m.u;
    s.grab = { m, kind: 'near', mode: s.isHand ? (s.pinch ? 'pinch' : 'fist') : 'button', n, p0: s.point.clone(), prev: s.point.clone(), u0: m.u, acc: 0, pivot: m.node.getWorldPosition(V()), t0: performance.now(), moved: 0, vel: 0 };
    held.add(m); tick(900, 0.06); pulse(s, 0.5, 30);
  }
  function startFar(s, hit) {
    if (held.has(hit.m)) return;
    const g = k.grabStart(hit); s.ctrl.getWorldPosition(_a);
    Object.assign(g, { kind: 'far', prev: _a.clone(), t0: performance.now(), moved: 0, vel: 0, n: { part: k.partsOf(hit.m).find(p => isHandle(p.mesh.name)) || k.partsOf(hit.m)[0], handle: true } });
    s.grab = g; held.add(hit.m); tick(900, 0.06); pulse(s, 0.5, 30);
  }
  function stepTo(m, want) {                          // small steps, so a fast hand can't jump through another part
    want = THREE.MathUtils.clamp(want, m.kind === 'spin' ? -1 : 0, 1);
    for (let n = 0; n < 40 && Math.abs(want - m.u) > 1e-5; n++) {
      const next = m.u + THREE.MathUtils.clamp(want - m.u, -STEP_U, STEP_U), got = k.moveTo(m, next);
      if (Math.abs(got - next) > 1e-5) return true;   // touched something
    }
    return false;
  }
  function updateGrab(s, dt) {
    const g = s.grab, m = g.m; let want;
    if (g.kind === 'near') {
      g.moved += s.point.distanceTo(g.prev);
      if (m.kind === 'slide') want = g.u0 + _a.copy(s.point).sub(g.p0).dot(m.axis) / m.amount;
      else {
        _a.copy(g.prev).sub(g.pivot).projectOnPlane(m.axis); _b.copy(s.point).sub(g.pivot).projectOnPlane(m.axis);
        if (_a.length() > 0.03 && _b.length() > 0.03) g.acc += Math.atan2(_c.crossVectors(_a, _b).dot(m.axis), _a.dot(_b));
        want = g.u0 + g.acc / m.amount;
      }
      g.prev.copy(s.point);
      g.n.part.obb.clampPoint(s.point, _d);
      if (_d.distanceTo(s.point) > HOLD_BREAK) { drop(s); return; }
    } else {                                          // from a distance: hand travel along the part's path, doubled
      s.ctrl.getWorldPosition(_a); _b.copy(_a).sub(g.prev); g.prev.copy(_a); g.moved += _b.length();
      const e = 0.02, hi = Math.min(1, m.u + e), lo = Math.max(m.kind === 'spin' ? -1 : 0, m.u - e);
      const dP = k.pointAt(g, hi).sub(k.pointAt(g, lo)).divideScalar(hi - lo || e), L2 = dP.lengthSq();
      want = m.u + (L2 > 1e-6 ? 2 * _b.dot(dP) / L2 : 0);
    }
    const before = m.u; if (want < before) m.blocked = null;
    const hit = stepTo(m, want);
    if (hit && !g.bumped) { tick(260, 0.09); pulse(s, 0.8, 40); } g.bumped = hit;
    g.vel = 0.7 * g.vel + 0.3 * ((m.u - before) / Math.max(dt, 0.004));
    m.t = m.target = m.from = m.u;
  }
  function drop(s) {
    const g = s.grab; if (!g) return; s.grab = null; const m = g.m; held.delete(m);
    const quick = performance.now() - g.t0 < 350 && g.moved < 0.02;
    if (quick && g.kind === 'far') { k.toggle(m); return; }        // a quick pinch or trigger press at a distance opens or closes it
    if (m.kind === 'spin') { m.from = m.t = m.u; m.target = Math.round(m.u * 4) / 4; return; }
    m.coast = THREE.MathUtils.clamp(g.vel, -3, 3); if (m.u < 0.12 && m.coast < 0.3) m.coast = -0.3;
  }
  function onSelect(s, btn) {
    if (ar || s.grab || s.tele || pointing(s)) return;
    s.btn = btn;
    if (s.poking) return;
    if (!s.isHand) { s.grip.getWorldPosition(s.point); const n = nearest(s.point); if (n && n.d < 0.10) return startNear(s, n); }
    else if (s.near?.inReach || performance.now() - (s.reachT || 0) < 150) return;     // the near grab handles this pinch
    const o = s.ctrl.getWorldPosition(V()), d = new THREE.Vector3(0, 0, -1).applyQuaternion(s.ctrl.getWorldQuaternion(new THREE.Quaternion()));
    if (panelRay(o, d)) return;
    const h = k.hitMover(o, d);
    if (h && h.point.distanceTo(o) < 3) return startFar(s, h);
    s.tele = { t0: performance.now(), ok: false, at: V() };
  }
  function onSelectEnd(s, btn) {
    if (ar) return;
    if (s.btn && btn !== s.btn) return;      // the other button was the one holding
    if (s.grab && (s.grab.kind === 'far' || !s.isHand)) drop(s);
    if (s.tele) { const t = s.tele; s.tele = null; if (t.ok && performance.now() - t.t0 > 120) teleport(t.at); }
  }

  // ---------- pinch teleport ----------
  const ARC = 28, arcPos = new Float32Array(ARC * 3);
  const arc = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(arcPos, 3)), new THREE.LineBasicMaterial({ color: BRASS, toneMapped: false }));
  arc.frustumCulled = false; arc.visible = false; scene.add(arc);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.2, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: BRASS, transparent: true, opacity: 0.9, toneMapped: false, depthWrite: false }));
  ring.add(new THREE.Mesh(new THREE.CircleGeometry(0.05, 24).rotateX(-Math.PI / 2), ring.material)); ring.visible = false; scene.add(ring);
  function arcFrom(o, d) {                                            // draws the arc and ring; returns where it lands and whether you can stand there
    let hit = false, n = 0; _c.copy(o); _b.copy(d).multiplyScalar(5.2);
    for (; n < ARC; n++) {
      arcPos.set([_c.x, _c.y, _c.z], n * 3);
      if (hit) break;
      _d.copy(_c).addScaledVector(_b, 0.04); _b.y -= 9.8 * 0.04;
      if (_d.y <= 0.01) { const f = _c.y / Math.max(1e-4, _c.y - _d.y); _d.lerpVectors(_c, _d, f); _d.y = 0.01; hit = true; }
      _c.copy(_d);
    }
    for (let j = n + 1; j < ARC; j++) arcPos.set([_c.x, _c.y, _c.z], j * 3);
    arc.geometry.attributes.position.needsUpdate = true;
    const ok = hit && !k.blocked(_c.x, _c.z), col = ok ? BRASS : 0xb0483a; arc.material.color.set(col); ring.material.color.set(col);
    arc.visible = true; ring.visible = hit; ring.position.copy(_c);
    return { ok, at: _c.clone() };
  }
  function aimTeleport(s) {
    s.ctrl.getWorldPosition(_a); const r = arcFrom(_a.clone(), new THREE.Vector3(0, 0, -1).applyQuaternion(s.ctrl.getWorldQuaternion(_q)));
    s.tele.ok = r.ok; s.tele.at.copy(r.at);
  }

  // ---------- point to go: index out, the rest curled, then close the hand (or flick) ----------
  const PT = { HOLD: 150, BACK: 180, ARM: 450, COOL: 700, FLICK: 1.5, FLICK_MAX: 12 };
  const pointing = s => s.pt.on || !!s.pt.arm || performance.now() < s.pt.cool;
  const jw = (s, n, out) => { const j = s.hand.joints[n]; return j && j.visible ? j.getWorldPosition(out) : null; };
  const p1 = V(), p2 = V(), p3 = V(), p4 = V(), p5 = V();
  function fingerRatio(s, f) {                                        // knuckle-to-tip distance over the finger's length: 1 straight, about 0.4 curled
    const a = jw(s, f + '-phalanx-proximal', p1), b = jw(s, f + '-phalanx-intermediate', p2), c = jw(s, f + '-phalanx-distal', p3), t = jw(s, f + '-tip', p4);
    return a && b && c && t ? a.distanceTo(t) / Math.max(1e-4, a.distanceTo(b) + b.distanceTo(c) + c.distanceTo(t)) : -1;
  }
  function pointPose(s, was) {                                        // { index: straight, curl: the other three are folded }
    const rs = ['middle-finger', 'ring-finger', 'pinky-finger'].map(f => fingerRatio(s, f)), ri = fingerRatio(s, 'index-finger'); if (ri < 0 || rs.some(r => r < 0)) return null;
    const curl = Math.max(...rs) < (was ? 0.84 : 0.76);
    const m = jw(s, 'index-finger-metacarpal', p5), a = jw(s, 'index-finger-phalanx-proximal', p1), t = jw(s, 'index-finger-tip', p4);
    const line = m && a && t ? _a.copy(a).sub(m).normalize().dot(_b.copy(t).sub(a).normalize()) : 0;
    return { index: ri > (was ? 0.86 : 0.93) && line > (was ? 0.35 : 0.55), curl, ri };
  }
  function resetPoint(s) { const p = s.pt; p.on = false; p.t = 0; p.arm = null; p.hist.length = 0; p.fresh = true; p.fast = 0; p.hasPrev = false; }
  function onPanel(o, d) {
    if (!panel.visible) return false; panel.updateWorldMatrix(true, false); const inv = new THREE.Matrix4().copy(panel.matrixWorld).invert(), lo = o.clone().applyMatrix4(inv), ld = d.clone().transformDirection(inv);
    if (ld.z >= -1e-4 || lo.z <= 0) return false; const t = -lo.z / ld.z; return t < 0.7 && Math.abs(lo.x + ld.x * t) < PW / 2 + 0.04 && Math.abs(lo.y + ld.y * t) < PH / 2 + 0.04;
  }
  function targetAt(p, t) { let r = null; for (const h of p.hist) if (h.t <= t) r = h; return r || p.hist[0] || null; }
  function commit(s, target) {
    const p = s.pt; resetPoint(s); p.cool = performance.now() + PT.COOL; s.wasClosed = true; s.reachT = 0;
    if (!target || !target.ok) { tick(220, 0.05); return; }
    teleport(target.at); for (const q of slots) { q.pt.hist.length = 0; q.pt.fresh = true; q.pt.hasPrev = false; }
  }
  function updatePoint(s, dt) {
    const p = s.pt, now = performance.now();
    if (!s.isHand || !s.tipOk || s.grab || s.tele || s.poking || (s.near && (s.near.inReach || s.near.d < 0.10)) || now < p.cool) { resetPoint(s); return; }
    const q = pointPose(s, p.on); if (!q) { resetPoint(s); return; }
    if (p.arm) {                                                      // the index has started to close: wait for the pinch or fist, then go to where it was pointing
      if (s.pinch || q.ri < 0.62) return commit(s, p.arm.target);          // (s.fist ignores the index, so a pointing hand counts as one)
      if (!q.curl || now - p.arm.t > PT.ARM) { resetPoint(s); return; }
      if (q.index) { p.arm = null; } else { if (p.arm.target) { ring.visible = true; ring.position.copy(p.arm.target.at); } return; }
    }
    const good = q.index && q.curl;
    if (!p.on) {
      if (!good || s.pinch) { p.t = 0; p.hasPrev = false; return; }
      p.t += dt * 1000; if (p.t < PT.HOLD) return;
      p.on = true; p.fresh = true; p.hist.length = 0; p.fast = 0; p.hasPrev = false; tick(1100, 0.03);
    }
    if (s.pinch) return commit(s, targetAt(p, now - PT.BACK));
    if (!good) {
      if (q.curl && !q.index) { p.on = false; p.t = 0; p.arm = { t: now, target: targetAt(p, now - PT.BACK) }; return; }
      resetPoint(s); return;
    }
    // flick: fingertip speed in the play space, so walking with the thumbstick doesn't count
    const tipL = s.hand.joints['index-finger-tip'].position;
    if (p.hasPrev && dt > 0) { const v = tipL.distanceTo(p.prev) / dt; p.fast = v > PT.FLICK && v < PT.FLICK_MAX ? p.fast + 1 : 0; if (p.fast === 1) p.flickT = now; }
    p.prev.copy(tipL); p.hasPrev = true;
    if (p.fast >= 2) return commit(s, targetAt(p, p.flickT - PT.BACK));
    // aim along the finger, smoothed
    jw(s, 'index-finger-tip', p4); jw(s, 'index-finger-phalanx-proximal', p1); _a.copy(p4).sub(p1).normalize(); const a = p.fresh ? 1 : 1 - Math.exp(-dt / 0.06);
    p.o.lerp(p4, a); p.d.lerp(_a, a).normalize(); p.fresh = false;
    if (onPanel(p.o, p.d)) { p.hist.length = 0; return; }
    const r = arcFrom(p.o, p.d); p.hist.push({ t: now, ok: r.ok, at: r.at }); while (p.hist.length && now - p.hist[0].t > 800) p.hist.shift();
  }
  function teleport(at) {
    rig.position.x += at.x - head.x; rig.position.z += at.z - head.z; tick(600, 0.05);
    head.x = at.x; head.z = at.z; panelPlaced = false;
  }

  // ---------- poke panel: colours, sink, close all, exit ----------
  const PW = 0.36, PH = 0.27, CW = 1080, CH = 810, PX = CW / PW;
  const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH; const cx = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const panel = new THREE.Group(); panel.visible = false; scene.add(panel);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, transparent: true })); panel.add(face);
  let collapsed = false, panelPlaced = false, hoverBtn = null, downBtn = null, downT = 0, fps = 0;
  const B = [];
  const add = (id, x, y, w, h, label, act, on, sw) => B.push({ id, x, y, w, h, label, act, on, sw });
  const names = Object.keys(k.SCHEMES);
  names.forEach((key, n) => add('s-' + key, 40 + (n % 3) * 340, 120 + Math.floor(n / 3) * 130, 320, 112, k.SCHEMES[key].label, () => k.applyScheme(key), () => k.scheme() === key, k.SCHEMES[key].base));
  add('k-under', 40, 448, 490, 112, 'Undermount', () => k.setSink('undermount'), () => k.sink() === 'undermount');
  add('k-farm', 550, 448, 490, 112, 'Farmhouse', () => k.setSink('farmhouse'), () => k.sink() === 'farmhouse');
  add('close', 40, 630, 320, 112, 'Close everything', () => movers.forEach(m => { if (Math.abs(m.u || 0) > 0.001 && !held.has(m)) { m.from = m.t = m.u; m.target = 0; m.coast = 0; m.blocked = null; } }), () => false);
  add('hide', 380, 630, 320, 112, 'Hide panel', () => setCollapsed(true), () => false);
  add('exit', 720, 630, 320, 112, 'Leave VR', () => renderer.xr.getSession()?.end(), () => false);
  const chip = { id: 'show', x: 340, y: 330, w: 400, h: 150, label: 'Colours and sink', act: () => setCollapsed(false), on: () => false };
  const buttons = () => collapsed ? [chip] : B;
  function setCollapsed(c) { collapsed = c; draw(); }
  function rr(x, y, w, h, r) { cx.beginPath(); cx.roundRect(x, y, w, h, r); }
  function draw() {
    cx.clearRect(0, 0, CW, CH);
    if (!collapsed) {
      rr(4, 4, CW - 8, CH - 8, 44); cx.fillStyle = 'rgba(26,28,31,.96)'; cx.fill(); cx.lineWidth = 3; cx.strokeStyle = 'rgba(236,230,218,.25)'; cx.stroke();
      cx.fillStyle = '#c9a56a'; cx.font = '600 40px "Space Grotesk",system-ui,sans-serif'; cx.textBaseline = 'middle'; cx.textAlign = 'left';
      cx.fillText('Cabinet colour', 44, 68); cx.fillText('Sink', 44, 408);
      cx.fillStyle = '#b4ada0'; cx.font = '400 28px Inter,system-ui,sans-serif'; cx.fillText('Touch a button with your fingertip', 44, 778);
      cx.textAlign = 'right'; if (fps && k.measure && k.measure()) cx.fillText(fps + ' fps', CW - 44, 778);
    }
    for (const b of buttons()) {
      const on = b.on(), dn = downBtn === b, hv = hoverBtn === b;
      rr(b.x, b.y, b.w, b.h, 28); cx.fillStyle = on || dn ? '#c9a56a' : hv ? '#4a4c50' : '#34363a'; cx.fill();
      if (collapsed) { cx.lineWidth = 3; cx.strokeStyle = '#c9a56a'; cx.stroke(); }
      let tx = b.x + b.w / 2; cx.textAlign = 'center';
      if (b.sw) { cx.beginPath(); cx.arc(b.x + 58, b.y + b.h / 2, 32, 0, 7); cx.fillStyle = b.sw; cx.fill(); cx.lineWidth = 3; cx.strokeStyle = 'rgba(0,0,0,.35)'; cx.stroke(); tx = b.x + 106; cx.textAlign = 'left'; }
      cx.fillStyle = on || dn ? '#1d1a14' : '#ece6da'; cx.font = '500 34px Inter,system-ui,sans-serif'; cx.fillText(b.label, tx, b.y + b.h / 2 + 2);
    }
    tex.needsUpdate = true;
  }
  const at = (lx, ly) => { const x = (lx + PW / 2) * PX, y = (PH / 2 - ly) * PX; return buttons().find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || null; };
  function press(b) { downBtn = b; downT = performance.now(); tick(1500, 0.07); try { b.act(); } catch (e) { console.error(e); } draw(); }
  const _inv = new THREE.Matrix4();
  function panelRay(o, d) {
    if (!panel.visible) return false;
    panel.updateWorldMatrix(true, false); _inv.copy(panel.matrixWorld).invert();
    const lo = o.clone().applyMatrix4(_inv), ld = d.clone().transformDirection(_inv); if (ld.z >= -1e-4 || lo.z <= 0) return false;
    const t = -lo.z / ld.z, b = at(lo.x + ld.x * t, lo.y + ld.y * t);
    if (b) press(b);
    return !!b || (!collapsed && Math.abs(lo.x + ld.x * t) < PW / 2 && Math.abs(lo.y + ld.y * t) < PH / 2);
  }
  function placePanel() {
    _a.set(0, 0, -1).applyQuaternion(headQ); _a.y = 0; if (_a.lengthSq() < 1e-4) _a.set(0, 0, -1); _a.normalize();
    _b.set(-_a.z, 0, _a.x);                                          // the viewer's right
    panel.position.copy(head).addScaledVector(_a, 0.42).addScaledVector(_b, -0.30); panel.position.y = Math.max(0.75, head.y - 0.36);
    panel.lookAt(head); panelPlaced = true; for (const s of slots) { s.pokeZ = -1; s.pokeArmed = false; }
  }
  function updatePanel() {
    if (!panelPlaced || panel.position.distanceTo(head) > 1.1) placePanel();
    panel.updateWorldMatrix(true, false); _inv.copy(panel.matrixWorld).invert();
    let hv = null;
    for (const s of slots) {
      s.poking = false; if (!s.src || !s.isHand || !s.tipOk) { s.pokeZ = -1; s.pokeArmed = false; continue; }
      _a.copy(s.tip).applyMatrix4(_inv); const b = at(_a.x, _a.y), near = (collapsed ? !!b : Math.abs(_a.x) < PW / 2 + 0.03 && Math.abs(_a.y) < PH / 2 + 0.03) && _a.z < 0.09 && _a.z > -0.06;
      s.poking = near && !s.grab;
      if (near && b && _a.z > -0.03) hv = b;
      if (_a.z > 0.015) s.pokeArmed = true;
      if (s.pokeArmed && b && near && s.pokeZ > 0.004 && _a.z <= 0.004 && !s.grab) { s.pokeArmed = false; press(b); }
      s.pokeZ = _a.z;
    }
    const rel = downBtn && performance.now() - downT > 160;
    if (hv !== hoverBtn || rel) { if (rel) downBtn = null; hoverBtn = hv; draw(); }
  }

  // ---------- session ----------
  let saved = null;
  const glass = [];
  renderer.xr.addEventListener('sessionstart', () => {
    const v = k.enter(); saved = v; camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0); rig.rotation.set(0, v.yaw, 0);
    k.loadContents();
    const ses = renderer.xr.getSession(), rates = ses.supportedFrameRates ? Array.from(ses.supportedFrameRates) : [];
    const want = rates.includes(90) ? 90 : rates.includes(72) ? 72 : 0;
    if (want) ses.updateTargetFrameRate?.(want).catch(() => {});
    glass.length = 0;                                                // transmission would draw the room twice: use plain clear glass in VR
    scene.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.transmission > 0) { glass.push([m, m.transmission, m.transparent, m.opacity]); m.transmission = 0; m.transparent = true; m.opacity = 0.12; m.needsUpdate = true; } });
    if (ar) { backdrop.visible = true; ses.addEventListener('selectstart', rayDown); ses.addEventListener('selectend', rayUp); slots.forEach(s => { s.body.visible = s.line.visible = false; }); }
    panelPlaced = false; panel.visible = !ar; collapsed = false; stat.n = stat.t = 0; stat.slow = 0; stat.target = want; draw();
    placeT = performance.now();
  });
  renderer.xr.addEventListener('sessionend', () => {
    slots.forEach(s => { drop(s); s.tele = null; resetPoint(s); s.pt.cool = 0; s.hl.visible = s.line.visible = false; }); arc.visible = ring.visible = panel.visible = false;
    backdrop.visible = false; rays.forEach(r => release(r, true)); rays.clear(); rig.position.y = 0; ar = false;
    glass.forEach(([m, t, tr, o]) => { m.transmission = t; m.transparent = tr; m.opacity = o; m.needsUpdate = true; });
    rig.rotation.set(0, 0, 0); k.leave(saved);
  });
  renderer.xr.setFoveation(0.8);
  const stat = { n: 0, t: 0, slow: 0, target: 0 }; let placeT = 0;

  function update(dt) {
    if (!inXR()) return;
    rig.updateMatrixWorld(); head.setFromMatrixPosition(camera.matrixWorld); camera.getWorldQuaternion(headQ);
    if (ar) return updateAR(dt);
    if (placeT && performance.now() - placeT > 400) { placeT = 0; panelPlaced = false; rig.position.x += k.start.x - head.x; rig.position.z += k.start.z - head.z; head.x = k.start.x; head.z = k.start.z; }      // once the head pose has settled
    if (!slots.some(s => s.tele)) arc.visible = ring.visible = false;
    for (const s of slots) s.tipOk = s.src && s.isHand ? readHand(s) : (s.src && s.grip.getWorldPosition(s.point), false);
    updatePanel();
    for (const s of slots) {
      if (!s.src) continue;
      const ok = !s.isHand || s.tipOk;
      if (!s.grab) s.near = ok && !s.poking ? nearest(s.point) : null;
      if (s.isHand) {
        if (!ok && s.grab?.kind === 'near') { if ((s.lost = (s.lost || 0) + dt) > 0.4) drop(s); } else s.lost = 0;    // ride out brief tracking loss
        const closed = s.pinch || s.fist, now = performance.now();
        if (!closed && s.near?.inReach) { s.reachT = now; s.reachN = s.near; }        // closing the fingers moves the pinch point a little
        if (ok && closed && !s.wasClosed && !s.grab && !s.tele && !s.poking) { const n = now - (s.reachT || 0) < 150 ? s.reachN : s.near?.inReach ? s.near : null; if (n) startNear(s, n); }
        if (ok && s.grab?.kind === 'near' && !(s.grab.mode === 'pinch' ? s.pinch : s.fist)) drop(s);
        if (ok) s.wasClosed = closed;
        if (s.grab) s.tele = null;
      }
      if (s.grab && ok) updateGrab(s, dt);
      updatePoint(s, dt);
      highlight(s, s.near, s.grab?.n);
      if (s.skinMat) { const want = s.grab ? 0.6 : s.near ? THREE.MathUtils.clamp(0.6 + (s.near.d - 0.05) * 5, 0.6, 1) : 1; s.skinMat.opacity += (want - s.skinMat.opacity) * Math.min(1, dt * 10); }   // see the handle through the hand
      if (s.tele) aimTeleport(s);
      const showRay = !s.grab && !s.tele && !s.poking && !s.pt.on && !s.pt.arm && !(s.near && s.near.d < 0.12);
      s.line.visible = showRay; s.line.scale.z = s.isHand ? 0.35 : 1.5;
    }
    stat.n++; stat.t += dt;
    if (stat.t >= 1) {
      const was = fps; fps = Math.round(stat.n / stat.t); window.__xrFps = fps; stat.n = stat.t = 0;
      stat.slow = fps < stat.target * 0.93 ? stat.slow + 1 : 0;
      if (stat.target === 90 && stat.slow >= 4) { stat.target = 72; renderer.xr.getSession()?.updateTargetFrameRate?.(72).catch(() => {}); }   // can't hold 90: steady 72 instead
      if (panel.visible && !collapsed && Math.abs(fps - was) > 2) draw();
    }
  }
  // ---------- phone walking: an opaque room over the camera, moved by the phone's own tracking, parts pulled by touch ----------
  // three.js clears to transparent over a camera feed, so a dark sphere round the head hides it wherever there is no geometry.
  const backdrop = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 12), new THREE.MeshBasicMaterial({ color: 0x1d1f22, side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false }));
  backdrop.renderOrder = -1000; backdrop.frustumCulled = false; backdrop.visible = false; scene.add(backdrop);
  const rays = new Map(), rayM = new THREE.Matrix4();               // input source -> the part it is pulling
  function rayOf(frame, src) {
    const pose = frame && frame.getPose(src.targetRaySpace, renderer.xr.getReferenceSpace()); if (!pose) return null;
    rig.updateMatrixWorld(); rayM.fromArray(pose.transform.matrix).premultiply(rig.matrixWorld);
    return { o: new THREE.Vector3().setFromMatrixPosition(rayM), d: new THREE.Vector3(0, 0, -1).transformDirection(rayM) };
  }
  function rayDown(e) {
    const r = rayOf(e.frame, e.inputSource); if (!r) return;
    const h = k.hitMover(r.o, r.d); if (!h || held.has(h.m) || h.point.distanceTo(r.o) > 4) return;
    const g = k.grabStart(h); Object.assign(g, { src: e.inputSource, d0: r.d.clone(), o0: r.o.clone(), u0: h.m.u, t0: performance.now(), drag: false, vel: 0 });
    held.add(h.m); rays.set(e.inputSource, g);
  }
  function rayUp(e) { const g = rays.get(e.inputSource); if (g) { rays.delete(e.inputSource); release(g); } }
  function release(g, quiet) {
    const m = g.m; held.delete(m);
    if (!g.drag) { if (!quiet) k.toggle(m); return; }                 // a tap opens or closes it
    if (m.kind === 'spin') { m.from = m.t = m.u; m.target = Math.round(m.u * 4) / 4; return; }
    m.coast = THREE.MathUtils.clamp(g.vel, -3, 3); if (m.u < 0.12 && m.coast < 0.3) m.coast = -0.3;
  }
  function rayMove(g, r, dt) {
    if (!g.drag && (g.d0.angleTo(r.d) > 0.02 || g.o0.distanceTo(r.o) > 0.05)) { g.drag = true; tick(900, 0.06); }
    if (!g.drag) return;
    const m = g.m, lo = m.kind === 'spin' ? -1 : 0, dist = u => { _a.copy(k.pointAt(g, u)).sub(r.o); const t = Math.max(0, _a.dot(r.d)); return _a.addScaledVector(r.d, -t).lengthSq(); };
    let best = m.u, bd = dist(m.u), a = Math.max(lo, m.u - 0.3), b = Math.min(1, m.u + 0.3);
    for (let pass = 0; pass < 2; pass++) { const w = (b - a) / 24; let c = best; for (let i = 0; i <= 24; i++) { const u = a + w * i, f = dist(u); if (f < bd) { bd = f; c = u; } } best = c; a = Math.max(lo, best - w); b = Math.min(1, best + w); }
    const before = m.u; if (best < before) m.blocked = null;
    const hit = stepTo(m, best); if (hit && !g.bumped) tick(260, 0.09); g.bumped = hit;
    g.vel = 0.7 * g.vel + 0.3 * ((m.u - before) / Math.max(dt, 0.004)); m.t = m.target = m.from = m.u;
  }
  function placeAt(spot) {                                            // stand at a spot in plan, facing its way
    if (!spot) return;
    const a = spot.yaw - new THREE.Euler().setFromQuaternion(headQ, 'YXZ').y, dx = rig.position.x - head.x, dz = rig.position.z - head.z, c = Math.cos(a), sn = Math.sin(a);
    rig.position.x = spot.x + dx * c + dz * sn; rig.position.z = spot.z - dx * sn + dz * c; rig.rotation.y += a;
    head.x = spot.x; head.z = spot.z; arSpot = spot;
  }
  function updateAR(dt) {
    backdrop.position.copy(head);
    if (placeT && performance.now() - placeT > 400) { placeT = 0; placeAt(k.arStart()); }   // once the pose has settled
    const frame = renderer.xr.getFrame();
    for (const [src, g] of rays) { const r = rayOf(frame, src); if (r) rayMove(g, r, dt); }
    k.arInside(k.blocked(head.x, head.z));
  }
  window.__xr = { slots, panel, buttons, nearest, stat, ring, arc, pointPose, fallback };            // for scripted tests
  return { update, head, headQ, held, placeAt, rays, spot: () => arSpot, setAR(v) { ar = v; } };
}

// Enter VR button: says plainly when the page that hosts this one does not allow VR.
export async function vrButton(renderer, slot, onStatus) {
  const b = document.createElement('button'); b.id = 'vrBtn'; b.type = 'button'; slot.appendChild(b);
  const say = (code, label, msg) => { b.dataset.state = code; b.textContent = label; b.disabled = code !== 'ready'; b.title = msg; b.hidden = code === 'none'; onStatus(code, msg); };
  if (!navigator.xr) return say('none', 'VR', 'This browser has no VR. Open this page in the Quest Browser to step inside.');
  let allowed = null; try { const p = document.permissionsPolicy || document.featurePolicy; allowed = p ? p.allowsFeature('xr-spatial-tracking') : null; } catch (e) {}
  let ok = false;
  try { ok = await navigator.xr.isSessionSupported('immersive-vr'); }
  catch (e) { return say('blocked', 'VR blocked here', 'VR is blocked by the site showing this page (' + (e.name || 'error') + ').'); }
  if (allowed === false) return say('blocked', 'VR blocked here', 'VR is blocked by the site showing this page (its frame does not allow xr-spatial-tracking).');
  if (!ok) return say('none', 'VR', 'No headset found. Open this page in the Quest Browser to step inside.');
  let ses = null;
  say('wait', 'Enter VR', 'VR is available; the kitchen is still loading.');
  if (!window.__kitchenLoaded) await new Promise(r => document.addEventListener('kitchen-ready', r, { once: true }));
  say('ready', 'Enter VR', 'VR is available on this device.');
  b.onclick = async () => {
    if (ses) { ses.end(); return; }
    try {
      ses = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking', 'layers'] });
      ses.addEventListener('end', () => { ses = null; b.textContent = 'Enter VR'; });
      await renderer.xr.setSession(ses); b.textContent = 'Leave VR';
    } catch (e) { try { ses?.end(); } catch (_) {} ses = null; const denied = e.name === 'SecurityError'; say(denied ? 'blocked' : 'ready', denied ? 'VR blocked here' : 'Enter VR', denied ? 'VR is blocked by the site showing this page.' : 'VR could not start: ' + e.message); }
  };
}

// "Walk with phone": WebXR immersive-ar (Chrome on Android with ARCore). Shown only where the browser says it can start.
export async function arButton(renderer, b, ui, xr, onStatus) {
  const say = (code, msg) => { b.hidden = code !== 'ready'; b.title = msg; onStatus(code, msg); };
  b.hidden = true;
  if (/OculusBrowser|Quest/i.test(navigator.userAgent)) return say('none', '');        // headsets have Enter VR
  if (!navigator.xr) return say('none', 'Walking with the phone needs Chrome on Android.');
  let allowed = null; try { const p = document.permissionsPolicy || document.featurePolicy; allowed = p ? p.allowsFeature('xr-spatial-tracking') : null; } catch (e) {}
  if (allowed === false) return say('blocked', 'Walking with the phone is blocked by the site showing this page.');
  let ok = false;
  try { ok = await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { return say('blocked', 'Walking with the phone is blocked by the site showing this page (' + (e.name || 'error') + ').'); }
  if (!ok) return say('none', 'Walking with the phone needs Chrome on Android with ARCore.');
  if (!window.__kitchenLoaded) await new Promise(r => document.addEventListener('kitchen-ready', r, { once: true }));
  say('ready', 'Walk with phone is available on this device.');
  let ses = null;
  const start = async () => {
    const opts = { optionalFeatures: ['dom-overlay'], domOverlay: { root: ui.root } };
    let space = 'local-floor';
    try { ses = await navigator.xr.requestSession('immersive-ar', { ...opts, requiredFeatures: ['local-floor'] }); }
    catch (e) { if (e.name === 'SecurityError') throw e; space = 'local'; ses = await navigator.xr.requestSession('immersive-ar', opts); }
    renderer.xr.setReferenceSpaceType(space); xr.setAR(true);
    ses.addEventListener('end', () => { ses = null; b.textContent = 'Walk with phone'; ui.root.hidden = true; renderer.xr.setReferenceSpaceType('local-floor'); });
    try { await renderer.xr.setSession(ses); } catch (e) { xr.setAR(false); ses.end().catch(() => {}); throw e; }
    if (space === 'local') ui.setHeight(1.5);
    ui.root.hidden = false; b.textContent = 'Leave';
  };
  b.onclick = async () => {
    if (ses) { ses.end(); return; }
    try { await start(); } catch (e) { ses = null; xr.setAR(false); ui.root.hidden = true; say(e.name === 'SecurityError' ? 'blocked' : 'ready', e.name === 'SecurityError' ? 'Walking with the phone is blocked by the site showing this page.' : 'Walk with phone could not start: ' + e.message); }
  };
  ui.leave.onclick = () => ses && ses.end();
}
