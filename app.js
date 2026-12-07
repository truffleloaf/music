const INSTRUMENTS = [
  {
    id: 'sape',
    name: 'Sape',
    region: 'Sarawak',
    people: 'Orang Ulu: Kenyah, Kayan, Kelabit',
    short: 'A boat-shaped lute carved from a single block of wood, with a voice that sounds like water moving through the rainforest.',
    body: 'The sape belongs to the Orang Ulu, the "upriver people" of central Borneo. A maker hollows the whole instrument out of one log, then paints the soundboard with Orang Ulu motifs such as the tree of life. Early sape had two rattan strings and three frets; today\'s have up to five strings over movable wooden frets.',
    facts: [['Family', 'Plucked lute'], ['Made from', 'One block of hardwood, metal strings'], ['Heard at', 'Weddings, births, harvest, longhouse gatherings']],
    photo: 'assets/sape.jpg', model: 'models/sape.glb', audio: 'audio/sape.mp3',
    credit: 'Sound: "Sape player performance at Balikpapan" by Hisyam (WMID), Wikimedia Commons, CC BY-SA 4.0 (excerpt).',
    scale: 2.6
  },
  {
    id: 'sompoton',
    name: 'Sompoton',
    region: 'Sabah',
    people: 'Kadazan-Dusun and Murut',
    short: 'A mouth organ made from a dried gourd and eight bamboo pipes, played at the Kaamatan harvest festival.',
    body: 'Eight bamboo pipes sit in a raft of two rows of four, set into a dried bottle gourd and sealed with beeswax. The gourd is the wind chamber: the player blows through its long neck, and thin reeds inside the pipes sound the notes. One pipe is silent and only balances the bundle.',
    facts: [['Family', 'Free-reed mouth organ'], ['Made from', 'Bottle gourd, lampaki bamboo, rattan, beeswax'], ['Heard at', 'Kaamatan, ceremonies, solo playing']],
    photo: 'assets/sompoton.jpg', model: 'models/sompoton.glb', audio: 'audio/sompoton.mp3',
    credit: 'Sound: a synthesised reconstruction, not a field recording. It uses the pipe pitches measured on three Sabah sompotons by Hamdan et al. (BioResources, 2022): the gobou drone near 400 Hz under a pentatonic phrase. A real recording will replace it.',
    scale: 2.1
  },
  {
    id: 'rebana-ubi',
    name: 'Rebana ubi',
    region: 'Kelantan',
    people: 'Malay communities of the east coast',
    short: 'The largest of the rebana drums, ringed with painted wooden wedges that fan out like the rays of the sun.',
    body: 'Rebana ubi makers hollow the body from merbau wood, stretch buffalo hide across it and lace it tight with rattan. The ring of wooden wedges around the body tunes the hide. The drums are painted in bright colours and played in groups, their deep beat carrying across the fields.',
    facts: [['Family', 'Single-headed drum'], ['Made from', 'Merbau wood, buffalo hide, rattan'], ['Size', 'About 70 cm across']],
    photo: 'assets/rebana-ubi.jpg', model: 'models/rebana-ubi.glb', audio: 'audio/rebana-ubi.mp3',
    credit: 'Stand-in sound: "rebana4.wav" by rivv3t on Freesound (CC0), a smaller Malaysian frame rebana. A rebana ubi recording will replace it.',
    scale: 2.4, restY: 0.85
  }
];

const $ = (selector, root = document) => root.querySelector(selector);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const dialog = $('#detail');
const views = [];
const models = new Map();
const buffers = new Map();
const voices = new Set();
let libraries, detailView, detailViewPromise, current, returnFocus, session = 0, audioEpoch = 0;
let audioContext, originalVoice, sampleWanted = false, sampleRequest = 0, noteTimer;
let closingTimer, hasPlayedKey = false, audioBlocked = false;
const spring = { x: 0, v: 0, frequency: 40, damping: 24 };

function kickSpring(id, index) {
  spring.frequency = (id === 'sape' ? 70 : id === 'sompoton' ? 38 : 45) + index * 3;
  spring.damping = 22 + index * 1.5;
  spring.v = Math.min(65, spring.v + 34 * (1 - index * .045));
}
function stepSpring(state, dt) {
  // Exact damped oscillator solution stays stable even when frames arrive late.
  const w = Math.sqrt(state.frequency ** 2 - state.damping ** 2);
  const a = state.x, b = (state.v + state.damping * a) / w;
  const decay = Math.exp(-state.damping * dt);
  const c = Math.cos(w * dt), s = Math.sin(w * dt);
  state.x = Math.max(-.9, Math.min(.9, decay * (a * c + b * s)));
  state.v = decay * ((b * w - state.damping * a) * c - (a * w + state.damping * b) * s);
}
function resetReaction() {
  spring.x = spring.v = 0;
  if (!detailView) return;
  detailView.reaction.position.set(0, 0, 0);
  detailView.reaction.rotation.set(0, 0, 0);
  detailView.reaction.scale.setScalar(1);
}
function animateReaction(dt) {
  if (reducedMotion.matches) { resetReaction(); return; }
  stepSpring(spring, dt);
  const x = spring.x, group = detailView.reaction;
  if (current?.id === 'sape') {
    group.position.x = x * .075;
    group.rotation.z = x * .025;
  } else if (current?.id === 'sompoton') {
    group.scale.setScalar(1 + x * .07);
  } else {
    group.position.y = -x * .1;
    group.scale.set(1 + x * .035, 1 - x * .09, 1 + x * .035);
  }
}

// Detail meshes own their GPU resources; cached gallery meshes remain shared.
function cloneDetailModel(model) {
  const clone = model.clone(true);
  clone.traverse(node => {
    if (!node.isMesh) return;
    node.geometry = node.geometry.clone();
    const copy = material => {
      const result = material.clone();
      for (const key of Object.keys(result)) {
        if (result[key]?.isTexture) {
          result[key] = result[key].clone();
          result[key].needsUpdate = true;
        }
      }
      return result;
    };
    node.material = Array.isArray(node.material) ? node.material.map(copy) : copy(node.material);
  });
  return clone;
}
function clearDetailModel() {
  if (!detailView) return;
  const disposed = new Set();
  const dispose = resource => {
    if (!resource || disposed.has(resource)) return;
    resource.dispose(); disposed.add(resource);
  };
  detailView.reaction.traverse(node => {
    if (!node.isMesh) return;
    dispose(node.geometry);
    for (const material of [].concat(node.material)) {
      for (const value of Object.values(material)) if (value?.isTexture) dispose(value);
      dispose(material);
    }
  });
  detailView.reaction.clear();
  detailView.renderer.renderLists.dispose();
  resetReaction();
}

// These are illustrative motifs, not reproductions of a community's sacred patterns.
function artwork(id) {
  const drawing = {
    sape: `<g transform="rotate(15 90 115)"><path d="M83 30q-8-15 5-18 16 0 9 17l-2 50q21 32 18 110-1 22-23 24-24-2-24-24-2-78 18-110z" fill="#a4513a" stroke="#58351e" stroke-width="2"/><path d="M85 44v151m5-151v151m5-151v151" stroke="#efcf8e"/><path d="m72 161 18-20 18 20-18 20zM75 185l15 15 15-15" fill="none" stroke="#e4ba6c" stroke-width="3"/><path d="M81 51h18m-20 12h20m-20 12h20" stroke="#402e22" stroke-width="3"/></g>`,
    sompoton: `<g stroke="#654625" stroke-width="2"><path d="M64 142V50h10v105m2-15V26h10v120m2-2V39h10v108m2-4V62h10v93m-46-11V76H54v74m58-7V85h9v78" fill="#bb9b53"/><path d="M65 131q-26 10-23 43 3 35 36 34 38 0 40-38 21-2 35-30l-10-8q-20 24-35 16-17-20-43-17" fill="#a4513a"/><path d="M55 122h64m-63 7h61" stroke="#694b2c" stroke-width="5"/><path d="M60 169q-9 23 14 29" fill="none" stroke="#dfb377" stroke-width="3"/></g>`,
    'rebana-ubi': `<g transform="translate(90 124)"><g stroke="#a4513a" stroke-width="12"><path d="M0-59v-24M29-51l12-20M51-29l20-12M59 0h24M51 29l20 12M29 51l12 20M0 59v24M-29 51l-12 20M-51 29l-20 12M-59 0h-24M-51-29l-20-12M-29-51l-12-20"/></g><circle r="62" fill="#59432a" stroke="#b28c47" stroke-width="4"/><circle r="50" fill="#ceb17a" stroke="#a4513a" stroke-width="6"/><circle r="42" fill="none" stroke="#82643a" stroke-dasharray="2 5"/><path d="M-26 8q26-20 52 0M-18 19q18-12 36 0" fill="none" stroke="#b3935e" stroke-width="2"/></g>`
  }[id];
  return `<div class="artwork"><svg viewBox="0 0 180 240" aria-hidden="true"><defs><pattern id="weave-${id}" width="18" height="18" patternUnits="userSpaceOnUse"><path d="m9 1 8 8-8 8-8-8z" fill="none" stroke="#9d6d39" stroke-width="1"/><circle cx="9" cy="9" r="1.5" fill="#a4513a"/></pattern></defs><path fill="#efe3c8" d="M0 0h180v240H0z"/><path fill="url(#weave-${id})" fill-rule="evenodd" d="M4 4h172v232H4zM20 20v200h140V20z"/><path d="M24 24h132v192H24z" fill="#e7d5b0" stroke="#b0935b"/><circle cx="93" cy="95" r="49" fill="#d0b574" opacity=".3"/>${drawing}<path d="M48 220h84" stroke="#a0793a"/></svg></div>`;
}

$('#gallery').innerHTML = INSTRUMENTS.map(inst => `
  <li class="exhibit">
    <div class="showcase">
      <button class="alcove" data-id="${inst.id}" aria-label="Explore ${inst.name} from ${inst.region}">
        <span class="spotlight" aria-hidden="true"></span>
        <span class="gallery-model" aria-hidden="true"></span>
        <span class="gallery-status" role="status">Loading the 3D model…</span>
        <span class="plinth" aria-hidden="true"></span>
        <span class="nameplate">${inst.name}</span>
      </button>
      <div class="gallery-art" aria-hidden="true">${artwork(inst.id)}<span class="art-caption">Form & craft</span></div>
    </div>
    <div class="exhibit-copy"><p class="eyebrow">${inst.region} · Malaysia</p><h3>${inst.name}</h3><p>${inst.short}</p></div>
  </li>`).join('');

function getLibraries() {
  if (!libraries) libraries = Promise.all([
    import('three'), import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
    import('three/addons/controls/OrbitControls.js'),
    import('three/addons/environments/RoomEnvironment.js')
  ]).catch(error => { libraries = null; throw error; });
  return libraries;
}

async function createView(container, status, interactive) {
  const [THREE, , , { OrbitControls }, { RoomEnvironment }] = await getLibraries();
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  container.append(renderer.domElement);
  const scene = new THREE.Scene();
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, .04);
  scene.environment = environment.texture;
  room.dispose(); pmrem.dispose();
  const key = new THREE.DirectionalLight(0xffecd2, 3);
  key.position.set(3, 5, 4);
  scene.add(key, new THREE.HemisphereLight(0xffefd3, 0x4b3020, 2));
  const camera = new THREE.PerspectiveCamera(34, 1, .1, 60);
  camera.position.set(0, .12, 5.8);
  const holder = new THREE.Group();
  scene.add(holder);
  const reaction = new THREE.Group();
  if (interactive) holder.add(reaction);
  const controls = interactive ? new OrbitControls(camera, renderer.domElement) : null;
  if (controls) {
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.autoRotateSpeed = .5;
    controls.minDistance = 2.5;
    controls.maxDistance = 10;
    controls.minPolarAngle = .2;
    controls.maxPolarAngle = Math.PI - .2;
  }
  const view = { renderer, scene, camera, holder, reaction, controls, container, status, visible: true, failed: false };
  const resize = () => {
    const { width, height } = container.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(container);
  resize();
  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault(); view.failed = true;
    status.textContent = 'The 3D view paused. Reload to try again; sound and stories are still available.';
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    view.failed = false; status.textContent = '';
  });
  views.push(view);
  return view;
}

async function loadModel(inst) {
  if (!models.has(inst.id)) {
    const promise = (async () => {
      const [THREE, { GLTFLoader }, { MeshoptDecoder }] = await getLibraries();
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync(inst.model);
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const size = box.getSize(new THREE.Vector3());
      const extent = Math.max(size.x, size.y, size.z);
      if (!Number.isFinite(extent) || extent <= 0) throw new Error('Empty model');
      gltf.scene.position.sub(box.getCenter(new THREE.Vector3()));
      const model = new THREE.Group();
      model.add(gltf.scene);
      model.scale.setScalar(2.5 / extent);
      model.rotation.y = inst.restY || 0;
      return model;
    })();
    models.set(inst.id, promise);
    promise.catch(() => models.delete(inst.id));
  }
  return models.get(inst.id);
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const button = entry.target;
    if (button.view) button.view.visible = entry.isIntersecting;
    if (!entry.isIntersecting || button.dataset.started) continue;
    button.dataset.started = 'true';
    const inst = INSTRUMENTS.find(item => item.id === button.dataset.id);
    const status = $('.gallery-status', button);
    (async () => {
      try {
        const view = await createView($('.gallery-model', button), status, false);
        button.view = view;
        const model = await loadModel(inst);
        view.holder.add(model.clone(true));
        status.textContent = '';
      } catch {
        status.textContent = '3D unavailable. Open to read and listen.';
      }
    })();
  }
}, { rootMargin: '80px' });
for (const button of document.querySelectorAll('.alcove')) {
  observer.observe(button);
  button.addEventListener('click', () => { location.hash = button.dataset.id; });
}
let previousFrame = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const delta = Math.min((now - previousFrame) / 1000, .05);
  previousFrame = now;
  if (document.hidden) return;
  for (const view of views) {
    if (view.failed || !view.visible || (view.controls ? !dialog.open : dialog.open)) continue;
    if (view.controls) {
      // Spin belongs to the model, so dragging and key reactions never interrupt it.
      view.holder.rotation.y += delta * .1;
      animateReaction(delta);
      view.controls.update(delta);
    }
    view.renderer.render(view.scene, view.camera);
  }
}
requestAnimationFrame(frame);

async function openDetail(inst) {
  if (dialog.open && current === inst && !closingTimer) return;
  clearTimeout(closingTimer); closingTimer = null;
  dialog.classList.remove('is-closing');
  const switching = dialog.open;
  const opening = ++session;
  stopAudio();
  clearDetailModel();
  current = inst;
  dialog.dataset.instrument = inst.id;
  $('#key-help').hidden = hasPlayedKey;
  if (!dialog.open) returnFocus = document.activeElement;
  $('#detail-name').textContent = inst.name;
  $('#detail-region').textContent = `${inst.region} · ${inst.people}`;
  $('#detail-body').textContent = inst.body;
  $('#detail-materials').textContent = inst.facts.find(([label]) => label === 'Made from')[1];
  $('#detail-credit').textContent = inst.credit;
  // Unique SVG pattern IDs avoid collisions with artwork in the gallery.
  $('#detail-art').innerHTML = artwork(inst.id).replaceAll(`weave-${inst.id}`, `detail-weave-${inst.id}`);
  $('#audio-status').textContent = '';
  $('#model-status').textContent = 'Loading the 3D model…';
  const labels = inst.id === 'rebana-ubi' ? ['Low', '2', '3', '4', '5', '6', '7', 'High'] : ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Ti', 'Do'];
  $('#keys').innerHTML = labels.map((label, index) => `<button class="key" type="button" data-note="${index}" aria-label="Key ${index + 1}, ${inst.id === 'rebana-ubi' ? 'drum hit ' + (index + 1) : label}">${index + 1}<small>${label}</small></button>`).join('');
  if (!dialog.open) dialog.showModal();
  document.body.style.overflow = 'hidden';
  if (!switching) $('#back').focus();
  try {
    detailViewPromise ||= createView($('#detail-model'), $('#model-status'), true).catch(error => { detailViewPromise = null; throw error; });
    detailView = await detailViewPromise;
    if (opening !== session) return;
    const model = await loadModel(inst);
    if (opening !== session || !dialog.open) return;
    detailView.reaction.add(cloneDetailModel(model));
    $('#model-status').textContent = detailView.failed ? '3D is unavailable. Reload to try again; you can still play the sounds.' : '';
  } catch {
    if (opening === session) $('#model-status').textContent = 'We couldn’t open this 3D model. You can still read its story and play its sounds. Try reloading.';
  }
}
function closeDetail() {
  if (!dialog.open || closingTimer) return;
  session++;
  stopAudio();
  dialog.classList.add('is-closing');
  const finish = () => {
    closingTimer = null;
    clearDetailModel();
    dialog.close();
    dialog.classList.remove('is-closing');
    current = null;
    document.body.style.overflow = '';
    returnFocus?.focus({ preventScroll: true });
  };
  if (reducedMotion.matches) finish();
  else closingTimer = setTimeout(finish, 200);
}
function switchInstrument(direction) {
  if (!current || closingTimer) return;
  const focusedNote = document.activeElement?.dataset.note;
  const index = INSTRUMENTS.indexOf(current);
  const inst = INSTRUMENTS[(index + direction + INSTRUMENTS.length) % INSTRUMENTS.length];
  history.replaceState(null, '', '#' + inst.id);
  openDetail(inst);
  if (focusedNote !== undefined) $(`[data-note="${focusedNote}"]`)?.focus({ preventScroll: true });
}
$('#previous').addEventListener('click', () => switchInstrument(-1));
$('#next').addEventListener('click', () => switchInstrument(1));
function goBack() {
  history.replaceState(null, '', '#alat');
  closeDetail();
}
$('#back').addEventListener('click', goBack);
$('.detail-top a').addEventListener('click', event => { event.preventDefault(); goBack(); });
dialog.addEventListener('cancel', event => { event.preventDefault(); goBack(); });
function route() {
  const inst = INSTRUMENTS.find(item => item.id === location.hash.slice(1));
  if (inst) openDetail(inst); else closeDetail();
}
addEventListener('hashchange', route);
route();

function rateFor(id, index) {
  const steps = id === 'rebana-ubi' ? [-12, -9, -6, -3, 0, 3, 6, 9] : [0, 2, 4, 5, 7, 9, 11, 12];
  return 2 ** (steps[index] / 12);
}
async function getBuffer(inst) {
  if (!buffers.has(inst.id)) {
    const promise = (async () => {
      const response = await fetch(inst.audio);
      if (!response.ok) throw new Error('Audio not found');
      const buffer = await audioContext.decodeAudioData(await response.arrayBuffer());
      // Skip leading silence so each short key press has an audible attack.
      const data = buffer.getChannelData(0);
      let start = 0;
      while (start < data.length && Math.abs(data[start]) < .025) start++;
      return { buffer, offset: Math.max(0, start / buffer.sampleRate - .005) };
    })();
    buffers.set(inst.id, promise);
    promise.catch(() => buffers.delete(inst.id));
  }
  return buffers.get(inst.id);
}
async function unlockAudio() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) throw new Error('Web Audio unavailable');
  audioContext ||= new AudioContext();
  if (audioContext.state !== 'running') {
    audioBlocked = true;
    $('#audio-status').textContent = 'Tap anywhere to enable sound';
    let timer;
    try {
      await Promise.race([
        audioContext.resume(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Audio blocked')), 1200); })
      ]);
    } finally { clearTimeout(timer); }
  }
  if (audioContext.state !== 'running') throw new Error('Audio blocked');
  audioBlocked = false;
}
function emitNote() {
  if (reducedMotion.matches || !dialog.open || closingTimer) return;
  if ($('#notes').children.length >= 12) $('#notes').firstElementChild.remove();
  const note = document.createElement('span');
  note.className = 'music-note';
  note.textContent = Math.random() > .5 ? '♪' : '♫';
  note.style.left = `${35 + Math.random() * 30}%`;
  note.style.setProperty('--drift', `${Math.random() * 100 - 50}px`);
  $('#notes').append(note);
  note.addEventListener('animationend', () => note.remove(), { once: true });
}
function syncNotes() {
  if (voices.size && !noteTimer) noteTimer = setInterval(() => {
    if (audioContext?.state === 'running' && !document.hidden && dialog.open) emitNote();
  }, 260);
  if (!voices.size) { clearInterval(noteTimer); noteTimer = null; }
}
function makeVoice(buffer, rate, offset, duration, volume) {
  const source = audioContext.createBufferSource();
  const gain = audioContext.createGain();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  source.connect(gain).connect(audioContext.destination);
  const now = audioContext.currentTime;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(volume, now + .008);
  gain.gain.setValueAtTime(volume, now + Math.max(.01, duration - .08));
  gain.gain.linearRampToValueAtTime(0, now + duration);
  const voice = { source, gain };
  voices.add(voice);
  source.onended = () => {
    source.disconnect(); gain.disconnect(); voices.delete(voice);
    if (originalVoice === voice) { originalVoice = null; sampleWanted = false; updatePlayButton(); }
    syncNotes();
  };
  source.start(now, offset);
  source.stop(now + duration);
  syncNotes();
  return voice;
}
function updatePlayButton() {
  $('#play').textContent = sampleWanted ? 'Stop the sound' : 'Listen to the original sample';
  $('#play').setAttribute('aria-pressed', String(sampleWanted));
}
function stopAudio() {
  audioEpoch++;
  sampleRequest++;
  sampleWanted = false;
  originalVoice = null;
  for (const voice of voices) { voice.source.stop(); voice.source.disconnect(); voice.gain.disconnect(); }
  voices.clear(); syncNotes(); updatePlayButton();
  $('#notes').replaceChildren();
  document.querySelectorAll('.key.is-active').forEach(key => key.classList.remove('is-active'));
}
function audioError() {
  $('#audio-status').textContent = audioBlocked
    ? 'Tap anywhere to enable sound'
    : 'Sound couldn’t start. Check your connection and sound settings, then tap a key or Listen to try again.';
}
document.addEventListener('click', () => {
  if (!audioBlocked || !dialog.open || closingTimer) return;
  unlockAudio().then(() => {
    if (dialog.open) $('#audio-status').textContent = 'Sound enabled. Tap a key to play.';
  }).catch(audioError);
}, true);
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) { resetReaction(); $('#notes').replaceChildren(); }
});
$('#play').addEventListener('click', async () => {
  if (sampleWanted) { stopAudio(); $('#audio-status').textContent = ''; return; }
  const inst = current, opening = session, request = ++sampleRequest;
  if (!inst) return;
  sampleWanted = true; updatePlayButton();
  $('#audio-status').textContent = 'Loading the sound…';
  try {
    await unlockAudio();
    const { buffer } = await getBuffer(inst);
    if (opening !== session || request !== sampleRequest || !sampleWanted) return;
    originalVoice = makeVoice(buffer, 1, 0, buffer.duration, .7);
    $('#audio-status').textContent = '';
    emitNote();
  } catch {
    if (opening === session && request === sampleRequest) {
      sampleWanted = false; updatePlayButton(); audioError();
    }
  }
});
async function playKey(index) {
  const inst = current, opening = session, epoch = audioEpoch;
  if (!inst || !dialog.open || closingTimer || index < 0 || index > 7) return;
  hasPlayedKey = true;
  $('#key-help').hidden = true;
  if (!reducedMotion.matches && detailView) kickSpring(inst.id, index);
  const key = $(`[data-note="${index}"]`);
  key.classList.add('is-active');
  clearTimeout(key.flash);
  key.flash = setTimeout(() => key.classList.remove('is-active'), 200);
  emitNote();
  $('#audio-status').textContent = 'Loading the sound…';
  try {
    await unlockAudio();
    const { buffer, offset } = await getBuffer(inst);
    if (opening !== session || epoch !== audioEpoch || !dialog.open) return;
    if (voices.size >= 8) {
      const oldest = voices.values().next().value;
      oldest.source.stop(); oldest.source.disconnect(); oldest.gain.disconnect();
      voices.delete(oldest);
    }
    const rate = rateFor(inst.id, index);
    const duration = Math.min(inst.id === 'rebana-ubi' ? .38 : .65, (buffer.duration - offset) / rate);
    if (duration < .02) throw new Error('Sample is silent');
    makeVoice(buffer, rate, offset, duration, .28);
    $('#audio-status').textContent = '';
  } catch { if (opening === session && epoch === audioEpoch) audioError(); }
}
$('#keys').addEventListener('click', event => {
  const key = event.target.closest('[data-note]');
  if (key) playKey(Number(key.dataset.note));
});
addEventListener('keydown', event => {
  if (!dialog.open || closingTimer || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    switchInstrument(event.key === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (/^[1-8]$/.test(event.key)) { event.preventDefault(); playKey(Number(event.key) - 1); }
  if (event.target !== $('#detail-model') || !detailView) return;
  const { camera, controls } = detailView;
  if (['+', '=', '-'].includes(event.key)) {
    event.preventDefault();
    camera.position.multiplyScalar(event.key === '-' ? 1.1 : .9);
    camera.position.clampLength(controls.minDistance, controls.maxDistance);
    controls.update();
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stopAudio(); });

