// node test/pace.test.js — 研究案C のテンポの決め方
'use strict';
const assert = require('assert');
const P = require('../src/pace.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} と ${b} の差が ${tol} より大きい`);

test('必要な速さ = 残りの距離 ÷ (残り時間 − 余裕)', () => {
  near(P.requiredSpeed(300, 270, 30), 1.25, 1e-9);
  assert.strictEqual(P.requiredSpeed(300, 20, 30), Infinity);
  assert.strictEqual(P.requiredSpeed(0, 100, 30), 0);
});

test('歩幅の推定：最初は平均、lock のあとは少しずつ', () => {
  const s = new P.StrideEstimator();
  s.add(1.4, 120); s.add(1.2, 100); // (1.4+1.2)/((120+100)/60) = 0.709
  near(s.value, 2.6 / (220 / 60), 1e-9);
  s.add(0, 100); // 止まっているときは入れない
  near(s.value, 2.6 / (220 / 60), 1e-9);
  s.lock();
  const before = s.value;
  s.add(1.8, 120); // 歩幅 0.9 の組
  near(s.value, before + 0.1 * (0.9 - before), 1e-9);
});

// 自然な歩調 110、歩幅 0.7m（自然な速さ 1.283m/秒）
const NAT = 110, STRIDE = 0.7;

test('遅れている → テンポが上がる（10秒ごとに最大2%）', () => {
  const pc = new P.PaceController({}, NAT);
  // 残り 400m・残り 300秒 → 必要 400/270 = 1.48m/秒 → 歩調 127
  const r1 = pc.update(0, { remainM: 400, timeLeftSec: 300, stride: STRIDE });
  near(r1.bpm, 110 * 1.02, 1e-9, '1回目は +2% まで');
  const r2 = pc.update(10000, { remainM: 390, timeLeftSec: 290, stride: STRIDE });
  near(r2.bpm, 110 * 1.02 * 1.02, 1e-9, '2回目もさらに +2%');
  assert.ok(r2.target > 125);
});

test('早すぎる → テンポが下がる（自然な歩調の 0.9 倍まで）', () => {
  const pc = new P.PaceController({}, NAT);
  let r;
  for (let i = 0; i < 20; i++) r = pc.update(i * 10000, { remainM: 200, timeLeftSec: 600, stride: STRIDE });
  near(r.bpm, NAT * 0.9, 1e-9);
  assert.ok(!r.capped);
});

test('ちょうどよい → 必要な歩調にぴったり合わせる', () => {
  const pc = new P.PaceController({}, NAT);
  let r;
  // 必要 1.30m/秒 → 歩調 111.4（2% 以内なので1回で届く）
  for (let i = 0; i < 3; i++) r = pc.update(i * 10000, { remainM: 390, timeLeftSec: 330, stride: STRIDE });
  near(r.bpm, 1.3 / 0.7 * 60, 1e-9);
});

test('上限（1.15倍）で止まり、張りついて30秒たったら1回だけ知らせる', () => {
  const pc = new P.PaceController({}, NAT);
  const warns = [];
  let r, t = 0;
  for (let i = 0; i < 20; i++, t += 10000) {
    r = pc.update(t, { remainM: 500, timeLeftSec: 200, stride: STRIDE });
    if (r.warn) warns.push({ t, ...r.warn });
  }
  near(r.bpm, NAT * 1.15, 1e-9, '上限');
  assert.ok(r.capped);
  assert.strictEqual(warns.length, 1, '知らせるのは1回だけ');
  // 上限に着いた時刻から 30秒後に知らせる
  const reach = Math.ceil(Math.log(1.15) / Math.log(1.02)) - 1; // 上限に着いた回（0 始まり）
  assert.strictEqual(warns[0].t, (reach + 3) * 10000);
  // 遅れの予測：上限の速さ 110*1.15*0.7/60 = 1.476m/秒 で 500m → 338.8秒、残り 200秒 → 約139秒遅れ
  near(warns[0].delaySec, 500 / (NAT * 1.15 * STRIDE / 60) - 200, 1e-6);
});

test('時間がもうない（必要な速さが無限）でも上限で止まる', () => {
  const pc = new P.PaceController({}, NAT, NAT * 1.15);
  const r = pc.update(0, { remainM: 100, timeLeftSec: 10, stride: STRIDE });
  near(r.bpm, NAT * 1.15, 1e-9);
  assert.ok(r.capped);
});

test('止まっている間はテンポが変わらず、上限の時間も数えない', () => {
  const pc = new P.PaceController({}, NAT, NAT * 1.15);
  const go = (t, stopped) => pc.update(t, { remainM: 500, timeLeftSec: 200, stride: STRIDE, stopped });
  go(0, false);                 // 上限に張りつき始め
  go(10000, false);
  let r = go(20000, true);      // 信号待ち
  assert.strictEqual(r.bpm, NAT * 1.15);
  assert.ok(r.stopped && !r.warn);
  r = go(40000, true);
  assert.ok(!r.warn);
  r = go(50000, false);         // 歩き出した：止まっていた時間は数えないので、まだ知らせない
  assert.ok(!r.warn);
  r = go(70000, false);
  assert.ok(r.warn);
  // 下げる方向でも、止まっている間は変わらない
  const pc2 = new P.PaceController({}, NAT);
  const r2 = pc2.update(0, { remainM: 10, timeLeftSec: 600, stride: STRIDE, stopped: true });
  assert.strictEqual(r2.bpm, NAT);
});

test('このまま歩くと何秒早いか', () => {
  near(P.slackSec(100, 120, 1), 20, 1e-9);
  near(P.slackSec(100, 80, 1), -20, 1e-9);
});

console.log(`\n${passed} tests passed`);
