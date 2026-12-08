// appD.js — 研究案D「足音を変えると階段はラクに感じるか」の画面（進行そのものは modeD.js）
(function (root) {
  'use strict';
  let UI = null;
  const $ = (id) => document.getElementById(id);
  let voice = null; // StepVoice（AudioContext ごとに1つ）

  const CONDITIONS = [
    { id: 'none', label: '① 音なし', tone: 'normal', silent: true, offset: 0 },
    { id: 'normal', label: '② ふつう（0ms）', tone: 'normal', offset: 0 },
    { id: 'light', label: '③ 軽い（0ms）', tone: 'light', offset: 0 },
    { id: 'heavy', label: '④ 重い（0ms）', tone: 'heavy', offset: 0 },
    { id: 'lightEarly', label: '⑤ 軽い＋早い', tone: 'light', offset: 'early' },
    { id: 'normalLate', label: '（比較用）ふつう＋遅い（+100ms）', tone: 'normal', offset: 100 },
  ];

  const QUESTIONS = [
    { id: 'borg', text: '1. いまのきつさ（ボルグの尺度）', values: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], left: '6：まったくきつくない', right: '20：もう限界' },
    { id: 'weight', text: '2. いまの体の重さの感じ', slider: true, left: 'とても軽い', right: 'とても重い' },
    { id: 'q3', text: '3. 足音が自分の足音に聞こえた', likert: true },
    { id: 'q4', text: '4. 足音が自分の動きと合っていた', likert: true },
    { id: 'q5', text: '5. 上るのが楽しかった', likert: true },
    { id: 'q6', text: '6. もう1回上れそう', likert: true },
    { id: 'q7', text: '7. ふだんも階段を使いたくなった', likert: true },
  ];

  const TRIAL_COLS = ['participant', 'trial', 'condId', 'condLabel', 'tone', 'silent', 'offsetMs', 'db', 'soundSource', 'startedAt',
    'calibCadence', 'climbSec', 'stepCount', 'cadenceMean', 'predErrMean', 'predErrAbsMean', 'predErrSd', 'soundOffsetMean',
    'fallbackCount', 'missedCount', 'endBy', 'durationSec',
    'borg', 'weight', 'q3', 'q4', 'q5', 'q6', 'q7', 'latencyMs', 'stepLagMs', 'sim', 'fast'];
  const LOG_COLS = ['type', 't', 'phase', 'detectT', 'soundT', 'soundOffsetMs', 'predErrMs', 'cadence', 'fallback', 'text'];

  const PHASE_TEXT = { calib: 'その場で足踏み（歩調を測定中）', climb: '上っています', survey: '上り終えた' };

  function getVoice(ctx) {
    if (!voice || voice.ctx !== ctx) {
      voice = new StepSound.StepVoice(ctx);
      voice.loading = voice.load(root.WS_STEP_SOUNDS || []).then(soundInfo);
    }
    voice.db = +$('dDb').value || 0;
    voice.volume = +$('dVol').value;
    return voice;
  }

  function soundInfo() {
    const n = (root.WS_STEP_SOUNDS || []).length;
    $('dSoundInfo').textContent = voice && voice.source === 'recorded'
      ? `録音した足音（assets/steps/ の ${voice.buffers.length} 個）`
      : (n ? 'assets/steps/ の音を読めなかったので、合成した仮の足音' : '合成した仮の足音（assets/steps/ に WAV を置くとそちらを使う）');
  }

  // 上り始めの合図：ピッ・ピッ
  function cue(ctx) {
    const t = ctx.currentTime + 0.02;
    [0, 0.25].forEach((d) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 1000;
      g.gain.setValueAtTime(0.4, t + d);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.15);
      o.connect(g); g.connect(ctx.destination);
      o.start(t + d); o.stop(t + d + 0.16);
    });
  }

  function tryTone(tone) {
    const ctx = UI.ensureAudio();
    const v = getVoice(ctx);
    v.loading.then(() => { for (let i = 0; i < 4; i++) v.play(ctx.currentTime + 0.1 + i * 0.55, tone); });
  }

  async function start(o) {
    const condDef = CONDITIONS.find((x) => x.id === $('cond').value);
    const offsetMs = condDef.offset === 'early' ? (+$('dEarly').value || 0) : condDef.offset;
    const cfg = {
      tone: condDef.tone, silent: !!condDef.silent, offsetMs: offsetMs,
      latencyMs: +$('outLag').value || 0, stepLagMs: +$('lag').value || 0,
      calibMs: (+$('dCalibSec').value || 10) * 1000,
    };
    if (UI.FAST) Object.assign(cfg, { calibMs: 3000, autoEndMs: 2000 });
    Object.assign(cfg, o.overrides || {});
    const ctx = o.ctx;
    const v = getVoice(ctx);
    await v.loading;
    const gait = new Gait.GaitDetector();
    let walker = null, timer = null;
    const run = {
      gait: gait, logic: null,
      t0: () => run.logic.t0,
      active: () => !!run.logic && run.logic.active(),
      update: (now) => run.logic.update(now),
      step: (t) => { if (o.sim) gait.addStep(t); run.logic.onStep(t, performance.now()); },
      finish: (by) => run.logic.finish(performance.now(), by),
      onDoubleTap: () => { if (!run.active()) return false; run.finish('doubletap'); return true; },
      onKey: (k) => { if (k === 'e' || k === 'E') { run.finish('key'); return true; } return false; },
      stop: () => {
        root.removeEventListener('devicemotion', onMotion);
        if (walker) walker.stop();
        if (timer) clearInterval(timer);
        walker = null; timer = null;
      },
      render: (now) => render(run, now),
      record: () => Object.assign({ condId: condDef.id, condLabel: condDef.label, db: v.db, soundSource: v.source === 'recorded' ? '録音' : '合成' }, run.logic.summary()),
      logRows: () => run.logic.logRows(),
    };
    function onMotion(e) {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null) return;
      const now = performance.now();
      const ev = gait.push(now, a.x, a.y, a.z);
      if (ev) run.logic.onStep(ev.t, now);
    }
    run.logic = new ModeD.ModeD(cfg, {
      gait: gait,
      // 予約した音：鳴らし始める時刻（performance.now）を AudioContext の時刻に直して予約する
      play: (s) => v.play(StepSound.perfToCtx(ctx, s.start), cfg.tone),
      cue: () => cue(ctx),
      onPhase: (p) => { if (p === 'survey') o.onEnd(); },
    });
    run.logic.start(performance.now());
    // 予約は鳴らす少し前に行うので、画面の更新（100ms）より細かく回す
    timer = setInterval(() => { if (run.active()) run.logic.update(performance.now()); }, 20);
    if (o.sim) {
      if ($('autoWalk').checked) {
        let climbed = 0;
        const total = +$('simSteps').value || 40;
        walker = new Sim.SimWalker({
          cadence: +$('simCad').value || 100, follow: 0,
          onStep: (t) => {
            if (run.logic.phase === 'climb' && ++climbed > total) { walker.stop(); return; } // 上り終えて止まる
            run.step(t);
          },
        });
        walker.start();
      }
    } else {
      root.addEventListener('devicemotion', onMotion);
    }
    return run;
  }

  function render(run, now) {
    const m = run.logic;
    UI.phase(PHASE_TEXT[m.phase] || m.phase);
    const st = m.sch.steps;
    const pe = st.filter((s) => !s.fallback && isFinite(s.predErr)).slice(-8).map((s) => Math.abs(s.predErr));
    UI.setStat('sEl', UI.fmtTime(now - m.t0));
    const cad = run.gait.cadence(now);
    UI.setStat('sCad', cad ? UI.f1(cad) : '—');
    UI.setStat('sSteps', m.phase === 'calib' ? `（足踏み ${m.calibSteps.length}）` : st.length);
    UI.setStat('sErr', pe.length ? Math.round(pe.reduce((a, b) => a + b, 0) / pe.length) + 'ms' : '—');
    UI.setStat('sOffD', m.cfg.silent ? '（音なし）' : (m.cfg.offsetMs > 0 ? '+' : '') + m.cfg.offsetMs + 'ms');
    UI.setStat('sFb', st.filter((s) => s.fallback).length);
    drawTimeline(m, now);
  }

  // 直近4秒の着地（黒・長い線）と鳴らした足音（青・短い線）
  function drawTimeline(m, now) {
    const cv = $('tl');
    const g = cv.getContext('2d');
    const W = cv.width, H = cv.height, span = 4000;
    const x = (t) => W - (now - t) / span * W;
    g.clearRect(0, 0, W, H);
    g.strokeStyle = '#eee'; g.lineWidth = 1;
    for (let s = 0; s <= 4; s++) { const xx = W - s * W / 4; g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, H); g.stroke(); }
    g.lineWidth = 3;
    g.strokeStyle = '#1d1d1f';
    for (const t of m.calibSteps.concat(m.sch.steps.map((s) => s.real))) {
      if (now - t > span || t > now) continue;
      g.beginPath(); g.moveTo(x(t), 10); g.lineTo(x(t), H - 10); g.stroke();
    }
    if (m.cfg.silent) return;
    g.strokeStyle = '#2f6fd6';
    for (const s of m.sch.sounds) {
      if (s.missed || s.skipped || now - s.target > span || s.target > now) continue;
      g.beginPath(); g.moveTo(x(s.target), H / 2 - 20); g.lineTo(x(s.target), H / 2 + 20); g.stroke();
    }
  }

  function init(ui) {
    UI = ui;
    soundInfo();
    $('dTryNormal').addEventListener('click', () => tryTone('normal'));
    $('dTryLight').addEventListener('click', () => tryTone('light'));
    $('dTryHeavy').addEventListener('click', () => tryTone('heavy'));
    root.WSModes.D.onSetup = () => { $('runTimeline').classList.add('hidden'); if ($('simCad').value === '110') $('simCad').value = '100'; };
  }

  root.WSModes = root.WSModes || {};
  root.WSModes.D = {
    id: 'D', filePrefix: 'walkD',
    sub: '研究案D：足音を変えると階段はラクに感じるか — 試行の設定',
    startHint: 'スマホを腕バンドに入れ、有線イヤホンをつけてください。はじめると、まず階段の下でその場で足踏みします（音なし）。「ピッ・ピッ」の合図で上り始めてください。上り終えて立ち止まると自動で終わります（画面を2回タップでも終わります）。上りだけ、手すりを使ってよい、走らない。',
    simHint: 'スペースキー＝着地、E＝上り終えた',
    lockText: '合図で上り始めてください',
    lockHint: '2回タップ：上り終えた',
    finishText: '上り終えた（E）',
    conditions: CONDITIONS, defaultCond: 'normal', questions: QUESTIONS, trialCols: TRIAL_COLS, logCols: LOG_COLS,
    stats: [['sEl', '経過'], ['sCad', '歩調（歩/分）'], ['sSteps', '上った歩数'], ['sErr', '予測の外れ（直近）'], ['sOffD', 'ずらし量'], ['sFb', 'すぐ鳴らした回数']],
    init: init, start: start,
    onRunShown: () => $('runTimeline').classList.remove('hidden'),
    doneStats: (rec, f) => [
      ['上るのにかかった時間', f.f1(rec.climbSec) + ' 秒'],
      ['平均の歩調', f.f1(rec.cadenceMean) + ' 歩/分'],
      ['予測の外れ（平均）', f.f1(rec.predErrMean) + ' ms'],
      ['予測の外れ（絶対値の平均）', f.f1(rec.predErrAbsMean) + ' ms'],
      ['着地と足音の差（平均）', rec.silent ? '（音なし）' : f.f1(rec.soundOffsetMean) + ' ms'],
      ['すぐ鳴らした回数', rec.fallbackCount],
    ],
  };
})(this);
