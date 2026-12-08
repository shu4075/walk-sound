// stepsound.js — 足音を「予測した着地」に合わせて予約して鳴らす（研究案D の企画書 3章・4章）
// StepScheduler（予約時刻の計算）は画面に依存しないので Node でもテストできる。
// StepVoice（音を作って鳴らす）はブラウザ用。assets/steps/ に録音があればそれを、なければ合成した仮の足音を使う。
(function (root) {
  'use strict';

  const SCHED_DEFAULTS = {
    offsetMs: 0,        // ずらし量：0＝ぴったり、−60＝少し早い、＋100＝遅い
    latencyMs: 0,       // 出力の遅れ（実測した値）。この分だけ先に鳴らし始める
    stepLagMs: 0,       // 着地検出の遅れ。検出した時刻からこの分さかのぼった時刻を本当の着地とみなす
    leadMs: 120,        // 鳴らし始める時刻のこれだけ前に予約する（タイマーの遅れに余裕をもたせる）
    matchFrac: 0.4,     // 着地と予約した音を同じ歩とみなす範囲（着地の間隔に対する割合）
    maxMisses: 2,       // 予測した着地がこれだけ続けて来なかったら、鳴らすのをやめる
  };

  // 時刻はすべて performance.now()（ms）
  //   pred   ：予測した（本当の）着地の時刻
  //   target ：耳に音が届いてほしい時刻 = pred + offsetMs
  //   start  ：音を鳴らし始める時刻 = target − latencyMs
  class StepScheduler {
    constructor(opt) {
      this.cfg = Object.assign({}, SCHED_DEFAULTS, opt || {});
      this.sounds = [];   // {pred, target, start, fallback, matched, missed}
      this.steps = [];    // {t（検出）, real, cadence, predErr, sound, fallback}
      this.misses = 0;
      this.stopped = false;
    }

    // 少しごとに呼ぶ（20ms くらい）。新しく予約する音の配列を返す
    tick(now, gait) {
      const c = this.cfg;
      const out = [];
      const p = gait.period();
      // 来なかった着地を数える
      for (const s of this.sounds) {
        if (!s.matched && !s.missed && !s.fallback && isFinite(p) && now > s.pred + c.matchFrac * p + c.stepLagMs) {
          s.missed = true;
          this.misses++;
          if (this.misses >= c.maxMisses) this.stopped = true;
        }
      }
      if (this.stopped || !isFinite(p) || gait.lastStep === null) return out;
      let pred = gait.lastStep - c.stepLagMs + p;
      const last = this.lastPredicted();
      // すでに予約した着地より先の、次の着地
      while (last !== null && pred <= last + p * 0.5) pred += p;
      // 最後の着地から2歩ぶん以上先は予約しない（止まっているかもしれないので）
      if (pred > gait.lastStep - c.stepLagMs + 2.5 * p) return out;
      const target = pred + c.offsetMs;
      const start = target - c.latencyMs;
      if (start - now <= c.leadMs) {
        if (start < now - 5) {
          // 間に合わなかった（予測が遅すぎた）。この歩は予約しない
          this.sounds.push({ pred: pred, target: target, start: start, fallback: false, matched: false, missed: false, skipped: true });
          return out;
        }
        const s = { pred: pred, target: target, start: start, fallback: false, matched: false, missed: false };
        this.sounds.push(s);
        out.push(s);
      }
      if (this.sounds.length > 64) this.sounds.shift();
      return out;
    }

    lastPredicted() {
      for (let i = this.sounds.length - 1; i >= 0; i--) if (!this.sounds[i].fallback) return this.sounds[i].pred;
      return null;
    }

    // 着地を検出したら呼ぶ（gait に入れたあと）。すぐ鳴らす音が必要なら { fallback: その音 } を返す
    onStep(t, now, gait) {
      const c = this.cfg;
      const real = t - c.stepLagMs;
      const p = gait.period();
      const win = isFinite(p) ? c.matchFrac * p : 250;
      let best = null;
      for (const s of this.sounds) {
        if (s.fallback || s.matched) continue;
        if (Math.abs(s.pred - real) <= win && (best === null || Math.abs(s.pred - real) < Math.abs(best.pred - real))) best = s;
      }
      this.misses = 0;
      this.stopped = false;
      const step = { t: t, real: real, cadence: gait.cadence(t), predErr: NaN, sound: null, fallback: false };
      if (best && !best.skipped) {
        best.matched = true;
        best.missed = false;
        step.predErr = real - best.pred; // プラス＝予測より遅く着地した
        step.sound = best;
      } else {
        if (best) { best.matched = true; step.predErr = real - best.pred; }
        // 直前に音が鳴っていない（予約もない）→ その場ですぐ鳴らす
        const s = { pred: real, target: now + c.latencyMs, start: now, fallback: true, matched: true, missed: false };
        this.sounds.push(s);
        step.sound = s;
        step.fallback = true;
      }
      this.steps.push(step);
      return step.fallback ? { fallback: step.sound, step: step } : { step: step };
    }
  }

  // ---------- ここから下はブラウザ用 ----------

  // 足音の加工（企画書 3章）。db は加工の量
  function toneGains(tone, db) {
    if (tone === 'light') return { low: -db, high: db };   // 高い音を強め、低い音を弱める
    if (tone === 'heavy') return { low: db, high: -db };   // 低い音を強め、高い音を弱める
    return { low: 0, high: 0 };
  }

  // 0〜1 の決まった乱数（毎回同じ仮の足音になるように）
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  // 合成した仮の足音：短いノイズ（靴と床がこすれる音）＋低い音のトン（体重がのる音）
  function synthStep(ctx, seed) {
    const r = rng(seed);
    const sr = ctx.sampleRate, n = Math.floor(sr * 0.25);
    const buf = ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    const f0 = 95 + r() * 30, f1 = 50 + r() * 10;   // トンの高さ（Hz）
    const thump = 0.75 + r() * 0.2, noise = 0.35 + r() * 0.2;
    let ph = 0, hp = 0, prev = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = f1 + (f0 - f1) * Math.exp(-t / 0.03);
      ph += 2 * Math.PI * f / sr;
      const low = Math.sin(ph) * Math.exp(-t / 0.045) * thump;
      // ノイズを少し高い音寄りにする（1次のハイパス）
      const w = r() * 2 - 1;
      hp = 0.85 * (hp + w - prev); prev = w;
      const hi = hp * Math.exp(-t / 0.012) * noise;
      const attack = Math.min(1, t / 0.002);
      d[i] = (low + hi) * attack;
    }
    return buf;
  }

  function dataUrlToArrayBuffer(url) {
    const b64 = url.slice(url.indexOf(',') + 1);
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const a = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      return a.buffer;
    }
    return Buffer.from(b64, 'base64').buffer;
  }

  // performance.now() の時刻 → AudioContext の時刻（音が耳に届く時刻のつもり）
  function perfToCtx(ctx, perfMs) {
    if (ctx.getOutputTimestamp) {
      const ts = ctx.getOutputTimestamp();
      if (ts && ts.performanceTime > 0) return ts.contextTime + (perfMs - ts.performanceTime) / 1000;
    }
    const lat = ctx.outputLatency || ctx.baseLatency || 0;
    return ctx.currentTime + (perfMs - performance.now()) / 1000 - lat;
  }

  class StepVoice {
    constructor(ctx, opt) {
      opt = opt || {};
      this.ctx = ctx;
      this.volume = opt.volume != null ? opt.volume : 1;
      this.db = opt.db != null ? opt.db : 12;
      this.master = ctx.createGain();
      this.master.gain.value = 0.8;
      // 加工で大きくなりすぎたときに割れないように
      this.comp = ctx.createDynamicsCompressor ? ctx.createDynamicsCompressor() : null;
      if (this.comp) { this.master.connect(this.comp); this.comp.connect(ctx.destination); } else this.master.connect(ctx.destination);
      this.buffers = [];
      this.source = 'synth';
      for (let i = 0; i < 8; i++) this.buffers.push(synthStep(ctx, 1234 + i * 77));
    }

    // assets/steps/ の録音（build.py が埋め込んだもの）を読む。1つも読めなければ合成のまま
    async load(sounds) {
      if (!sounds || !sounds.length) return this.source;
      const got = [];
      for (const s of sounds) {
        try { got.push(await this.ctx.decodeAudioData(dataUrlToArrayBuffer(s.url))); } catch (e) { /* 読めないファイルは飛ばす */ }
      }
      if (got.length) { this.buffers = got; this.source = 'recorded'; }
      return this.source;
    }

    // ctxTime（AudioContext の時刻）に鳴らす。素材をランダムに選び、音量と高さを少しだけ揺らす
    play(ctxTime, tone) {
      const ctx = this.ctx;
      const t = Math.max(ctxTime, ctx.currentTime);
      const g = toneGains(tone, this.db);
      const src = ctx.createBufferSource();
      src.buffer = this.buffers[Math.floor(Math.random() * this.buffers.length)];
      src.playbackRate.value = 1 + (Math.random() - 0.5) * 0.1; // 高さ ±5%
      const lo = ctx.createBiquadFilter(), hi = ctx.createBiquadFilter(), gain = ctx.createGain();
      lo.type = 'lowshelf'; lo.frequency.value = 250; lo.gain.value = g.low;
      hi.type = 'highshelf'; hi.frequency.value = 2000; hi.gain.value = g.high;
      gain.gain.value = this.volume * (1 + (Math.random() - 0.5) * 0.2); // 音量 ±10%
      src.connect(lo); lo.connect(hi); hi.connect(gain); gain.connect(this.master);
      src.start(t);
      return t;
    }
  }

  const StepSound = { StepScheduler, SCHED_DEFAULTS, toneGains, StepVoice, synthStep, perfToCtx };
  if (typeof module !== 'undefined' && module.exports) module.exports = StepSound;
  else root.StepSound = StepSound;
})(this);
