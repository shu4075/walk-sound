// tempo.js — 同期・ランプのテンポ計算と、揃い具合などの分析（研究案A）
(function (root) {
  'use strict';

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

  // 次のビートの時刻（ms）
  // stepPhase を渡すと、ビートを着地に寄せる（1拍で最大 maxCorr ms）。
  //   stepPhase = { t0: 最後の着地, period: 着地の間隔, lag: 着地検出の遅れ（ms） }
  function nextBeat(lastBeat, bpm, opts) {
    const base = lastBeat + 60000 / bpm;
    if (!opts || !opts.stepPhase || !isFinite(opts.stepPhase.period)) return base;
    const sp = opts.stepPhase;
    const maxCorr = opts.maxCorr != null ? opts.maxCorr : 20;
    const t0 = sp.t0 - (sp.lag || 0);
    const k = Math.round((base - t0) / sp.period);
    const target = t0 + k * sp.period;
    return base + clamp(target - base, -maxCorr, maxCorr);
  }

  // ランプ中の変化の割合（0.05 = 5%）。cond = { kind:'ramp'|'step'|'none', dir:+1|-1, rate:%/分, max:%, stepSize:% }
  function rampFrac(cond, tMs) {
    if (cond.kind === 'none') return 0;
    if (cond.kind === 'step') return (cond.stepSize != null ? cond.stepSize : 5) / 100;
    const max = (cond.max != null ? cond.max : 10) / 100;
    return Math.min((cond.rate / 100) * (tMs / 60000), max);
  }

  function rampTempo(base, cond, tMs) {
    return base * (1 + (cond.dir || 1) * rampFrac(cond, tMs));
  }

  // ランプを終えて維持に進むか。ramp：上限に届いたか、最大時間を過ぎた。step・none：最大時間を過ぎた
  function rampDone(cond, tMs, rampMaxMs) {
    if (tMs >= rampMaxMs) return true;
    if (cond.kind === 'ramp') {
      const max = (cond.max != null ? cond.max : 10) / 100;
      return (cond.rate / 100) * (tMs / 60000) >= max;
    }
    return false;
  }

  // 着地がビートの周期のどこにあるかの集中度（0〜1）と、平均のずれ（ms、着地がビートより後ならプラス）
  function phaseStats(steps, beats) {
    let C = 0, S = 0, n = 0, psum = 0;
    let j = 0;
    for (const s of steps) {
      while (j + 1 < beats.length && beats[j + 1] <= s) j++;
      if (j + 1 >= beats.length || beats[j] > s) continue;
      const P = beats[j + 1] - beats[j];
      const ph = 2 * Math.PI * (s - beats[j]) / P;
      C += Math.cos(ph); S += Math.sin(ph); n++; psum += P;
    }
    if (n < 3) return { R: NaN, offsetMs: NaN, n: n };
    const R = Math.sqrt(C * C + S * S) / n;
    const meanPh = Math.atan2(S, C); // -π〜π
    return { R: R, offsetMs: meanPh / (2 * Math.PI) * (psum / n), n: n };
  }

  // 着地に一番近いビートとの差（ms）
  function nearestOffset(t, beats) {
    let lo = 0, hi = beats.length - 1;
    if (hi < 0) return NaN;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (beats[mid] < t) lo = mid + 1; else hi = mid; }
    let best = beats[lo] - t;
    if (lo > 0 && Math.abs(beats[lo - 1] - t) < Math.abs(best)) best = beats[lo - 1] - t;
    return -best; // 着地がビートより後ならプラス
  }

  // ついてきた割合 = (維持の歩調 − 基準) ÷ (維持のテンポ − 基準)
  function followRatio(base, cadHold, tempoHold) {
    if (!isFinite(base) || !isFinite(cadHold) || !isFinite(tempoHold)) return NaN;
    if (Math.abs(tempoHold - base) < 0.5) return NaN; // テンポを変えていない試行では出さない
    return (cadHold - base) / (tempoHold - base);
  }

  const TempoMath = { clamp, nextBeat, rampFrac, rampTempo, rampDone, phaseStats, nearestOffset, followRatio };
  if (typeof module !== 'undefined' && module.exports) module.exports = TempoMath;
  else root.TempoMath = TempoMath;
})(this);
