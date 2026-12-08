// node test/modeA.test.js — 研究案Aの進行を、にせの時計・にせの音で最後まで通す
'use strict';
const assert = require('assert');
const { GaitDetector } = require('../src/gait.js');
const { ModeA } = require('../src/modeA.js');

// にせの音：予約したビートを時刻順に出すだけ
class FakeEngine {
  constructor() { this.running = false; this.next = null; }
  start(t) { this.running = true; this.next = t; this.startT = t; }
  stop() { this.running = false; }
  advance(now) {
    while (this.running && this.next <= now) {
      const t = this.next;
      this.onBeat && this.onBeat(t);
      this.next = this.getNextBeat(t);
    }
  }
}

// にせの歩行者：自然な歩調から始め、音楽のテンポに follow の割合でついていく
function run(cond, follow) {
  const gait = new GaitDetector();
  const eng = new FakeEngine();
  const phases = [];
  const m = new ModeA({ calibMs: 10000, syncMs: 20000, rampMaxMs: 180000, holdMs: 30000, cond },
    { gait, engine: eng, onPhase: (p) => phases.push(p) });
  let now = 0;
  m.start(now);
  let cad = 108;
  let nextStep = 300;
  while (m.phase !== 'survey' && now < 600000) {
    now += 10;
    if (now >= nextStep) {
      gait.addStep(nextStep);
      m.onStep(nextStep);
      if (m.phase !== 'calib' && m.bpm > 0) cad += follow * 0.1 * (m.bpm - cad);
      nextStep += 60000 / cad;
    }
    eng.advance(now);
    if (now % 100 === 0) m.update(now);
  }
  return { m, phases, s: m.summary() };
}

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('フェーズが calib → sync → ramp → hold → survey と進む', () => {
  const { phases } = run({ kind: 'ramp', dir: 1, rate: 2, max: 10 }, 1);
  assert.deepStrictEqual(phases, ['calib', 'sync', 'ramp', 'hold', 'survey']);
});

test('上げる・2%/分：テンポ +6%、よくついてくる歩行者なら followRatio ≈ 1', () => {
  const { s } = run({ kind: 'ramp', dir: 1, rate: 2, max: 10 }, 1);
  assert.ok(Math.abs(s.baseBpm - 108) < 1.5, 'base ' + s.baseBpm);
  assert.ok(Math.abs(s.tempoChangePct - 6) < 0.3, 'tempo change ' + s.tempoChangePct);
  assert.ok(s.followRatio > 0.8 && s.followRatio < 1.1, 'follow ' + s.followRatio);
});

test('ついてこない歩行者なら followRatio ≈ 0', () => {
  const { s } = run({ kind: 'ramp', dir: -1, rate: 4, max: 10 }, 0);
  assert.ok(Math.abs(s.tempoChangePct + 10) < 0.3, 'tempo change ' + s.tempoChangePct);
  assert.ok(Math.abs(s.followRatio) < 0.1, 'follow ' + s.followRatio);
});

test('同期中、ビートは着地に揃う（R が高い）', () => {
  const { s } = run({ kind: 'none', dir: 1 }, 1);
  assert.ok(s.syncR > 0.9, 'syncR ' + s.syncR);
  assert.ok(Math.abs(s.syncOffsetMs) < 30, 'offset ' + s.syncOffsetMs);
  assert.ok(isNaN(s.followRatio)); // ダミー試行では出さない
});

test('「気づいた」はそのときの変化量と一緒に記録される', () => {
  const gait = new GaitDetector();
  const eng = new FakeEngine();
  const m = new ModeA({ calibMs: 0, syncMs: 0, cond: { kind: 'step', dir: 1, stepSize: 5 } }, { gait, engine: eng });
  m.start(0);
  for (let i = 0; i < 8; i++) { gait.addStep(i * 500); m.onStep(i * 500); }
  m.update(3600); // → sync
  m.update(3700); // → ramp（段差 +5%）
  m.update(3800);
  assert.strictEqual(m.phase, 'ramp');
  assert.ok(m.notice(3900, 'test'));
  assert.ok(Math.abs(m.notices[0].changePct - 5) < 1e-9);
  assert.ok(m.logRows().some((r) => r.type === 'notice'));
});

console.log(`\n${passed} tests passed`);
