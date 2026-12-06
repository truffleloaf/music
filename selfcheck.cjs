const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const data = source.slice(0, source.indexOf('const $ ='));
const instruments = JSON.parse(vm.runInNewContext(data + '; JSON.stringify(INSTRUMENTS)'));
const hashes = {
  "models/sompoton.glb": "91d15aa20243b825766381197bc7cf2e9cf4b12a5c072847ead1e7edbe3140f4",
  "models/sape.glb": "b83efe8558c0395ea834a6db386c068ea542df93b402d929b879e965553e17c9",
  "models/rebana-ubi.glb": "2b1cc92893b947d10c3d1ef455cfd8b45fa024a62f40ac1eabd0178b82ce5ecb",
  "audio/sompoton.mp3": "08a963be04ad7a9073672910315e8250e1c707af2d32daa8e488ce28c2477b6e",
  "audio/sape.mp3": "29437b01f53bab5263e9182487cc9ac654fb4d4ff240813d2937b0674f259d31",
  "audio/rebana-ubi.mp3": "2158662f524e6a536d9193f2490dcb738c52ee0929479f24f6a8c23bc476c6a8"
};
for (const [file, expected] of Object.entries(hashes)) assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'), expected, file + ' must stay unchanged');
for (const inst of instruments) assert.ok(inst.credit.includes(inst.id === 'sape' ? 'CC BY-SA 4.0' : inst.id === 'sompoton' ? 'not a field recording' : 'CC0'));
for (const inst of instruments) {
  for (const asset of [inst.model, inst.audio]) assert.ok(fs.statSync(path.join(root, asset)).size > 1000);
  const glb = fs.readFileSync(path.join(root, inst.model));
  assert.equal(glb.toString('utf8', 0, 4), 'glTF');
  assert.equal(glb.readUInt32LE(4), 2);
}
const rates = source.slice(source.indexOf('function rateFor'), source.indexOf('async function getBuffer'));
const rateFor = vm.runInNewContext(rates + '; rateFor');
for (const id of ['sape','sompoton','rebana-ubi']) {
  const values = Array.from({length:8}, (_, i) => rateFor(id, i));
  assert.equal(new Set(values).size, 8);
  assert.ok(values.every((v, i) => v > 0 && (i === 0 || v > values[i-1])));
}
assert.equal(rateFor('sape', 0), 1);
assert.equal(rateFor('sape', 7), 2);
assert.equal(rateFor('rebana-ubi', 0), .5);
const events = [];
const makeNode = type => ({
  playbackRate: {value: 1},
  gain: {setValueAtTime: (...args) => events.push(['gain', ...args]),linearRampToValueAtTime: (...args) => events.push(['ramp', ...args])},
  connect(other) { return other; }, disconnect() { events.push([type, 'disconnect']); },
  start(...args) { events.push(['start', ...args]); }, stop(...args) { events.push(['stop', ...args]); }
});
const context = vm.createContext({
  audioContext: {currentTime: 12, createBufferSource: () => makeNode('source'), createGain: () => makeNode('gain'), destination: {}},
  voices: new Set(), syncNotes: () => events.push(['sync']), updatePlayButton: () => events.push(['button']),
  originalVoice: null, sampleWanted: false, Math
});
vm.runInContext(source.slice(source.indexOf('function makeVoice'), source.indexOf('function updatePlayButton')), context);
const voice = context.makeVoice({duration: 3}, 2, .12, .65, .28);
assert.equal(voice.source.playbackRate.value, 2);
assert.deepEqual(events.find(e=>e[0]==='start'), ['start',12,.12]);
assert.deepEqual(events.find(e=>e[0]==='stop'), ['stop',12.65]);
assert.equal(context.voices.size, 1);
context.originalVoice = voice;
context.sampleWanted = true;
voice.source.onended();
assert.equal(context.voices.size, 0);
assert.equal(context.originalVoice, null);
assert.equal(context.sampleWanted, false);
assert.ok(events.some(e=>e[0]==='source' && e[1]==='disconnect'));
assert.ok(events.some(e=>e[0]==='gain' && e[1]==='disconnect'));
console.log('PASS: unchanged credits/assets, valid GLBs, 8 distinct pitch rates, octave endpoints, timed audio envelope and end-of-playback cleanup.');
