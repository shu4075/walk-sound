// node test/gait.test.js
'use strict';
const assert = require('assert');
const { GaitDetector } = require('../src/gait.js');

// 再現できる乱数
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

// 歩いているときの加速度を作る。stepTimes の時刻に着地の衝撃を入れる
function synth(stepTimes, durMs, seed, noise) {
  const r = rng(seed);
  const out = [];
  let t = 0;
  while (t < durMs) {
    let az = 9.8 + noise * gauss(r);
    let ax = 0.3 * gauss(r);
    for (const s of stepTimes) {
      const d = (t - s) / 1000;
      if (d > -0.2 && d < 0.3) {
        az += 3.0 * Math.exp(-0.5 * (d / 0.035) ** 2);          // 着地の衝撃
        az += 1.0 * Math.exp(-0.5 * ((d - 0.15) / 0.08) ** 2);  // 押し出し（ゆるい山）
      }
    }
    out.push([t, ax, 0.2 * gauss(r), az]);
    t += 1000 / 60 + (r() - 0.5) * 6; // 約60Hz、ゆらぎあり
  }
  return out;
}

function stepsAt(cadence, startMs, durMs, jitter, seed) {
  const r = rng(seed);
  const p = 60000 / cadence;
  const arr = [];
  for (let t = startMs; t < durMs; t += p) arr.push(t + (r() - 0.5) * 2 * jitter);
  return arr;
}

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('110歩/分で歩調の誤差が ±2歩/分以内', () => {
  const truth = stepsAt(110, 500, 30000, 10, 1);
  const g = new GaitDetector();
  const found = [];
  for (const [t, ax, ay, az] of synth(truth, 30000, 2, 0.4)) {
    const e = g.push(t, ax, ay, az);
    if (e) found.push(e);
  }
  const cad = g.cadence();
  assert.ok(Math.abs(cad - 110) <= 2, 'cadence=' + cad);
  assert.ok(Math.abs(found.length - truth.length) <= 2, `found ${found.length} vs ${truth.length}`);
});

test('検出の遅れは 0〜120ms', () => {
  const truth = stepsAt(110, 500, 20000, 0, 3);
  const g = new GaitDetector();
  const lags = [];
  for (const [t, ax, ay, az] of synth(truth, 20000, 4, 0.4)) {
    const e = g.push(t, ax, ay, az);
    if (e) {
      let best = Infinity;
      for (const s of truth) if (Math.abs(e.t - s) < Math.abs(best)) best = e.t - s;
      lags.push(best);
    }
  }
  const mean = lags.reduce((a, b) => a + b, 0) / lags.length;
  assert.ok(mean >= 0 && mean <= 120, 'mean lag=' + mean);
});

test('歩調が 100 → 120 に変わると追いつく', () => {
  const a = stepsAt(100, 500, 15000, 5, 5);
  const last = a[a.length - 1];
  const b = stepsAt(120, last + 500, 30000, 5, 6);
  const g = new GaitDetector();
  let cadAt14 = 0;
  for (const [t, ax, ay, az] of synth(a.concat(b), 30000, 7, 0.4)) {
    g.push(t, ax, ay, az);
    if (!cadAt14 && t > 14000) cadAt14 = g.cadence();
  }
  assert.ok(Math.abs(cadAt14 - 100) <= 2, 'at 14s ' + cadAt14);
  assert.ok(Math.abs(g.cadence() - 120) <= 2, 'end ' + g.cadence());
});

test('止まると歩調は 0、次の着地の予測は周期どおり', () => {
  const g = new GaitDetector();
  for (let i = 0; i < 10; i++) g.addStep(1000 + i * 500);
  assert.strictEqual(Math.round(g.cadence(5600)), 120);
  assert.strictEqual(g.predictNext(5600), 6000);
  assert.strictEqual(g.predictNext(7000), 7000); // 過去すぎる予測は周期を足して進める
  assert.strictEqual(g.cadence(10000), 0);       // 4.5秒着地なし → 止まっている
});

test('間隔 1.5秒以上あくと履歴を捨てる', () => {
  const g = new GaitDetector();
  for (let i = 0; i < 6; i++) g.addStep(i * 500);
  g.addStep(2500 + 3000);
  assert.strictEqual(g.cadence(), 0);
});

console.log(`\n${passed} tests passed`);
