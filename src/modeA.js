// modeA.js — 研究案A「気づかないうちに歩く速さが変わる音楽」の進行
// 画面や音とは切り離してあり、Node でもテストできる（engine と gait を外から渡す）。
(function (root) {
  'use strict';
  const T = (typeof module !== 'undefined' && module.exports) ? require('./tempo.js') : root.TempoMath;
  const median = (typeof module !== 'undefined' && module.exports) ? require('./gait.js').median : root.Gait.median;

  const PHASE_LABEL = {
    idle: '準備', calib: '測定中', sync: '音楽', ramp: '音楽', hold: '音楽', survey: 'アンケート', done: '終了',
  };

  const DEFAULTS = {
    calibMs: 30000,     // 無音で自然な歩調を測る
    syncMs: 60000,      // 歩調ぴったりのテンポで同期
    rampMaxMs: 180000,  // ランプの最大時間
    holdMs: 60000,      // 変えたテンポのまま維持
    baseWindowMs: 15000,// 同期の最後の何秒で基準テンポを決めるか
    maxCorrMs: 20,      // 同期中、1拍で寄せる最大量
    stepLagMs: 0,       // 着地検出の遅れ（実機で測って入れる）
    cond: { kind: 'ramp', dir: 1, rate: 2, max: 10, stepSize: 5 },
  };

  class ModeA {
    constructor(cfg, deps) {
      this.cfg = Object.assign({}, DEFAULTS, cfg || {});
      this.cfg.cond = Object.assign({}, DEFAULTS.cond, (cfg && cfg.cond) || {});
      this.gait = deps.gait;
      this.engine = deps.engine;
      this.onPhase = deps.onPhase || function () {};
      this.phase = 'idle';
      this.steps = [];   // {t, phase, cadence, bpm}
      this.beats = [];   // {t, phase, bpm}
      this.notices = []; // {t, phase, changePct, source}
      this.bpm = 0;
      this.base = NaN;
      const self = this;
      this.engine.getNextBeat = function (last) { return self.nextBeat(last); };
      this.engine.onBeat = function (t) { self.beats.push({ t: t, phase: self.phase, bpm: self.bpm }); };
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

    // 着地があったら呼ぶ
    onStep(t) {
      if (this.phase === 'idle' || this.phase === 'survey' || this.phase === 'done') return;
      const cad = this.gait.cadence(t);
      this.steps.push({ t: t, phase: this.phase, cadence: cad, bpm: this.bpm });
      if (this.phase === 'sync' && cad > 0) this.bpm += 0.3 * (cad - this.bpm);
    }

    // 「テンポが変わった気がした」
    notice(now, source) {
      if (!['sync', 'ramp', 'hold'].includes(this.phase)) return false;
      const change = isFinite(this.base) && this.base > 0 ? (this.bpm / this.base - 1) * 100 : 0;
      this.notices.push({ t: now, phase: this.phase, changePct: change, source: source || '' });
      return true;
    }

    // 100ms ごとくらいに呼ぶ
    update(now) {
      const el = now - this.phaseStart;
      const c = this.cfg;
      if (this.phase === 'calib') {
        const cad = this.gait.cadence(now);
        if (el >= c.calibMs && cad > 0) {
          this.bpm = cad;
          this.calibCadence = cad;
          const p = 60000 / cad;
          let first = this.gait.predictNext(now) - c.stepLagMs;
          while (first < now + 200) first += p;
          this.setPhase('sync', now);
          this.engine.start(first);
        }
      } else if (this.phase === 'sync') {
        if (el >= c.syncMs) {
          const from = now - c.baseWindowMs;
          const iv = [];
          const ss = this.steps.filter((s) => s.phase === 'sync' && s.t >= from);
          for (let i = 1; i < ss.length; i++) iv.push(ss[i].t - ss[i - 1].t);
          const med = median(iv.filter((x) => x > 250 && x < 1500));
          this.base = isFinite(med) ? 60000 / med : this.bpm;
          this.bpm = this.base;
          this.setPhase('ramp', now);
        }
      } else if (this.phase === 'ramp') {
        this.bpm = T.rampTempo(this.base, c.cond, el);
        if (T.rampDone(c.cond, el, c.rampMaxMs)) {
          this.bpm = T.rampTempo(this.base, c.cond, Math.min(el, c.rampMaxMs));
          this.setPhase('hold', now);
        }
      } else if (this.phase === 'hold') {
        if (el >= c.holdMs) {
          this.engine.stop();
          this.endT = now;
          this.setPhase('survey', now);
        }
      }
    }

    nextBeat(last) {
      if (this.phase === 'sync') {
        const p = this.gait.period();
        if (isFinite(p) && this.gait.lastStep !== null) {
          return T.nextBeat(last, this.bpm, {
            stepPhase: { t0: this.gait.lastStep, period: p, lag: this.cfg.stepLagMs },
            maxCorr: this.cfg.maxCorrMs,
          });
        }
      }
      return T.nextBeat(last, this.bpm || 100);
    }

    // 試行のまとめ
    summary() {
      const beatsT = this.beats.map((b) => b.t);
      const phaseSteps = (ph) => this.steps.filter((s) => s.phase === ph).map((s) => s.t);
      const cadOf = (ts) => {
        const iv = [];
        for (let i = 1; i < ts.length; i++) iv.push(ts[i] - ts[i - 1]);
        const m = median(iv.filter((x) => x > 250 && x < 1500));
        return isFinite(m) ? 60000 / m : NaN;
      };
      const syncSteps = phaseSteps('sync');
      const syncLast = syncSteps.filter((t) => t >= (syncSteps.length ? syncSteps[syncSteps.length - 1] : 0) - 30000);
      const holdSteps = phaseSteps('hold');
      const holdBeats = this.beats.filter((b) => b.phase === 'hold');
      const tempoHold = holdBeats.length ? holdBeats.reduce((a, b) => a + b.bpm, 0) / holdBeats.length : NaN;
      const cadHold = cadOf(holdSteps);
      const ps = T.phaseStats(syncLast, beatsT);
      const ph = T.phaseStats(holdSteps, beatsT);
      const first = this.notices[0];
      const c = this.cfg.cond;
      return {
        startedAt: this.startedAt,
        kind: c.kind, dir: c.dir, rate: c.kind === 'ramp' ? c.rate : '', max: c.kind === 'ramp' ? c.max : '',
        stepSize: c.kind === 'step' ? c.stepSize : '',
        calibCadence: this.calibCadence,
        baseBpm: this.base,
        holdTempo: tempoHold,
        holdCadence: cadHold,
        tempoChangePct: isFinite(tempoHold) && this.base > 0 ? (tempoHold / this.base - 1) * 100 : NaN,
        cadenceChangePct: isFinite(cadHold) && this.base > 0 ? (cadHold / this.base - 1) * 100 : NaN,
        followRatio: T.followRatio(this.base, cadHold, tempoHold),
        syncR: ps.R, syncOffsetMs: ps.offsetMs,
        holdR: ph.R, holdOffsetMs: ph.offsetMs,
        noticeCount: this.notices.length,
        firstNoticeSec: first ? (first.t - this.t0) / 1000 : '',
        firstNoticePhase: first ? first.phase : '',
        firstNoticePct: first ? first.changePct : '',
        durationSec: this.endT ? (this.endT - this.t0) / 1000 : '',
        stepLagMs: this.cfg.stepLagMs,
      };
    }

    // 歩行ログ（1歩・1拍・気づいた操作ごとに1行）
    logRows() {
      const beatsT = this.beats.map((b) => b.t);
      const rows = [];
      for (const s of this.steps) rows.push({ type: 'step', t: s.t - this.t0, phase: s.phase, cadence: s.cadence, bpm: s.bpm, offsetMs: s.phase === 'calib' ? '' : T.nearestOffset(s.t, beatsT) });
      for (const b of this.beats) rows.push({ type: 'beat', t: b.t - this.t0, phase: b.phase, cadence: '', bpm: b.bpm, offsetMs: '' });
      for (const n of this.notices) rows.push({ type: 'notice', t: n.t - this.t0, phase: n.phase, cadence: '', bpm: '', offsetMs: '', changePct: n.changePct, source: n.source });
      rows.sort((a, b) => a.t - b.t);
      return rows;
    }
  }

  const ModeAExport = { ModeA: ModeA, DEFAULTS: DEFAULTS, PHASE_LABEL: PHASE_LABEL };
  if (typeof module !== 'undefined' && module.exports) module.exports = ModeAExport;
  else root.ModeA = ModeAExport;
})(this);
