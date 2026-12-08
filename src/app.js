// app.js — 画面、センサー、音、記録をつなぐ（研究案Aのモード）
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const FAST = params.get('fast') === '1';

  const CONDITIONS = [
    { id: 'up1', label: '上げる・ゆっくり（1%/分）', cond: { kind: 'ramp', dir: 1, rate: 1 } },
    { id: 'up2', label: '上げる・ふつう（2%/分）', cond: { kind: 'ramp', dir: 1, rate: 2 } },
    { id: 'up4', label: '上げる・速い（4%/分）', cond: { kind: 'ramp', dir: 1, rate: 4 } },
    { id: 'dn1', label: '下げる・ゆっくり（1%/分）', cond: { kind: 'ramp', dir: -1, rate: 1 } },
    { id: 'dn2', label: '下げる・ふつう（2%/分）', cond: { kind: 'ramp', dir: -1, rate: 2 } },
    { id: 'dn4', label: '下げる・速い（4%/分）', cond: { kind: 'ramp', dir: -1, rate: 4 } },
    { id: 'stepUp', label: '段差で上げる（+5%）', cond: { kind: 'step', dir: 1, stepSize: 5 } },
    { id: 'stepDn', label: '段差で下げる（−5%）', cond: { kind: 'step', dir: -1, stepSize: 5 } },
    { id: 'none', label: 'ダミー（変えない）', cond: { kind: 'none', dir: 1 } },
  ];

  const QUESTIONS = [
    { id: 'q1', text: '1. テンポは途中で変わったと思いますか', opts: ['はい', 'いいえ', 'わからない'] },
    { id: 'q1dir', text: '　→ どちらに変わりましたか', opts: ['上がった', '下がった'], showIf: (a) => a.q1 === 'はい' },
    { id: 'q2', text: '2. 自分のペースで歩けていた', likert: true },
    { id: 'q3', text: '3. 音楽に歩かされている感じがした', likert: true },
    { id: 'q4', text: '4. 歩くのが気持ちよかった', likert: true },
    { id: 'q5', text: '5. 疲れた', likert: true },
  ];

  const TRIAL_COLS = ['participant', 'trial', 'condId', 'condLabel', 'pattern', 'startedAt', 'kind', 'dir', 'rate', 'max', 'stepSize',
    'calibCadence', 'baseBpm', 'holdTempo', 'holdCadence', 'tempoChangePct', 'cadenceChangePct', 'followRatio',
    'syncR', 'syncOffsetMs', 'holdR', 'holdOffsetMs', 'noticeCount', 'firstNoticeSec', 'firstNoticePhase', 'firstNoticePct',
    'q1', 'q1dir', 'q2', 'q3', 'q4', 'q5', 'durationSec', 'stepLagMs', 'outLagMs', 'sim', 'fast'];
  const LOG_COLS = ['participant', 'trial', 'type', 't', 'phase', 'cadence', 'bpm', 'offsetMs', 'changePct', 'source'];

  const S = {
    ctx: null, engine: null, gait: null, mode: null, walker: null,
    tick: null, wakeLock: null, audioEl: null, sim: false, overrides: {},
    answers: {}, memData: null, lastRecord: null,
  };

  // ---------- 保存 ----------
  function loadData() { return S.memData || (S.memData = Log.Store.load()); }
  function saveData() { return Log.Store.save(S.memData); }
  function nextTrialNo(pid) {
    return loadData().trials.filter((t) => t.participant === pid).length + 1;
  }

  // ---------- 音 ----------
  function ensureAudio() {
    if (!S.ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      S.ctx = new AC({ latencyHint: 'interactive' });
    }
    if (S.ctx.state !== 'running') S.ctx.resume();
    return S.ctx;
  }

  function silentWavUrl() {
    const sr = 8000, n = sr; // 1秒
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  // イヤホンの再生／一時停止ボタンを「気づいた」に使うため、無音の audio を再生してメディア操作を受け取る
  function setupMediaSession() {
    try {
      if (!S.audioEl) { S.audioEl = new Audio(silentWavUrl()); S.audioEl.loop = true; }
      const p = S.audioEl.play(); if (p && p.catch) p.catch(() => {});
      if ('mediaSession' in navigator) {
        if (root.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: 'walk-sound', artist: '研究案A' });
        for (const act of ['play', 'pause', 'nexttrack', 'previoustrack']) {
          try {
            navigator.mediaSession.setActionHandler(act, () => {
              notice('earphone:' + act);
              if (S.audioEl && S.audioEl.paused) S.audioEl.play().catch(() => {});
            });
          } catch (e) { /* 対応していない操作は無視 */ }
        }
      }
    } catch (e) { /* メディア操作が使えなくても画面タップで記録できる */ }
  }

  function stopMediaSession() {
    try { if (S.audioEl) S.audioEl.pause(); } catch (e) { /* なにもしない */ }
  }

  async function requestWakeLock() {
    try { if (navigator.wakeLock) S.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { S.wakeLock = null; }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.mode && ['calib', 'sync', 'ramp', 'hold'].includes(S.mode.phase)) requestWakeLock();
  });

  // ---------- 画面の切り替え ----------
  function show(id) {
    for (const s of ['setup', 'run', 'survey', 'done']) $(s).classList.toggle('hidden', s !== id);
    root.scrollTo(0, 0);
  }

  function fillSetup() {
    $('fastBanner').classList.toggle('hidden', !FAST);
    const sel = $('cond');
    if (!sel.options.length) {
      for (const c of CONDITIONS) sel.add(new Option(c.label, c.id));
      sel.value = 'up2';
      Beat.PATTERNS.forEach((p, i) => $('pattern').add(new Option(p.name, String(i))));
    }
    const hasMotion = typeof root.DeviceMotionEvent !== 'undefined' && ('ontouchstart' in root || navigator.maxTouchPoints > 0);
    if (params.get('sim') === '1' || !hasMotion) $('simMode').checked = true;
    $('simOpts').classList.toggle('hidden', !$('simMode').checked);
    $('trialNo').textContent = nextTrialNo($('pid').value.trim() || 'P01');
    $('setupMsg').classList.add('hidden');
  }

  function setupMsg(t) { $('setupMsg').textContent = t; $('setupMsg').classList.remove('hidden'); }

  function buildConfig() {
    const c = CONDITIONS.find((x) => x.id === $('cond').value);
    const cond = Object.assign({}, c.cond);
    if (cond.kind === 'ramp') cond.max = +$('max').value || 10;
    const cfg = { cond: cond, stepLagMs: +$('lag').value || 0 };
    if (FAST) {
      Object.assign(cfg, { calibMs: 3000, syncMs: 6000, rampMaxMs: 18000, holdMs: 6000, baseWindowMs: 4000 });
      if (cond.kind === 'ramp') cond.rate *= 10;
    }
    const o = S.overrides || {};
    Object.assign(cfg, o);
    if (o.cond) cfg.cond = Object.assign({}, cond, o.cond);
    return { cfg: cfg, condDef: c };
  }

  // ---------- 試行 ----------
  async function start() {
    const pid = $('pid').value.trim();
    if (!pid) { setupMsg('参加者IDを入れてください'); return; }
    S.sim = $('simMode').checked;
    // 音は必ずボタンを押した直後に用意する（iPhone の制約）
    const ctx = ensureAudio();
    setupMediaSession();

    if (!S.sim) {
      if (typeof root.DeviceMotionEvent === 'undefined') { setupMsg('この端末では加速度センサーが使えません。シミュレーターにしてください。'); return; }
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        try {
          const r = await DeviceMotionEvent.requestPermission();
          if (r !== 'granted') { setupMsg('モーションセンサーの使用が許可されませんでした。設定 → Safari → モーションと画面の向き を確認してください。'); return; }
        } catch (e) { setupMsg('センサーの許可を求められませんでした：' + e.message); return; }
      }
    }
    requestWakeLock();

    const built = buildConfig();
    S.condDef = built.condDef;
    S.pid = pid;
    S.trial = nextTrialNo(pid);
    S.gait = new Gait.GaitDetector();
    S.engine = new Beat.BeatEngine(ctx, {
      pattern: +$('pattern').value, volume: +$('vol').value, kickLevel: +$('kick').value, extraLatencyMs: +$('outLag').value || 0,
    });
    S.mode = new ModeA.ModeA(built.cfg, { gait: S.gait, engine: S.engine, onPhase: onPhase });
    S.answers = {};
    S.mode.start(performance.now());

    if (S.sim) {
      if ($('autoWalk').checked) {
        S.walker = new Sim.SimWalker({
          cadence: +$('simCad').value || 110,
          follow: +$('simFollow').value,
          onStep: (t) => step(t),
          getMusic: () => (S.engine && S.engine.running ? { bpm: S.mode.bpm, beats: S.engine.recent } : null),
        });
        S.walker.start();
      }
    } else {
      root.addEventListener('devicemotion', onMotion);
    }

    show('run');
    if (!S.sim) showLock(true);
    S.tick = setInterval(() => { if (S.mode) { S.mode.update(performance.now()); renderRun(); } }, 100);
    renderRun();
  }

  function step(t) {
    if (!S.mode) return;
    if (S.sim) S.gait.addStep(t);
    S.mode.onStep(t);
  }

  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const ev = S.gait.push(performance.now(), a.x, a.y, a.z);
    if (ev && S.mode) S.mode.onStep(ev.t);
  }

  function notice(source) {
    if (!S.mode) return;
    if (S.mode.notice(performance.now(), source)) {
      const l = $('lock');
      l.classList.add('flash');
      setTimeout(() => l.classList.remove('flash'), 250);
      renderRun();
    }
  }

  function stopSensors() {
    root.removeEventListener('devicemotion', onMotion);
    if (S.walker) S.walker.stop();
    S.walker = null;
    if (S.tick) clearInterval(S.tick);
    S.tick = null;
    if (S.engine) S.engine.stop();
    stopMediaSession();
  }

  function onPhase(p) {
    if (p === 'survey') {
      stopSensors();
      showLock(false);
      buildSurvey();
      show('survey');
    }
    renderRun();
  }

  function fmtTime(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  const f1 = (x) => (isFinite(x) && x !== '' ? (Math.round(x * 10) / 10).toFixed(1) : '—');

  function renderRun() {
    const m = S.mode;
    if (!m) return;
    const now = performance.now();
    const label = { calib: '無音で歩調を測定中', sync: '同期（歩調に合わせる）', ramp: 'ランプ（テンポを変えている）', hold: '維持', survey: 'アンケートへ' }[m.phase] || m.phase;
    $('runPhase').textContent = label;
    $('sEl').textContent = fmtTime(now - m.t0);
    const cad = S.gait.cadence(now);
    $('sCad').textContent = cad ? f1(cad) : '—';
    $('sBpm').textContent = m.phase === 'calib' ? '（無音）' : f1(m.bpm);
    $('sChg').textContent = isFinite(m.base) ? (m.bpm >= m.base ? '+' : '') + f1((m.bpm / m.base - 1) * 100) + '%' : '—';
    const lastStep = m.steps.length ? m.steps[m.steps.length - 1].t : null;
    const bts = S.engine ? S.engine.recent : [];
    $('sOff').textContent = lastStep !== null && bts.length && m.phase !== 'calib' ? Math.round(TempoMath.nearestOffset(lastStep, bts)) + 'ms' : '—';
    $('sNot').textContent = m.notices.length;
    $('lockTime').textContent = fmtTime(now - m.t0);
  }

  // ---------- ロック表示 ----------
  function showLock(on) { $('lock').classList.toggle('hidden', !on); }

  (function setupLock() {
    const el = $('lock');
    let downAt = 0, lastTap = 0, holdTimer = null;
    const bar = () => $('lockBar');
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      downAt = performance.now();
      bar().style.transition = 'width 2s linear';
      bar().style.width = '100%';
      holdTimer = setTimeout(() => { showLock(false); resetBar(); }, 2000);
    });
    const resetBar = () => { bar().style.transition = 'none'; bar().style.width = '0'; };
    const up = (e) => {
      e.preventDefault();
      clearTimeout(holdTimer);
      resetBar();
      const now = performance.now();
      if (now - downAt < 400) {
        if (now - lastTap < 400) { notice('doubletap'); lastTap = 0; } else lastTap = now;
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  })();

  // ---------- アンケート ----------
  function buildSurvey() {
    const box = $('qs');
    box.innerHTML = '';
    for (const q of QUESTIONS) {
      const d = document.createElement('div');
      d.className = 'q';
      d.dataset.q = q.id;
      const p = document.createElement('p');
      p.textContent = q.text;
      d.appendChild(p);
      const opts = document.createElement('div');
      opts.className = 'opts';
      const values = q.likert ? [1, 2, 3, 4, 5, 6, 7] : q.opts;
      for (const v of values) {
        const b = document.createElement('button');
        b.textContent = v;
        b.dataset.v = v;
        b.addEventListener('click', () => {
          S.answers[q.id] = q.likert ? +v : v;
          if (q.id === 'q1' && v !== 'はい') delete S.answers.q1dir;
          refreshSurvey();
        });
        opts.appendChild(b);
      }
      d.appendChild(opts);
      if (q.likert) {
        const sc = document.createElement('div');
        sc.className = 'scale';
        sc.innerHTML = '<span>まったくそう思わない</span><span>とてもそう思う</span>';
        d.appendChild(sc);
      }
      box.appendChild(d);
    }
    refreshSurvey();
  }

  function refreshSurvey() {
    let ok = true;
    for (const q of QUESTIONS) {
      const d = document.querySelector(`.q[data-q="${q.id}"]`);
      const visible = !q.showIf || q.showIf(S.answers);
      d.classList.toggle('hidden', !visible);
      for (const b of d.querySelectorAll('button')) b.classList.toggle('sel', String(S.answers[q.id]) === b.dataset.v);
      if (visible && S.answers[q.id] === undefined) ok = false;
    }
    $('submit').disabled = !ok;
  }

  function submit() {
    const m = S.mode;
    const sum = m.summary();
    const rec = Object.assign({
      participant: S.pid, trial: S.trial, condId: S.condDef.id, condLabel: S.condDef.label,
      pattern: Beat.PATTERNS[+$('pattern').value].name, outLagMs: +$('outLag').value || 0, sim: S.sim ? 1 : 0, fast: FAST ? 1 : 0,
    }, sum, S.answers);
    const data = loadData();
    data.trials.push(rec);
    for (const r of m.logRows()) data.logs.push(Object.assign({ participant: S.pid, trial: S.trial }, r));
    const saved = saveData();
    S.lastRecord = rec;
    S.mode = null;
    renderDone(rec, saved);
    show('done');
  }

  function renderDone(rec, saved) {
    $('doneSub').textContent = `${rec.participant} の試行 ${rec.trial}（${rec.condLabel}）`;
    const items = [
      ['基準テンポ', f1(rec.baseBpm) + ' BPM'],
      ['維持のテンポの変化', f1(rec.tempoChangePct) + '%'],
      ['維持の歩調の変化', f1(rec.cadenceChangePct) + '%'],
      ['ついてきた割合', isFinite(rec.followRatio) ? (Math.round(rec.followRatio * 100) / 100).toFixed(2) : '—'],
      ['同期の揃い具合 R', isFinite(rec.syncR) ? rec.syncR.toFixed(2) : '—'],
      ['気づいた（最初）', rec.noticeCount ? f1(rec.firstNoticePct) + '% の時点' : 'なし'],
    ];
    $('doneStats').innerHTML = items.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('');
    const d = loadData();
    $('storeInfo').textContent = `この端末に ${d.trials.length} 試行・${d.logs.length} 行のログがあります。` + (saved ? '' : '（ブラウザに保存できませんでした。閉じる前に CSV を書き出してください）');
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  // ---------- ボタン ----------
  let clearArmed = false, abortArmed = false;
  function bind() {
    $('simMode').addEventListener('change', () => $('simOpts').classList.toggle('hidden', !$('simMode').checked));
    $('pid').addEventListener('input', () => { $('trialNo').textContent = nextTrialNo($('pid').value.trim()); });
    $('start').addEventListener('click', start);
    $('preview').addEventListener('click', () => {
      const ctx = ensureAudio();
      const e = new Beat.BeatEngine(ctx, { pattern: +$('pattern').value, volume: +$('vol').value, kickLevel: +$('kick').value });
      e.getNextBeat = (t) => t + 60000 / 110;
      e.start(performance.now() + 100);
      setTimeout(() => e.stop(), 5000);
    });
    $('noticeBtn').addEventListener('click', () => notice('button'));
    $('lockBtn').addEventListener('click', () => showLock(true));
    $('abortBtn').addEventListener('click', () => {
      if (!abortArmed) { abortArmed = true; $('abortBtn').textContent = 'もう一度押すと中止（保存しない）'; setTimeout(() => { abortArmed = false; $('abortBtn').textContent = '中止'; }, 3000); return; }
      abortArmed = false; $('abortBtn').textContent = '中止';
      stopSensors(); S.mode = null; showLock(false); fillSetup(); show('setup');
    });
    $('submit').addEventListener('click', submit);
    $('nextBtn').addEventListener('click', () => { fillSetup(); show('setup'); });
    $('expTrials').addEventListener('click', () => Log.exportCSV(`walkA_trials_${stamp()}.csv`, Log.toCSV(loadData().trials, TRIAL_COLS)));
    $('expLogs').addEventListener('click', () => Log.exportCSV(`walkA_logs_${stamp()}.csv`, Log.toCSV(loadData().logs, LOG_COLS)));
    $('clearBtn').addEventListener('click', () => {
      if (!clearArmed) { clearArmed = true; $('clearBtn').textContent = 'もう一度押すと全部消えます（元に戻せません）'; setTimeout(() => { clearArmed = false; $('clearBtn').textContent = '記録を全部消す'; }, 4000); return; }
      clearArmed = false; $('clearBtn').textContent = '記録を全部消す';
      Log.Store.clear(); S.memData = null; renderDone(S.lastRecord || { participant: '', trial: '', condLabel: '' }, true);
    });
    document.addEventListener('keydown', (e) => {
      if (!S.mode || !S.sim) return;
      if (e.code === 'Space') { e.preventDefault(); step(performance.now()); }
      if (e.key === 'n' || e.key === 'N') notice('key');
    });
  }

  bind();
  fillSetup();

  // テスト用のフック
  root.__ws = {
    get mode() { return S.mode; },
    get engine() { return S.engine; },
    get last() { return S.lastRecord; },
    data: () => loadData(),
    setConfig: (o) => { S.overrides = o || {}; },
    trialCSV: () => Log.toCSV(loadData().trials, TRIAL_COLS),
    logCSV: () => Log.toCSV(loadData().logs, LOG_COLS),
  };
})(this);
