// node test/modeD.test.js — 研究案D の進行を、にせの時計・にせの歩行者で最後まで通す
'use strict';
const assert = require('assert');
const { GaitDetector } = require('../src/gait.js');
const { ModeD } = require('../src/modeD.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} と ${b} の差が ${tol} より大きい`);

// 足踏み → 上る（climbSteps 歩）→ 止まる。period（ms）・ゆらぎ jitter（ms）
function run(cfg, opt) {
  opt = opt || {};
  const gait = new GaitDetector();
  const played = [];
  let cues = 0;
  const phases = [];
  const m = new ModeD(Object.assign({ calibMs: 5000 }, cfg), {
    gait, play: (s) => played.push(s), cue: () => cues++, onPhase: (p) => phases.push(p),
  });
  m.start(0);
  const period = opt.period || 560;
  let next = 300, n = 0, climb = 0;
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let now = 0; now < 120000 && m.phase !== 'survey'; now += 10) {
    if (now >= next && climb < (opt.climbSteps || 40)) {
      gait.addStep(next);
      m.onStep(next, now);
      if (m.phase === 'climb') climb++;
      n++;
      next += period + (rnd() - 0.5) * 2 * (opt.jitter || 0);
    }
    if (now % 20 === 0) m.update(now);
  }
  return { m, s: m.summary(), played, cues, phases };
}

test('フェーズが calib → climb → survey と進み、合図が1回鳴る。止まると自動で終わる', () => {
  const { phases, cues, s } = run({});
  assert.deepStrictEqual(phases, ['calib', 'climb', 'survey']);
  assert.strictEqual(cues, 1);
  assert.strictEqual(s.endBy, 'auto');
  near(s.calibCadence, 60000 / 560, 0.5);
  assert.strictEqual(s.stepCount, 40);
  near(s.climbSec, 39 * 0.56, 0.05);
});

test('ふつう（0ms）：足音は着地ぴったり、予測の外れは小さい', () => {
  const { s, played } = run({}, { jitter: 10 });
  near(s.soundOffsetMean, 0, 5);
  assert.ok(s.predErrAbsMean < 15, 'predErrAbsMean ' + s.predErrAbsMean);
  assert.ok(s.fallbackCount <= 1, 'fallback ' + s.fallbackCount);
  assert.ok(played.length >= 39);
});

test('軽い＋早い（−60ms）：足音は着地より約60ms前', () => {
  const { s } = run({ tone: 'light', offsetMs: -60, latencyMs: 30 }, { jitter: 10 });
  near(s.soundOffsetMean, -60, 8);
});

test('① 音なし：鳴らさないが、予測の外れは記録する', () => {
  const { s, played } = run({ silent: true });
  assert.strictEqual(played.length, 0);
  assert.ok(isFinite(s.predErrMean));
});

test('記録：1歩ごとの行に、着地・鳴らした時刻・予測の外れがある', () => {
  const { m } = run({});
  const rows = m.logRows().filter((r) => r.type === 'step' && r.phase === 'climb');
  assert.strictEqual(rows.length, 40);
  assert.ok(rows.every((r) => r.soundT !== '' && 'predErrMs' in r));
  assert.ok(m.logRows().some((r) => r.type === 'cue'));
});

test('ボタンで終わる', () => {
  const gait = new GaitDetector();
  const m = new ModeD({ calibMs: 0 }, { gait });
  m.start(0);
  m.update(10);
  assert.strictEqual(m.phase, 'climb');
  m.finish(500, 'button');
  assert.strictEqual(m.phase, 'survey');
  assert.strictEqual(m.summary().endBy, 'button');
});

console.log(`\n${passed} tests passed`);
