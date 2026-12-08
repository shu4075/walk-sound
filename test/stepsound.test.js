// node test/stepsound.test.js — 研究案D：足音を予約する時刻の計算
'use strict';
const assert = require('assert');
const { GaitDetector } = require('../src/gait.js');
const { StepScheduler, toneGains } = require('../src/stepsound.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} と ${b} の差が ${tol} より大きい`);

// 本当の着地の時刻の並び realSteps を、検出の遅れ lag をつけて入れていく。10ms ごとに tick
function run(realSteps, opt, lag, untilMs) {
  const gait = new GaitDetector();
  const sch = new StepScheduler(opt);
  const scheduled = [], fallbacks = [];
  const detect = realSteps.map((t) => t + (lag || 0));
  let k = 0;
  const end = untilMs || detect[detect.length - 1] + 3000;
  for (let now = 0; now <= end; now += 10) {
    while (k < detect.length && detect[k] <= now) {
      gait.addStep(detect[k]);
      const r = sch.onStep(detect[k], now, gait);
      if (r.fallback) fallbacks.push(r.fallback);
      k++;
    }
    for (const s of sch.tick(now, gait)) { scheduled.push(s); assert.ok(s.start >= now - 5 && s.start - now <= sch.cfg.leadMs + 10, '予約は鳴らす少し前'); }
  }
  return { sch, scheduled, fallbacks, gait };
}
const regular = (n, period, t0) => Array.from({ length: n }, (_, i) => (t0 || 300) + i * period);

test('ずらし量 0：予約した音は次の着地ぴったり', () => {
  const steps = regular(20, 600);
  const { sch, scheduled } = run(steps, { offsetMs: 0 });
  assert.ok(scheduled.length >= 14, '予約の数 ' + scheduled.length);
  for (const s of scheduled) {
    if (s.pred > steps[steps.length - 1] + 300) continue; // 最後の着地のあと（もう来ない歩）
    const real = steps.reduce((b, t) => (Math.abs(t - s.pred) < Math.abs(b - s.pred) ? t : b));
    near(s.target, real, 1, 'target');
  }
  const matched = sch.steps.filter((x) => x.sound && !x.fallback);
  assert.ok(matched.length >= 14);
  for (const m of matched) near(m.predErr, 0, 1);
});

test('ずらし量 −60ms・＋100ms：そのぶん早く／遅く予約される', () => {
  const steps = regular(20, 600);
  for (const off of [-60, 100]) {
    const { sch } = run(steps, { offsetMs: off });
    const m = sch.steps.filter((x) => x.sound && !x.fallback);
    assert.ok(m.length >= 14, String(off));
    for (const x of m) near(x.sound.target - x.real, off, 1, 'off ' + off);
  }
});

test('出力の遅れを差し引く：鳴らし始めは target より遅れの分だけ前', () => {
  const { scheduled } = run(regular(20, 600), { offsetMs: -60, latencyMs: 35 });
  for (const s of scheduled) near(s.target - s.start, 35, 1e-9);
  for (const s of scheduled) near(s.target - s.pred, -60, 1e-9);
});

test('着地検出の遅れを補正：検出が 40ms 遅れても、本当の着地に合わせる', () => {
  const steps = regular(20, 600);
  const { sch } = run(steps, { stepLagMs: 40 }, 40);
  const m = sch.steps.filter((x) => x.sound && !x.fallback);
  assert.ok(m.length >= 14);
  for (const x of m) near(x.sound.target, x.real, 1);
});

test('歩調が急に変わった：予測の外れが記録され、外れすぎたらその場ですぐ鳴らす', () => {
  // 600ms 間隔で 12歩 → 急に 400ms 間隔
  const a = regular(12, 600);
  const b = Array.from({ length: 10 }, (_, i) => a[a.length - 1] + (i + 1) * 400);
  const { sch } = run(a.concat(b), {});
  const first = sch.steps[12]; // 変わった最初の歩（予測より 200ms 早い）
  assert.ok(first.fallback, '予約した音と離れすぎているので、すぐ鳴らす');
  const err = sch.steps.filter((x) => isFinite(x.predErr) && !x.fallback).map((x) => x.predErr);
  assert.ok(err.some((e) => e < -50), '早く着地した外れが記録される');
});

test('止まった：2歩続けて着地がなければ鳴らすのをやめ、歩き出したらまた鳴らす', () => {
  const a = regular(12, 600);
  const b = regular(10, 600, a[a.length - 1] + 5000); // 5秒止まってから歩き出す
  const { sch } = run(a.concat(b), {});
  const lastA = a[a.length - 1];
  const during = sch.sounds.filter((s) => !s.fallback && s.pred > lastA + 100 && s.pred < b[0] - 100);
  assert.ok(during.length <= 2, '止まっている間の予約は2つまで ' + during.length);
  assert.ok(during.every((s) => s.missed));
  // 歩き出した最初の歩は予約がないので、すぐ鳴らす
  const resume = sch.steps.find((x) => x.t === b[0]);
  assert.ok(resume.fallback);
  // 歩調が分かり直したら、また予約で鳴らす
  const later = sch.steps.filter((x) => x.t > b[5] && !x.fallback);
  assert.ok(later.length >= 3, '再開後の予約 ' + later.length);
});

test('足音の加工：軽い＝高い音を＋・低い音を−、重いはその逆', () => {
  assert.deepStrictEqual(toneGains('light', 12), { low: -12, high: 12 });
  assert.deepStrictEqual(toneGains('heavy', 12), { low: 12, high: -12 });
  assert.deepStrictEqual(toneGains('normal', 12), { low: 0, high: 0 });
});

console.log(`\n${passed} tests passed`);
