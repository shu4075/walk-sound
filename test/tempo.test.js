// node test/tempo.test.js
'use strict';
const assert = require('assert');
const T = require('../src/tempo.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }
const near = (a, b, eps) => Math.abs(a - b) <= eps;

test('同期：ビートが着地に寄っていき、30ms 以内に揃う', () => {
  const sp = 60000 / 110;
  const stepT0 = 213; // 着地は 213 + k*sp
  let beat = 0;
  for (let i = 0; i < 40; i++) {
    const lastStep = stepT0 + Math.floor((beat - stepT0) / sp) * sp;
    beat = T.nextBeat(beat, 110, { stepPhase: { t0: lastStep, period: sp }, maxCorr: 20 });
  }
  const k = Math.round((beat - stepT0) / sp);
  assert.ok(Math.abs(beat - (stepT0 + k * sp)) <= 30, 'diff ' + (beat - (stepT0 + k * sp)));
});

test('同期：1拍の補正は最大 20ms', () => {
  const b = T.nextBeat(0, 120, { stepPhase: { t0: 250, period: 500 }, maxCorr: 20 });
  assert.ok(near(b, 520, 1e-9) || near(b, 480, 1e-9), 'b=' + b);
});

test('同期：検出の遅れ lag の分だけ早めに揃える', () => {
  const b = T.nextBeat(0, 120, { stepPhase: { t0: 510, period: 500, lag: 10 }, maxCorr: 20 });
  assert.ok(near(b, 500, 1e-9), 'b=' + b);
});

test('補正なしなら周期どおり', () => {
  assert.strictEqual(T.nextBeat(1000, 120), 1500);
});

test('ランプ：2%/分で3分後に +6%、上限 10% で止まる', () => {
  const c = { kind: 'ramp', dir: 1, rate: 2, max: 10 };
  assert.ok(near(T.rampTempo(100, c, 180000), 106, 1e-9));
  const c4 = { kind: 'ramp', dir: -1, rate: 4, max: 10 };
  assert.ok(near(T.rampTempo(100, c4, 180000), 90, 1e-9));
  assert.strictEqual(T.rampDone(c4, 150000, 180000), true);  // 4%/分なら 2.5分で上限
  assert.strictEqual(T.rampDone(c4, 149000, 180000), false);
  assert.strictEqual(T.rampDone(c, 179999, 180000), false);
  assert.strictEqual(T.rampDone(c, 180000, 180000), true);
});

test('段差とダミー', () => {
  assert.ok(near(T.rampTempo(100, { kind: 'step', dir: 1, stepSize: 5 }, 1), 105, 1e-9));
  assert.strictEqual(T.rampTempo(100, { kind: 'none', dir: 1 }, 99999), 100);
});

test('揃い具合：いつも同じタイミングなら R≈1、ずれも出る', () => {
  const beats = [], steps = [];
  for (let i = 0; i < 50; i++) { beats.push(i * 500); steps.push(i * 500 + 40); }
  const s = T.phaseStats(steps, beats);
  assert.ok(s.R > 0.99, 'R=' + s.R);
  assert.ok(near(s.offsetMs, 40, 1), 'offset=' + s.offsetMs);
});

test('揃い具合：ばらばらなら R は小さい', () => {
  const beats = [], steps = [];
  for (let i = 0; i < 200; i++) beats.push(i * 500);
  for (let i = 0; i < 199; i++) steps.push(i * 500 + ((i * 137) % 500));
  assert.ok(T.phaseStats(steps, beats).R < 0.3);
});

test('一番近いビートとの差', () => {
  assert.strictEqual(T.nearestOffset(520, [0, 500, 1000]), 20);
  assert.strictEqual(T.nearestOffset(980, [0, 500, 1000]), -20);
});

test('ついてきた割合', () => {
  assert.ok(near(T.followRatio(100, 103, 106), 0.5, 1e-9));
  assert.ok(isNaN(T.followRatio(100, 101, 100)));
});

console.log(`\n${passed} tests passed`);
