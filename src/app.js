// app.js — 画面の共通部分（モードの切り替え、センサーの許可、ロック表示、アンケート、記録の書き出し）
// 研究案ごとの画面は appA.js・appC.js・appD.js（window.WSModes に登録される）。
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const FAST = params.get('fast') === '1';
  const MODES = root.WSModes;
  const MODE_KEY = 'walksound.mode';

  const S = {
    modeId: 'A', ctx: null, run: null, tick: null, wakeLock: null, audioEl: null, sim: false,
    overrides: {}, answers: {}, memData: null, lastRecord: null, mediaHandler: null,
  };
  const ctrl = () => MODES[S.modeId];

  // ---------- 保存 ----------
  // 記録は1つの場所に全モード分を入れ、行ごとに mode を持たせる（古い記録は mode がないので A とみなす）
  function loadData() { return S.memData || (S.memData = Log.Store.load()); }
  function saveData() { return Log.Store.save(S.memData); }
  const modeOf = (r) => r.mode || 'A';
  function trialsOf(mode) { return loadData().trials.filter((t) => modeOf(t) === mode); }
  function logsOf(mode) { return loadData().logs.filter((t) => modeOf(t) === mode); }
  function nextTrialNo(pid) {
    return trialsOf(S.modeId).filter((t) => t.participant === pid).length + 1;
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

  // イヤホンの再生／一時停止ボタンを受け取るため、無音の audio を再生してメディア操作を受け取る
  function setupMediaSession() {
    try {
      if (!S.audioEl) { S.audioEl = new Audio(silentWavUrl()); S.audioEl.loop = true; }
      const p = S.audioEl.play(); if (p && p.catch) p.catch(() => {});
      if ('mediaSession' in navigator) {
        if (root.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: 'walk-sound', artist: '研究案' + S.modeId });
        for (const act of ['play', 'pause', 'nexttrack', 'previoustrack']) {
          try {
            navigator.mediaSession.setActionHandler(act, () => {
              if (S.run && S.run.onEarphone) S.run.onEarphone(act);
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
    if (document.visibilityState === 'visible' && S.run && S.run.active()) requestWakeLock();
  });

  // ---------- 画面の切り替え ----------
  function show(id) {
    for (const s of ['setup', 'run', 'survey', 'done']) $(s).classList.toggle('hidden', s !== id);
    root.scrollTo(0, 0);
  }

  // class="m-A m-C" のように、モードごとに見せる部品を切り替える
  function applyModeVisibility() {
    for (const el of document.querySelectorAll('[class*="m-"]')) {
      const ms = [...el.classList].filter((c) => /^m-[A-Z]$/.test(c)).map((c) => c.slice(2));
      if (ms.length) el.classList.toggle('hidden', !ms.includes(S.modeId));
    }
  }

  function setMode(id) {
    if (!MODES[id] || (S.run && S.run.active())) return;
    S.modeId = id;
    try { root.localStorage.setItem(MODE_KEY, id); } catch (e) { /* なにもしない */ }
    for (const b of document.querySelectorAll('#modes button')) b.classList.toggle('sel', b.dataset.mode === id);
    const c = ctrl();
    const sel = $('cond');
    sel.innerHTML = '';
    for (const x of c.conditions) sel.add(new Option(x.label, x.id));
    sel.value = c.defaultCond;
    $('setupSub').textContent = c.sub;
    $('startHint').textContent = c.startHint;
    $('simHint').textContent = c.simHint;
    $('finishBtn').textContent = c.finishText || '';
    applyModeVisibility();
    if (c.onSetup) c.onSetup();
    fillSetup();
  }

  function fillSetup() {
    $('fastBanner').classList.toggle('hidden', !FAST);
    const hasMotion = typeof root.DeviceMotionEvent !== 'undefined' && ('ontouchstart' in root || navigator.maxTouchPoints > 0);
    if (params.get('sim') === '1' || !hasMotion) $('simMode').checked = true;
    $('simOpts').classList.toggle('hidden', !$('simMode').checked);
    $('trialNo').textContent = nextTrialNo($('pid').value.trim() || 'P01');
    $('setupMsg').classList.add('hidden');
  }

  function setupMsg(t) { $('setupMsg').textContent = t; $('setupMsg').classList.remove('hidden'); }

  async function askMotion() {
    if (typeof root.DeviceMotionEvent === 'undefined') return 'この端末では加速度センサーが使えません。シミュレーターにしてください。';
    const asks = [];
    if (typeof DeviceMotionEvent.requestPermission === 'function') asks.push(DeviceMotionEvent.requestPermission());
    if (root.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') asks.push(DeviceOrientationEvent.requestPermission());
    try {
      const rs = await Promise.all(asks);
      if (rs.some((r) => r !== 'granted')) return 'モーションセンサーの使用が許可されませんでした。設定 → Safari → モーションと画面の向き を確認してください。';
    } catch (e) { return 'センサーの許可を求められませんでした：' + e.message; }
    return null;
  }

  // ---------- 試行 ----------
  async function start() {
    const pid = $('pid').value.trim();
    if (!pid) { setupMsg('参加者IDを入れてください'); return; }
    const c = ctrl();
    S.sim = $('simMode').checked;
    // 音は必ずボタンを押した直後に用意する（iPhone の制約）
    const ctx = ensureAudio();
    setupMediaSession();
    if (!S.sim && c.needsMotion !== false) {
      const err = await askMotion();
      if (err) { setupMsg(err); return; }
    }
    S.pid = pid;
    S.trial = nextTrialNo(pid);
    S.answers = {};
    let run;
    try {
      run = await c.start({ ctx: ctx, sim: S.sim, pid: pid, trial: S.trial, overrides: S.overrides || {}, onEnd: endRun });
    } catch (e) {
      setupMsg(e.message || String(e));
      return;
    }
    S.run = run;
    requestWakeLock();
    $('lockText').textContent = c.lockText;
    $('lockHint').innerHTML = c.lockHint + '<br>長押し2秒：ロック解除';
    $('runStats').innerHTML = c.stats.map(([id, label]) => `<div class="stat"><small>${label}</small><b id="${id}">—</b></div>`).join('');
    show('run');
    $('runTimeline').classList.add('hidden');
    $('tlLegend').innerHTML = '<i style="background:#1d1d1f"></i>着地<i style="background:#2f6fd6"></i>鳴らした足音（直近4秒）';
    if (c.onRunShown) c.onRunShown();
    if (!S.sim && run.useLock !== false) showLock(true);
    S.tick = setInterval(() => { if (S.run) { S.run.update(performance.now()); render(); } }, 100);
    render();
  }

  function render() {
    if (!S.run) return;
    const now = performance.now();
    S.run.render(now);
    $('lockTime').textContent = fmtTime(now - S.run.t0());
  }

  function stopRun() {
    if (S.tick) clearInterval(S.tick);
    S.tick = null;
    if (S.run) S.run.stop();
    stopMediaSession();
  }

  // 試行が終わった（アンケートへ）
  function endRun() {
    stopRun();
    showLock(false);
    buildSurvey(S.run.questions || ctrl().questions);
    show('survey');
  }

  function flash() {
    const l = $('lock');
    l.classList.add('flash');
    setTimeout(() => l.classList.remove('flash'), 250);
  }

  function fmtTime(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  const f1 = (x) => (x !== '' && x !== null && isFinite(x) ? (Math.round(x * 10) / 10).toFixed(1) : '—');
  const f2 = (x) => (x !== '' && x !== null && isFinite(x) ? (Math.round(x * 100) / 100).toFixed(2) : '—');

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
        if (now - lastTap < 400) {
          lastTap = 0;
          if (S.run && S.run.onDoubleTap && S.run.onDoubleTap()) flash();
          render();
        } else lastTap = now;
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  })();

  // ---------- アンケート ----------
  // 質問の形：opts（選択肢）、likert（1〜7）、values（数の並び。ボルグの尺度など）、slider（0〜100、「答えない」あり）
  function buildSurvey(questions) {
    const box = $('qs');
    box.innerHTML = '';
    for (const q of questions) {
      const d = document.createElement('div');
      d.className = 'q';
      d.dataset.q = q.id;
      const p = document.createElement('p');
      p.textContent = q.text;
      d.appendChild(p);
      const opts = document.createElement('div');
      opts.className = 'opts';
      if (q.number) {
        // 数を入れる質問（自分で数えた歩数など）
        const inp = document.createElement('input');
        inp.type = 'number'; inp.inputMode = 'numeric'; inp.min = 0;
        inp.addEventListener('input', () => {
          if (inp.value === '') delete S.answers[q.id]; else S.answers[q.id] = +inp.value;
          refreshSurvey(questions);
        });
        d.appendChild(inp);
        const skip = document.createElement('button');
        skip.textContent = '答えない';
        skip.dataset.v = 'NA';
        skip.style.marginTop = '6px';
        skip.addEventListener('click', () => { inp.value = ''; S.answers[q.id] = 'NA'; refreshSurvey(questions); });
        opts.appendChild(skip);
        d.appendChild(opts);
        box.appendChild(d);
        continue;
      }
      if (q.slider) {
        const r = document.createElement('input');
        r.type = 'range'; r.min = 0; r.max = 100; r.step = 1; r.value = 50;
        r.addEventListener('input', () => { S.answers[q.id] = +r.value; refreshSurvey(questions); });
        r.addEventListener('change', () => { S.answers[q.id] = +r.value; refreshSurvey(questions); });
        d.appendChild(r);
        const sc = document.createElement('div');
        sc.className = 'scale';
        sc.innerHTML = `<span>${q.left}</span><span>${q.right}</span>`;
        d.appendChild(sc);
        const skip = document.createElement('button');
        skip.textContent = '答えない';
        skip.dataset.v = 'NA';
        skip.style.marginTop = '6px';
        skip.addEventListener('click', () => { S.answers[q.id] = 'NA'; refreshSurvey(questions); });
        opts.appendChild(skip);
        d.appendChild(opts);
        box.appendChild(d);
        continue;
      }
      const values = q.likert ? [1, 2, 3, 4, 5, 6, 7] : (q.values || q.opts);
      for (const v of values) {
        const b = document.createElement('button');
        b.textContent = v;
        b.dataset.v = v;
        b.addEventListener('click', () => {
          S.answers[q.id] = (q.likert || q.values) ? +v : v;
          for (const o of questions) if (o.showIf && !o.showIf(S.answers)) delete S.answers[o.id];
          refreshSurvey(questions);
        });
        opts.appendChild(b);
      }
      d.appendChild(opts);
      if (q.likert || q.left) {
        const sc = document.createElement('div');
        sc.className = 'scale';
        sc.innerHTML = `<span>${q.left || 'まったくそう思わない'}</span><span>${q.right || 'とてもそう思う'}</span>`;
        d.appendChild(sc);
      }
      box.appendChild(d);
    }
    refreshSurvey(questions);
  }

  function refreshSurvey(questions) {
    let ok = true;
    for (const q of questions) {
      const d = document.querySelector(`.q[data-q="${q.id}"]`);
      const visible = !q.showIf || q.showIf(S.answers);
      d.classList.toggle('hidden', !visible);
      for (const b of d.querySelectorAll('button')) b.classList.toggle('sel', String(S.answers[q.id]) === b.dataset.v);
      if (visible && S.answers[q.id] === undefined) ok = false;
    }
    $('submit').disabled = !ok;
  }

  function submit() {
    const c = ctrl();
    const rec = Object.assign({ mode: S.modeId, participant: S.pid, trial: S.trial, sim: S.sim ? 1 : 0, fast: FAST ? 1 : 0 },
      S.run.record(S.answers), S.answers);
    const data = loadData();
    data.trials.push(rec);
    for (const r of S.run.logRows()) data.logs.push(Object.assign({ mode: S.modeId, participant: S.pid, trial: S.trial }, r));
    const saved = saveData();
    S.lastRecord = rec;
    S.run = null;
    renderDone(rec, saved, c);
    show('done');
  }

  function renderDone(rec, saved, c) {
    $('doneSub').textContent = rec.participant ? `${rec.participant} の試行 ${rec.trial}（${rec.condLabel}）` : '';
    const items = rec.participant ? c.doneStats(rec, { f1: f1, f2: f2 }) : [];
    $('doneStats').innerHTML = items.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('');
    const d = loadData();
    $('storeInfo').textContent = `この端末に ${d.trials.length} 試行・${d.logs.length} 行のログがあります（全モードの合計）。` + (saved ? '' : '（ブラウザに保存できませんでした。閉じる前に CSV を書き出してください）');
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  const trialCSV = () => Log.toCSV(trialsOf(S.modeId), ['mode'].concat(ctrl().trialCols));
  const logCSV = () => Log.toCSV(logsOf(S.modeId), ['mode', 'participant', 'trial'].concat(ctrl().logCols));

  // ---------- 出力の遅れを測る画面（latency.js） ----------
  let latTester = null;
  function openLatency() {
    const box = $('latBox');
    const open = box.classList.toggle('hidden') === false;
    $('latOpen').textContent = open ? '遅れの測定を閉じる' : '出力の遅れを測る';
    if (!open) { if (latTester) latTester.stop(); return; }
    const ctx = ensureAudio();
    if (!latTester) {
      latTester = new Latency.TapTester(ctx, {
        onHit: (src) => {
          $('latPad').classList.add('hit');
          setTimeout(() => $('latPad').classList.remove('hit'), 120);
          $('latInfo').textContent = `鳴らした（${src === 'motion' ? '机を叩いた' : '画面を叩いた'}）。この端末が知らせている出力の遅れ：${Math.round(Latency.reportedLatencyMs(ctx))}ms（目安。実測を優先）`;
        },
      });
      $('latPad').addEventListener('pointerdown', (e) => { e.preventDefault(); latTester.hit('tap'); });
    }
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      DeviceMotionEvent.requestPermission().then(() => latTester.start()).catch(() => latTester.start());
    } else latTester.start();
  }

  // ---------- ボタン ----------
  let clearArmed = false, abortArmed = false;
  function bind() {
    for (const b of document.querySelectorAll('#modes button')) b.addEventListener('click', () => setMode(b.dataset.mode));
    $('simMode').addEventListener('change', () => $('simOpts').classList.toggle('hidden', !$('simMode').checked));
    $('pid').addEventListener('input', () => { $('trialNo').textContent = nextTrialNo($('pid').value.trim()); });
    $('start').addEventListener('click', start);
    $('latOpen').addEventListener('click', openLatency);
    $('lockBtn').addEventListener('click', () => showLock(true));
    $('finishBtn').addEventListener('click', () => { if (S.run && S.run.finish && S.run.active()) S.run.finish('button'); });
    $('abortBtn').addEventListener('click', () => {
      if (!abortArmed) { abortArmed = true; $('abortBtn').textContent = 'もう一度押すと中止（保存しない）'; setTimeout(() => { abortArmed = false; $('abortBtn').textContent = '中止'; }, 3000); return; }
      abortArmed = false; $('abortBtn').textContent = '中止';
      stopRun(); S.run = null; showLock(false); fillSetup(); show('setup');
    });
    $('submit').addEventListener('click', submit);
    $('nextBtn').addEventListener('click', () => { fillSetup(); show('setup'); });
    $('expTrials').addEventListener('click', () => Log.exportCSV(`${ctrl().filePrefix}_trials_${stamp()}.csv`, trialCSV()));
    $('expLogs').addEventListener('click', () => Log.exportCSV(`${ctrl().filePrefix}_logs_${stamp()}.csv`, logCSV()));
    $('clearBtn').addEventListener('click', () => {
      if (!clearArmed) { clearArmed = true; $('clearBtn').textContent = 'もう一度押すと全部消えます（全モード・元に戻せません）'; setTimeout(() => { clearArmed = false; $('clearBtn').textContent = '記録を全部消す'; }, 4000); return; }
      clearArmed = false; $('clearBtn').textContent = '記録を全部消す';
      Log.Store.clear(); S.memData = null; renderDone(S.lastRecord || { participant: '' }, true, ctrl());
    });
    document.addEventListener('keydown', (e) => {
      if (!S.run || !S.sim || !S.run.active()) return;
      if (e.code === 'Space') { e.preventDefault(); S.run.step(performance.now()); render(); return; }
      if (S.run.onKey && S.run.onKey(e.key)) render();
    });
  }

  // 各モードに渡す道具
  const UI = {
    $: $, FAST: FAST, params: params, ensureAudio: ensureAudio, fmtTime: fmtTime, f1: f1, f2: f2, flash: flash,
    setStat: (id, v) => { const el = $(id); if (el) el.textContent = v; },
    phase: (t) => { $('runPhase').textContent = t; },
    lockText: (t) => { $('lockText').textContent = t; },
    render: () => render(),
  };
  for (const k of Object.keys(MODES)) if (MODES[k].init) MODES[k].init(UI);
  // まだ作っていないモードのボタンは隠す
  for (const b of document.querySelectorAll('#modes button')) b.classList.toggle('hidden', !MODES[b.dataset.mode]);

  bind();
  let first = params.get('mode');
  if (!first) { try { first = root.localStorage.getItem(MODE_KEY); } catch (e) { first = null; } }
  setMode(MODES[first] ? first : 'A');

  // テスト用のフック
  root.__ws = {
    get mode() { return S.run ? S.run.logic : null; },
    get run() { return S.run; },
    get engine() { return S.run ? S.run.engine : null; },
    get last() { return S.lastRecord; },
    get modeId() { return S.modeId; },
    setMode: (m) => setMode(m),
    data: () => loadData(),
    setConfig: (o) => { S.overrides = o || {}; },
    trialCSV: trialCSV,
    logCSV: logCSV,
  };
})(this);
