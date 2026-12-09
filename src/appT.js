// appT.js — 測定の確認：歩数・歩調が正しく測れているかを確かめる画面
// 着地を見つけるたびに「ピッ」と鳴らし、歩数・歩調と加速度のグラフを見せる。
// 終わったら「自分で数えた歩数」を入れてもらい、見つけた歩数との差（%）を出す。加速度はそのまま記録できる。
(function (root) {
  'use strict';
  let UI = null;
  const $ = (id) => document.getElementById(id);
  const RAW_MAX = 60 * 60 * 10; // 加速度の記録は最大10分ぶん

  const CONDITIONS = [
    { id: 'pocket', label: 'ズボンのポケット' },
    { id: 'arm', label: '腕バンド' },
    { id: 'hand', label: '手に持つ' },
    { id: 'other', label: 'そのほか' },
  ];

  const Q_COUNT = { id: 'manualCount', text: '1. 自分で数えた歩数（数えていなければ「答えない」）', number: true };
  const Q_BEEP = { id: 'beepSync', text: '2. 「ピッ」は、足が着いた瞬間に鳴っていた', likert: true };
  const Q_BEEP_LATE = { id: 'beepLate', text: '3. 「ピッ」は、着地より遅れて聞こえた', likert: true };

  const TRIAL_COLS = ['participant', 'trial', 'condId', 'condLabel', 'startedAt', 'durationSec', 'stepCount', 'manualCount', 'countErrPct',
    'cadenceMedian', 'intervalCvPct', 'sampleHz', 'simTrueSteps', 'beep', 'beepSync', 'beepLate', 'sim', 'fast'];
  const LOG_COLS = ['type', 't', 'interval', 'cadence', 'ax', 'ay', 'az', 'lp'];

  function beep(ctx) {
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = 1500;
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    o.connect(g); g.connect(ctx.destination);
    o.start(t); o.stop(t + 0.05);
  }

  function start(o) {
    const condDef = CONDITIONS.find((x) => x.id === $('cond').value);
    const doBeep = $('tBeep').checked, doRaw = $('tRaw').checked;
    const gait = new Gait.GaitDetector();
    const steps = [];       // 見つけた着地の時刻
    const raw = [];         // 加速度 {t, ax, ay, az, lp}
    const recent = [];      // グラフ用（直近4秒の {t, lp}）
    let samples = 0, firstSample = null, lastSample = null;
    let walker = null, accel = null, simTrue = 0;
    let active = true, endT = null;
    const t0 = performance.now();
    const startedAt = new Date().toISOString();

    function onSample(t, ax, ay, az) {
      if (!active) return;
      samples++;
      if (firstSample === null) firstSample = t;
      lastSample = t;
      const ev = gait.push(t, ax, ay, az);
      recent.push({ t: t, lp: gait.lp });
      while (recent.length && t - recent[0].t > 4000) recent.shift();
      if (doRaw && raw.length < RAW_MAX) raw.push({ t: t, ax: ax, ay: ay, az: az, lp: gait.lp });
      if (ev) {
        steps.push(ev.t);
        if (doBeep) beep(o.ctx);
      }
    }
    function onMotion(e) {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null) return;
      onSample(performance.now(), a.x, a.y, a.z);
    }

    const intervals = () => {
      const iv = [];
      for (let i = 1; i < steps.length; i++) iv.push(steps[i] - steps[i - 1]);
      return iv.filter((x) => x > 250 && x < 1500);
    };

    const run = {
      gait: gait, logic: { phase: 'run', steps: steps },
      questions: doBeep ? [Q_COUNT, Q_BEEP, Q_BEEP_LATE] : [Q_COUNT],
      t0: () => t0,
      active: () => active,
      update: () => {},
      // スペースキー：にせの加速度に着地を1つ足す（山が立ち上がるよう少し先の時刻に）
      step: (t) => { if (accel) { accel.addStep(t + 120); simTrue++; } },
      finish: () => {
        if (!active) return;
        active = false;
        endT = performance.now();
        run.logic.phase = 'survey';
        o.onEnd();
      },
      onDoubleTap: () => { run.finish(); return true; },
      onKey: (k) => { if (k === 'e' || k === 'E') { run.finish(); return true; } return false; },
      stop: () => {
        root.removeEventListener('devicemotion', onMotion);
        if (walker) walker.stop();
        if (accel) accel.stop();
        walker = null; accel = null;
      },
      render: (now) => render(now),
      record: (ans) => {
        const iv = intervals();
        const med = Gait.median(iv);
        const mean = iv.length ? iv.reduce((a, b) => a + b, 0) / iv.length : NaN;
        const sd = iv.length > 1 ? Math.sqrt(iv.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (iv.length - 1)) : NaN;
        const manual = ans && typeof ans.manualCount === 'number' ? ans.manualCount : NaN;
        return {
          condId: condDef.id, condLabel: condDef.label, startedAt: startedAt,
          durationSec: ((endT || performance.now()) - t0) / 1000,
          stepCount: steps.length,
          countErrPct: manual > 0 ? (steps.length - manual) / manual * 100 : '',
          cadenceMedian: isFinite(med) ? 60000 / med : NaN,
          intervalCvPct: mean > 0 ? sd / mean * 100 : NaN,
          sampleHz: lastSample > firstSample ? (samples - 1) / ((lastSample - firstSample) / 1000) : NaN,
          simTrueSteps: o.sim ? simTrue : '',
          beep: doBeep ? 1 : 0,
        };
      },
      logRows: () => {
        const rows = [];
        for (let i = 0; i < steps.length; i++) {
          const iv = i ? steps[i] - steps[i - 1] : '';
          rows.push({ type: 'step', t: steps[i] - t0, interval: iv, cadence: iv ? 60000 / iv : '' });
        }
        for (const r of raw) rows.push({ type: 'acc', t: r.t - t0, ax: r.ax, ay: r.ay, az: r.az, lp: r.lp });
        rows.sort((a, b) => a.t - b.t);
        return rows;
      },
    };

    function render(now) {
      UI.phase(active ? '歩いてください（終わったら「終える」）' : '終了');
      UI.setStat('sEl', UI.fmtTime(now - t0));
      UI.setStat('tSteps', steps.length);
      const cad = gait.cadence(now);
      UI.setStat('tCad', cad ? UI.f1(cad) : '—');
      const iv = steps.length > 1 ? Math.round(steps[steps.length - 1] - steps[steps.length - 2]) : null;
      UI.setStat('tIv', iv ? iv + 'ms' : '—');
      const hz = lastSample > firstSample ? (samples - 1) / ((lastSample - firstSample) / 1000) : NaN;
      UI.setStat('tHz', isFinite(hz) ? Math.round(hz) + ' 回/秒' : 'センサー待ち');
      UI.setStat('tRawN', doRaw ? raw.length : '（記録しない）');
      draw(now);
    }

    // 直近4秒のなめらかにした加速度（灰色の線）と、見つけた着地（黒の縦線）
    function draw(now) {
      const cv = $('tl');
      const g = cv.getContext('2d');
      const W = cv.width, H = cv.height, span = 4000;
      const x = (t) => W - (now - t) / span * W;
      g.clearRect(0, 0, W, H);
      let mx = 1;
      for (const r of recent) mx = Math.max(mx, Math.abs(r.lp));
      const y = (v) => H / 2 - v / mx * (H / 2 - 8);
      g.strokeStyle = '#eee'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
      g.strokeStyle = '#2f6fd6'; g.lineWidth = 2;
      g.beginPath();
      recent.forEach((r, i) => { if (i) g.lineTo(x(r.t), y(r.lp)); else g.moveTo(x(r.t), y(r.lp)); });
      g.stroke();
      g.strokeStyle = '#1d1d1f'; g.lineWidth = 3;
      for (const t of steps) {
        if (now - t > span) continue;
        g.beginPath(); g.moveTo(x(t), 6); g.lineTo(x(t), H - 6); g.stroke();
      }
    }

    if (o.sim) {
      accel = new Sim.SimAccel({ onSample: onSample, getUpcoming: () => (walker && walker.running ? walker.next : null) });
      if ($('autoWalk').checked) {
        walker = new Sim.SimWalker({
          cadence: +$('simCad').value || 110, follow: 0,
          onStep: (t) => { accel.addStep(t); simTrue++; },
        });
        walker.start();
      }
      accel.start();
    } else {
      root.addEventListener('devicemotion', onMotion);
    }
    return run;
  }

  root.WSModes = root.WSModes || {};
  root.WSModes.T = {
    id: 'T', filePrefix: 'walkCheck',
    sub: '測定の確認 — 歩数・歩調が正しく測れているかを確かめる',
    startHint: 'スマホを実験と同じ場所（ポケット・腕バンドなど）に入れ、有線イヤホンをつけて歩いてください。着地を見つけるたびに「ピッ」と鳴ります。心の中で歩数を数え、決めた歩数（例：100歩）で止まって、画面を2回タップするか「終える」を押します。最後に自分で数えた歩数を入れると、見つけた歩数との差が出ます。',
    simHint: 'にせの加速度で歩く（本物と同じ着地の見つけ方を通る）。スペースキー＝着地、E＝終える',
    lockText: '歩きながら歩数を数えてください',
    lockHint: '2回タップ：終える',
    finishText: '終える（E）',
    conditions: CONDITIONS, defaultCond: 'pocket', questions: [Q_COUNT], trialCols: TRIAL_COLS, logCols: LOG_COLS,
    stats: [['sEl', '経過'], ['tSteps', '見つけた歩数'], ['tCad', '歩調（歩/分）'], ['tIv', '直近の間隔'], ['tHz', '加速度の速さ'], ['tRawN', '記録した加速度']],
    init: (ui) => { UI = ui; },
    start: start,
    onRunShown: () => {
      $('runTimeline').classList.remove('hidden');
      $('tlLegend').innerHTML = '<i style="background:#2f6fd6"></i>なめらかにした加速度<i style="background:#1d1d1f"></i>見つけた着地（直近4秒）';
    },
    doneStats: (rec, f) => [
      ['見つけた歩数', rec.stepCount],
      ['自分で数えた歩数', typeof rec.manualCount === 'number' ? rec.manualCount : '—'],
      ['歩数の差', rec.countErrPct !== '' ? (rec.countErrPct > 0 ? '+' : '') + f.f1(rec.countErrPct) + '%' : '—'],
      ['歩調（中央値）', f.f1(rec.cadenceMedian) + ' 歩/分'],
      ['間隔のばらつき', f.f1(rec.intervalCvPct) + '%'],
      ['加速度の速さ', f.f1(rec.sampleHz) + ' 回/秒'],
    ],
  };
})(this);
