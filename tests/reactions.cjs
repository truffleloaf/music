const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const code = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const context = vm.createContext({ reducedMotion: { matches: false }, detailView: null, current: { id: 'sape' } });
vm.runInContext(code.slice(code.indexOf('const spring ='), code.indexOf('// These are illustrative')), context);
const spring = vm.runInContext('spring', context);
for (const id of ['sape', 'sompoton', 'rebana-ubi']) {
  const peaks = [];
  for (const index of [0, 7]) {
    spring.x = spring.v = 0;
    context.kickSpring(id, index);
    let peak = 0;
    for (let i = 0; i < 180; i++) {
      context.stepSpring(spring, 1 / 600);
      peak = Math.max(peak, Math.abs(spring.x));
    }
    assert.ok(Math.abs(spring.x) < .003, id + ' settles within 300ms');
    peaks.push(peak);
  }
  assert.ok(peaks[1] < peaks[0], id + ' high keys have smaller motion');
  for (let i = 0; i < 1000; i++) {
    context.kickSpring(id, i % 8);
    context.stepSpring(spring, i % 3 === 0 ? .05 : 1 / 144);
    assert.ok(Number.isFinite(spring.x) && Number.isFinite(spring.v));
    assert.ok(Math.abs(spring.x) <= .9, 'rapid input remains bounded');
  }
}
const state = { x: .2, v: 10, frequency: 45, damping: 25 };
const split = { ...state }, whole = { ...state };
context.stepSpring(whole, .04);
for (let i = 0; i < 4; i++) context.stepSpring(split, .01);
assert.ok(Math.abs(split.x - whole.x) < 1e-10, 'frame-rate independent spring');

(async () => {
  const THREE = await import(require('node:url').pathToFileURL(path.join(root, 'vendor/three.module.js')));
  const source = new THREE.Group();
  const texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map: texture });
  const geometry = new THREE.BoxGeometry();
  source.add(new THREE.Mesh(geometry, material));
  const clone = context.cloneDetailModel(source);
  const mesh = clone.children[0];
  assert.notEqual(mesh.geometry, geometry);
  assert.notEqual(mesh.material, material);
  assert.notEqual(mesh.material.map, texture);
  let ownedDisposals = 0, sharedDisposals = 0;
  for (const resource of [mesh.geometry, mesh.material, mesh.material.map])
    resource.addEventListener('dispose', () => ownedDisposals++);
  for (const resource of [geometry, material, texture])
    resource.addEventListener('dispose', () => sharedDisposals++);
  const reaction = new THREE.Group();
  reaction.add(clone);
  context.detailView = { reaction, renderer: { renderLists: { dispose() {} } } };
  context.clearDetailModel();
  assert.equal(ownedDisposals, 3);
  assert.equal(sharedDisposals, 0, 'gallery resources survive switching');
  assert.equal(reaction.children.length, 0);
  context.reducedMotion.matches = true;
  context.kickSpring('sape', 0);
  context.animateReaction(.02);
  assert.equal(spring.x, 0); assert.equal(spring.v, 0);
  assert.equal(reaction.scale.x, 1);
  console.log('PASS: spring timing, key strength, rapid-input stability, frame independence, resource disposal and reduced-motion reset.');
})().catch(error => { console.error(error); process.exitCode = 1; });
