// node test/modeC.test.js — 研究案C の進行を、にせの時計・にせの歩行者・にせ GPS で到着まで通す
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { GaitDetector } = require('../src/gait.js');
const { Route, RouteTracker } = require('../src/route.js');
const { ModeC, PeekDetector } = require('../src/modeC.js');

const ROUTE = new Route(fs.readFileSync(path.join(__dirname, '..', 'routes', 'sample.geojson'), 'utf8'));

class FakeEngine {
  constructor() { this.running = false; this.starts = 0; }
  start(t) { this.running = true; this.next = t; this.starts++; }
  stop() { this.running = false; }
  advance(now) { while (this.running && this.next <= now) this.next = this.getNextBeat(this.next); }
}

// にせの歩行者：歩調 cad・歩幅 stride。音楽のテンポに follow の割合でついていく。stopAt（m）で stopSec 秒止まる
function run(opt) {
  const gait = new GaitDetector();
  const eng = new FakeEngine();
  const tracker = new RouteTracker(ROUTE);
  const spoken = [];
  const phases = [];
  let chimes = 0;
  const m = new ModeC(Object.assign({ cond: 'music' }, opt.cfg), {
    gait, engine: eng, tracker, speak: (t) => spoken.push(t), chime: () => chimes++, onPhase: (p) => phases.push(p),
  });
  const stride = opt.stride || 0.7;
  let cad = opt.cad || 110;
  let now = 0, nextStep = 300, nextFix = 0, s = 0, stopUntil = null, stopped = false;
  const bpmDuringStop = [];
  m.start(0);
  while (m.phase !== 'survey' && now < 1200000) {
    now += 10;
    const walking = stopUntil === null || now >= stopUntil;
    if (!stopped && opt.stopAt != null && s >= opt.stopAt) { stopped = true; stopUntil = now + opt.stopSec * 1000; }
    if (walking) {
      s += (cad * stride / 60) * 0.01;
      if (now >= nextStep) {
        gait.addStep(nextStep);
        m.onStep(nextStep);
        if (eng.running && m.bpm > 0) cad += (opt.follow || 0) * 0.1 * (m.bpm - cad);
        nextStep += 60000 / cad;
      }
    } else {
      nextStep = now + 60000 / cad;
      if (now > stopUntil - 8000 && now < stopUntil - 1000) bpmDuringStop.push(m.bpm);
    }
    if (now >= nextFix) {
      nextFix += 1000;
      const q = ROUTE.pointAt(s);
      m.onFix({ t: now, lat: q.lat + (Math.random() - 0.5) * 2e-5, lon: q.lon + (Math.random() - 0.5) * 2e-5, accuracy: 5 });
    }
    eng.advance(now);
    if (now % 100 === 0) m.update(now);
  }
  return { m, s: m.summary(), spoken, chimes, phases, eng, bpmDuringStop };
}

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

// ふつうの速さ 110歩/分 × 0.7m = 1.283m/秒 → 500m を約 390秒
const NAT_T = ROUTE.length / (110 * 0.7 / 60);

test('フェーズが calib → guide → survey と進み、到着音が鳴る', () => {
  const { phases, chimes, s } = run({ cfg: { arriveInSec: NAT_T }, follow: 1 });
  assert.deepStrictEqual(phases, ['calib', 'guide', 'survey']);
  assert.strictEqual(chimes, 1);
  assert.strictEqual(s.arrivedBy, 'gps');
  assert.ok(s.arriveRemainM <= 10 && s.arrivalErrAdjSec > s.arrivalErrSec, '残りの分を足した誤差');
  assert.ok(Math.abs(s.strideCalibM - 0.7) < 0.05, '歩幅の推定 ' + s.strideCalibM);
  assert.ok(Math.abs(s.naturalCadence - 110) < 1, '自然な歩調 ' + s.naturalCadence);
});

test('「ちょうど」：ついてくる歩行者は余裕ぶん早めに着き、ついてこない歩行者はほぼぴったり', () => {
  const a = run({ cfg: { arriveInSec: NAT_T }, follow: 1 }).s;
  const b = run({ cfg: { arriveInSec: NAT_T }, follow: 0 }).s;
  assert.ok(a.arrivalErrSec < -5 && a.arrivalErrSec > -40, 'ついてくる ' + a.arrivalErrSec);
  assert.ok(Math.abs(b.arrivalErrSec) < 8, 'ついてこない ' + b.arrivalErrSec);
  assert.ok(a.bpmMax > 112, 'テンポが上がった ' + a.bpmMax);
  assert.strictEqual(a.onTime, 1);
});

test('余裕があるとテンポを下げる（0.9倍まで）', () => {
  const { s } = run({ cfg: { arriveInSec: NAT_T + 200 }, follow: 1 });
  assert.ok(Math.abs(s.bpmMin - s.naturalCadence * 0.9) < 0.5, 'bpmMin ' + s.bpmMin);
  assert.ok(s.arrivalErrSec < 0);
});

test('間に合わない：上限で止まり、遅れを音声で1回だけ知らせる（走らせない）', () => {
  const { s, spoken } = run({ cfg: { arriveInSec: NAT_T * 0.75 }, follow: 1 });
  assert.ok(s.bpmMax <= s.naturalCadence * 1.15 + 1e-6, 'bpmMax ' + s.bpmMax);
  assert.strictEqual(s.warnCount, 1);
  assert.strictEqual(spoken.filter((t) => t.includes('遅れます')).length, 1);
  assert.strictEqual(s.onTime, 0);
});

test('信号待ち：止まっている間はテンポが変わらない', () => {
  const { s, bpmDuringStop } = run({ cfg: { arriveInSec: NAT_T + 20 }, follow: 1, stopAt: 250, stopSec: 25 });
  assert.ok(bpmDuringStop.length > 10);
  assert.ok(Math.max(...bpmDuringStop) - Math.min(...bpmDuringStop) < 1e-9, '止まっている間のテンポ');
  assert.ok(s.stoppedSec > 15 && s.stoppedSec < 30, 'stoppedSec ' + s.stoppedSec);
});

test('④ 音楽＋音声：半分の地点で1回だけ到着の見込みを言う', () => {
  const { spoken } = run({ cfg: { cond: 'musicVoice', arriveInSec: NAT_T }, follow: 1 });
  const v = spoken.filter((t) => t.includes('このペース'));
  assert.strictEqual(v.length, 1, spoken.join(' / '));
});

test('① 何もなし・② 画面：音楽は鳴らさず、遅れても音声で言わない', () => {
  for (const cond of ['none', 'screen']) {
    const { s, spoken, eng } = run({ cfg: { cond, arriveInSec: NAT_T * 0.75 }, follow: 1 });
    assert.strictEqual(eng.starts, 0, cond);
    assert.strictEqual(spoken.length, 0, cond);
    assert.strictEqual(s.bpmMin, '', cond);
  }
});

test('のぞいた推定：画面を見る角度が1秒以上で1回', () => {
  const d = new PeekDetector();
  const hits = [];
  const feed = (t0, t1, beta) => { for (let t = t0; t < t1; t += 50) { const r = d.push(t, beta, 0); if (r) hits.push(r.t); } };
  feed(0, 2000, 90);      // ポケットの中（縦）
  feed(2000, 2800, 45);   // 0.8秒だけ → 数えない
  feed(2800, 3000, 90);
  feed(3000, 5000, 45);   // 2秒 → 1回
  feed(5000, 6000, -10);
  assert.deepStrictEqual(hits, [3000]);
});

test('記録：1秒ごとの行と1歩ごとの行がある', () => {
  const { m } = run({ cfg: { arriveInSec: NAT_T }, follow: 1 });
  const rows = m.logRows();
  assert.ok(rows.filter((r) => r.type === 'sec').length > 300);
  assert.ok(rows.some((r) => r.type === 'step'));
  assert.ok(rows.some((r) => r.type === 'arrive'));
});

console.log(`\n${passed} tests passed`);
