// modeC.js — 研究案C「電車に間に合わせる音楽」の進行
// 画面や音とは切り離してあり、Node でもテストできる（gait・engine・tracker・speak を外から渡す）。
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const T = isNode ? require('./tempo.js') : root.TempoMath;
  const P = isNode ? require('./pace.js') : root.Pace;
  const median = isNode ? require('./gait.js').median : root.Gait.median;

  // 条件（企画書 5章）
  const CONDS = {
    none: { music: false, screen: false, halfVoice: false },       // ① 何もなし
    screen: { music: false, screen: true, halfVoice: false },      // ② 画面で表示
    music: { music: true, screen: false, halfVoice: false },       // ③ 音楽で誘導
    musicVoice: { music: true, screen: false, halfVoice: true },   // ④ 音楽＋音声
  };

  const DEFAULTS = {
    cond: 'music',
    arriveInSec: 400,   // 出発から着きたい時刻までの秒数（画面で時間の厳しさか時刻から決める）
    calibMs: 60000,     // 最初の1分：ふだんの速さで歩いて歩幅を推定する
    logMs: 1000,        // 歩行中の記録の間隔
    stopMs: 3000,       // 着地がこの時間ないと「停止中」
    arriveM: 10,        // 残りの距離がこれ以下で到着
    stepLagMs: 0,       // 着地検出の遅れ（研究案Aと同じ）
    maxCorrMs: 20,      // 最初の1分、ビートを着地に寄せる最大量
    // ↓ pace.js の設定（企画書 4章の初期値）
    marginSec: 30, updateMs: 10000, maxStepPct: 2, minRatio: 0.9, maxRatio: 1.15, warnAfterMs: 30000,
  };

  // スマホをのぞいた推定：画面を見る角度（前後の傾き beta が 15〜75度、左右の傾き gamma が ±40度以内）が1秒以上続いたら1回
  class PeekDetector {
    constructor(opt) {
      opt = opt || {};
      this.minBeta = opt.minBeta != null ? opt.minBeta : 15;
      this.maxBeta = opt.maxBeta != null ? opt.maxBeta : 75;
      this.maxGamma = opt.maxGamma != null ? opt.maxGamma : 40;
      this.minMs = opt.minMs != null ? opt.minMs : 1000;
      this.since = null;
      this.counted = false;
    }

    // 1サンプル入れる。のぞいたと数えた瞬間に { t: のぞき始めの時刻 } を返す
    push(t, beta, gamma) {
      const look = beta >= this.minBeta && beta <= this.maxBeta && Math.abs(gamma || 0) <= this.maxGamma;
      if (!look) { this.since = null; this.counted = false; return null; }
      if (this.since === null) this.since = t;
      if (!this.counted && t - this.since >= this.minMs) { this.counted = true; return { t: this.since }; }
      return null;
    }
  }

  class ModeC {
    constructor(cfg, deps) {
      this.cfg = Object.assign({}, DEFAULTS, cfg || {});
      this.cond = CONDS[this.cfg.cond] || CONDS.music;
      this.gait = deps.gait;
      this.engine = this.cond.music ? deps.engine : null;
      this.tracker = deps.tracker;
      this.route = deps.tracker.route;
      this.speak = deps.speak || function () {};
      this.chime = deps.chime || function () {};
      this.onPhase = deps.onPhase || function () {};
      this.phase = 'idle';
      this.bpm = 0;
      this.stride = new P.StrideEstimator();
      this.pace = null;
      this.steps = [];    // {t, phase, cadence, bpm}
      this.secs = [];     // 1秒ごとの記録
      this.events = [];   // のぞいた・知らせた・音声・到着
      this.peeks = [];
      this.calibCads = [];
      this.guideCads = [];
      this.stoppedMs = 0;
      this.stopped = true;
      this.last = null;   // 最後の見直しの結果
      this.slack = NaN;   // このまま歩くと何秒早いか
      this.halfDone = false;
      this.warnCount = 0;
      if (this.engine) {
        const self = this;
        this.engine.getNextBeat = function (last) { return self.nextBeat(last); };
      }
    }

    setPhase(p, now) {
      this.phase = p;
      this.phaseStart = now;
      this.onPhase(p, now);
    }

    start(now) {
      this.t0 = now;
      this.startedAt = new Date().toISOString();
      this.deadline = now + this.cfg.arriveInSec * 1000;
      this.nextLog = now;
      this.lastUpd = now;
      this.gait.reset();
      this.setPhase('calib', now);
    }

    active() { return this.phase === 'calib' || this.phase === 'guide'; }

    onStep(t) {
      if (!this.active()) return;
      const cad = this.gait.cadence(t);
      this.lastStepT = t;
      this.steps.push({ t: t, phase: this.phase, cadence: cad, bpm: this.bpm });
      // 最初の1分は、研究案Aの同期と同じようにテンポを歩調に寄せる
      if (this.phase === 'calib' && this.bpm > 0 && cad > 0) this.bpm += 0.3 * (cad - this.bpm);
    }

    onFix(fix) {
      if (!this.active()) return null;
      const r = this.tracker.push(fix);
      if (r && this.sStart === undefined) this.sStart = r.s;
      return r;
    }

    onPeek(t) {
      if (!this.active()) return;
      this.peeks.push(t);
      this.events.push({ type: 'peek', t: t, phase: this.phase });
    }

    remaining() { return this.tracker.remaining(); }
    timeLeftSec(now) { return (this.deadline - now) / 1000; }

    // いまの速さ（m/秒）：GPS の進みが分かればそれ、なければ歩調×歩幅
    speedNow(now) {
      const v = this.tracker.speed();
      if (isFinite(v)) return v;
      const cad = this.gait.cadence(now);
      return isFinite(this.stride.value) ? P.speedFor(cad, this.stride.value) : NaN;
    }

    say(now, kind, text) {
      this.events.push({ type: kind, t: now, phase: this.phase, text: text });
      this.speak(text);
    }

    // 100ms ごとくらいに呼ぶ
    update(now) {
      if (!this.active()) return;
      const c = this.cfg;
      const cad = this.gait.cadence(now);
      const wasStopped = this.stopped;
      this.stopped = !(cad > 0) || this.lastStepT === undefined || now - this.lastStepT > c.stopMs;
      if (cad > 0) this.everWalked = true;
      // 歩き出す前（歩調が出るまで）は停止の時間に数えない
      if (this.everWalked && wasStopped && this.stopped && this.lastUpd !== undefined) this.stoppedMs += now - this.lastUpd;
      this.lastUpd = now;

      // 音楽：歩調が分かったら歩調ぴったりのテンポで始める
      if (this.engine && !this.engine.running && !this.musicStarted && cad > 0) {
        this.musicStarted = true;
        this.bpm = cad;
        const p = 60000 / cad;
        let first = this.gait.predictNext(now) - c.stepLagMs;
        while (first < now + 200) first += p;
        this.engine.start(first);
      }

      const sec = now >= this.nextLog;
      if (sec) {
        this.nextLog += c.logMs;
        if (this.nextLog <= now) this.nextLog = now + c.logMs;
        if (!this.stopped) {
          (this.phase === 'calib' ? this.calibCads : this.guideCads).push(cad);
        }
      }

      if (this.phase === 'calib') {
        // 歩幅 = 最初の1分の平均の速さ（GPS の進み）÷ 平均の歩調。GPS が3秒以上そろうまでは待つ
        const ff = this.tracker.firstFull;
        if (now - this.phaseStart >= c.calibMs && this.calibCads.length && ff && this.tracker.last && this.tracker.last.t - ff.t >= 3000) {
          this.naturalCadence = median(this.calibCads);
          const meanCad = this.calibCads.reduce((x, y) => x + y, 0) / this.calibCads.length;
          this.stride.lock(this.tracker.meanSpeed() / (meanCad / 60));
          this.strideCalib = this.stride.value;
          this.pace = new P.PaceController(c, this.naturalCadence, this.bpm > 0 ? this.bpm : this.naturalCadence);
          if (!(this.bpm > 0)) this.bpm = this.naturalCadence;
          this.nextUpd = now;
          this.setPhase('guide', now);
        }
      }

      if (this.phase === 'guide' && now >= this.nextUpd) {
        this.nextUpd += c.updateMs;
        if (this.nextUpd <= now) this.nextUpd = now + c.updateMs;
        if (!this.stopped) this.stride.add(this.tracker.speed(), cad);
        const remainM = this.remaining();
        const tl = this.timeLeftSec(now);
        if (isFinite(remainM)) {
          const r = this.pace.update(now, { remainM: remainM, timeLeftSec: tl, stride: this.stride.value, stopped: this.stopped });
          this.last = r;
          this.bpm = r.bpm;
          this.slack = P.slackSec(remainM, tl, this.speedNow(now));
          if (r.warn) {
            this.warnCount++;
            this.warnDelaySec = r.warn.delaySec;
            const min = Math.max(1, Math.round(r.warn.delaySec / 60));
            // 遅れの知らせは、音楽で誘導する条件（③④）だけ音声で言う
            if (this.cond.music) this.say(now, 'warn', `このままだと、約${min}分遅れます`);
            else this.events.push({ type: 'warn', t: now, phase: this.phase, text: '（音声なし）' });
          }
          if (this.cond.halfVoice && !this.halfDone && remainM <= this.route.length / 2) {
            this.halfDone = true;
            const s = Math.round(Math.abs(this.slack));
            this.say(now, 'voice', this.slack >= 0 ? `このペースなら、${s}秒前に着きます` : `このペースだと、${s}秒遅れそうです`);
          }
        }
      }

      if (sec) this.secs.push(this.secRow(now, cad));

      const rem = this.remaining();
      if (isFinite(rem) && rem <= c.arriveM) this.arrive(now, 'gps');
    }

    secRow(now, cad) {
      const f = this.tracker.last || {};
      return {
        type: 'sec', t: now - this.t0, phase: this.phase, lat: f.lat, lon: f.lon, acc: f.accuracy,
        remainM: this.remaining(), timeLeftSec: this.timeLeftSec(now), vreq: this.last ? this.last.vreq : '',
        speed: this.tracker.speed(), cadence: cad, bpm: this.cond.music ? this.bpm : '', target: this.last ? this.last.target : '',
        stride: this.stride.value, stopped: this.stopped ? 1 : 0, slackSec: this.slack,
      };
    }

    // 到着（GPS で残りが arriveM 以下、または実験者がボタンで）
    arrive(now, by) {
      if (!this.active()) return;
      this.arrivedAt = now;
      this.arrivedBy = by || 'gps';
      // GPS で到着とみなしたときは、まだ少し（最大 arriveM）残っている。その残りを今の速さで歩いたとした到着の時刻も残す
      const rem = this.remaining(), v = this.speedNow(now);
      this.arriveRemainM = isFinite(rem) ? rem : '';
      this.arrivedAdj = this.arrivedBy === 'gps' && isFinite(rem) && v > 0.2 ? now + rem / v * 1000 : now;
      this.endT = now;
      this.events.push({ type: 'arrive', t: now, phase: this.phase, text: this.arrivedBy });
      if (this.engine) this.engine.stop();
      this.chime();
      this.setPhase('survey', now);
    }

    nextBeat(last) {
      if (this.phase === 'calib') {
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

    summary() {
      const c = this.cfg;
      const dur = this.endT ? (this.endT - this.t0) / 1000 : NaN;
      const sEnd = this.tracker.s;
      const moved = isFinite(sEnd) && this.sStart !== undefined ? sEnd - this.sStart : NaN;
      const sd = (a) => {
        if (a.length < 2) return NaN;
        const m = a.reduce((x, y) => x + y, 0) / a.length;
        return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length - 1));
      };
      const bpms = this.secs.filter((r) => r.phase === 'guide' && r.bpm !== '').map((r) => r.bpm);
      const err = this.arrivedAt ? (this.arrivedAt - this.deadline) / 1000 : NaN;
      return {
        startedAt: this.startedAt,
        routeName: this.route.name, routeM: this.route.length,
        arriveInSec: c.arriveInSec, marginSec: c.marginSec,
        arrivalErrSec: err, arrivalErrAdjSec: this.arrivedAt ? (this.arrivedAdj - this.deadline) / 1000 : NaN, arriveRemainM: this.arriveRemainM,
        onTime: isFinite(err) ? (err <= 0 ? 1 : 0) : '', arrivedBy: this.arrivedBy || '',
        durationSec: dur,
        avgSpeed: isFinite(moved) && dur > 0 ? moved / dur : NaN,
        naturalCadence: this.naturalCadence, strideCalibM: this.strideCalib, strideEndM: this.stride.value,
        cadenceMean: this.guideCads.length ? this.guideCads.reduce((x, y) => x + y, 0) / this.guideCads.length : NaN,
        cadenceSd: sd(this.guideCads),
        bpmMin: bpms.length ? Math.min.apply(null, bpms) : '', bpmMax: bpms.length ? Math.max.apply(null, bpms) : '',
        peekCount: this.peeks.length, warnCount: this.warnCount, warnDelaySec: this.warnDelaySec != null ? this.warnDelaySec : '',
        stoppedSec: this.stoppedMs / 1000,
        stepLagMs: c.stepLagMs,
      };
    }

    // 歩行ログ（1秒ごと・1歩ごと・出来事ごとに1行）
    logRows() {
      const rows = this.secs.slice();
      for (const s of this.steps) rows.push({ type: 'step', t: s.t - this.t0, phase: s.phase, cadence: s.cadence, bpm: this.cond.music ? s.bpm : '' });
      for (const e of this.events) rows.push({ type: e.type, t: e.t - this.t0, phase: e.phase, text: e.text || '' });
      rows.sort((a, b) => a.t - b.t);
      return rows;
    }
  }

  const ModeCExport = { ModeC: ModeC, DEFAULTS: DEFAULTS, CONDS: CONDS, PeekDetector: PeekDetector };
  if (isNode) module.exports = ModeCExport;
  else root.ModeC = ModeCExport;
})(this);
