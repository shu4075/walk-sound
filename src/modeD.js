// modeD.js — 研究案D「足音を変えると階段はラクに感じるか」の進行
// 画面や音とは切り離してあり、Node でもテストできる（gait と play を外から渡す）。
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const SS = isNode ? require('./stepsound.js') : root.StepSound;
  const median = isNode ? require('./gait.js').median : root.Gait.median;

  const DEFAULTS = {
    tone: 'normal',     // 足音の加工：normal／light／heavy
    silent: false,      // ① 音なし（予約の計算と記録はするが、鳴らさない）
    offsetMs: 0,        // ずらし量
    latencyMs: 0,       // 出力の遅れ（実測）
    stepLagMs: 0,       // 着地検出の遅れ
    calibMs: 10000,     // 階段の下で足踏みして歩調を測る（音なし）
    autoEndMs: 5000,    // 上っている途中、着地がこの時間なければ「上り終えた」とみなす
    minClimbSteps: 10,  // 自動で終わるのは、これだけ上ったあとだけ
  };

  class ModeD {
    constructor(cfg, deps) {
      this.cfg = Object.assign({}, DEFAULTS, cfg || {});
      this.gait = deps.gait;
      this.play = deps.play || function () {};   // play(sound) … sound = {target, start, fallback}
      this.cue = deps.cue || function () {};     // 上り始めの合図
      this.onPhase = deps.onPhase || function () {};
      this.sch = new SS.StepScheduler({ offsetMs: this.cfg.offsetMs, latencyMs: this.cfg.latencyMs, stepLagMs: this.cfg.stepLagMs });
      this.phase = 'idle';
      this.calibSteps = [];
      this.events = [];
    }

    setPhase(p, now) {
      this.phase = p;
      this.phaseStart = now;
      this.onPhase(p, now);
    }

    start(now) {
      this.t0 = now;
      this.startedAt = new Date().toISOString();
      this.gait.reset();
      this.setPhase('calib', now);
    }

    active() { return this.phase === 'calib' || this.phase === 'climb'; }

    // 着地を検出したら呼ぶ（gait に入れたあと）
    onStep(t, now) {
      if (now == null) now = t;
      if (this.phase === 'calib') { this.calibSteps.push(t); return; }
      if (this.phase !== 'climb') return;
      const r = this.sch.onStep(t, now, this.gait);
      if (r.fallback && !this.cfg.silent) this.play(r.fallback);
    }

    // 20ms ごとくらいに呼ぶ
    update(now) {
      const c = this.cfg;
      if (this.phase === 'calib') {
        if (now - this.phaseStart >= c.calibMs) {
          const iv = [];
          for (let i = 1; i < this.calibSteps.length; i++) iv.push(this.calibSteps[i] - this.calibSteps[i - 1]);
          const m = median(iv.filter((x) => x > 250 && x < 1500));
          this.calibCadence = isFinite(m) ? 60000 / m : NaN;
          this.events.push({ type: 'cue', t: now });
          this.cue();
          this.setPhase('climb', now);
        }
        return;
      }
      if (this.phase !== 'climb') return;
      for (const s of this.sch.tick(now, this.gait)) if (!c.silent) this.play(s);
      const steps = this.sch.steps;
      if (steps.length >= c.minClimbSteps && now - steps[steps.length - 1].t >= c.autoEndMs) this.finish(now, 'auto');
    }

    // 上り終えた（ボタン・2回タップ・自動）
    finish(now, by) {
      if (!this.active()) return;
      this.endT = now;
      this.endBy = by || 'button';
      this.events.push({ type: 'end', t: now, text: this.endBy });
      this.setPhase('survey', now);
    }

    summary() {
      const st = this.sch.steps;
      const first = st.length ? st[0].real : NaN, last = st.length ? st[st.length - 1].real : NaN;
      const iv = [];
      for (let i = 1; i < st.length; i++) iv.push(st[i].real - st[i - 1].real);
      const med = median(iv.filter((x) => x > 250 && x < 1500));
      const pe = st.filter((s) => !s.fallback && isFinite(s.predErr)).map((s) => s.predErr);
      const so = st.filter((s) => !s.fallback && s.sound).map((s) => s.sound.target - s.real);
      const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
      const sd = (a) => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length - 1)); };
      const c = this.cfg;
      return {
        startedAt: this.startedAt, tone: c.tone, silent: c.silent ? 1 : 0, offsetMs: c.offsetMs, latencyMs: c.latencyMs, stepLagMs: c.stepLagMs,
        calibCadence: this.calibCadence,
        climbSec: st.length >= 2 ? (last - first) / 1000 : NaN,
        stepCount: st.length,
        cadenceMean: isFinite(med) ? 60000 / med : NaN,
        predErrMean: mean(pe), predErrAbsMean: mean(pe.map(Math.abs)), predErrSd: sd(pe),
        soundOffsetMean: mean(so),
        fallbackCount: st.filter((s) => s.fallback).length,
        missedCount: this.sch.sounds.filter((s) => s.missed).length,
        endBy: this.endBy || '',
        durationSec: this.endT ? (this.endT - this.t0) / 1000 : '',
      };
    }

    // 1歩ごとに1行（着地の時刻、鳴らした時刻、予測の外れ、歩調）＋ 合図・終わり・来なかった着地
    logRows() {
      const rows = [];
      const t0 = this.t0;
      for (const t of this.calibSteps) rows.push({ type: 'step', t: t - t0, phase: 'calib', detectT: t - t0 });
      for (const s of this.sch.steps) {
        rows.push({
          type: 'step', t: s.real - t0, phase: 'climb', detectT: s.t - t0, soundT: s.sound ? s.sound.target - t0 : '',
          soundOffsetMs: s.sound ? s.sound.target - s.real : '', predErrMs: s.predErr, cadence: s.cadence, fallback: s.fallback ? 1 : 0,
        });
      }
      for (const s of this.sch.sounds) if (s.missed) rows.push({ type: 'missed', t: s.pred - t0, phase: 'climb', soundT: s.target - t0 });
      for (const e of this.events) rows.push({ type: e.type, t: e.t - t0, phase: '', text: e.text || '' });
      rows.sort((a, b) => a.t - b.t);
      return rows;
    }
  }

  const ModeDExport = { ModeD: ModeD, DEFAULTS: DEFAULTS };
  if (isNode) module.exports = ModeDExport;
  else root.ModeD = ModeDExport;
})(this);
