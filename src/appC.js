// appC.js — 研究案C「電車に間に合わせる音楽」の画面（進行そのものは modeC.js）
(function (root) {
  'use strict';
  let UI = null;
  const $ = (id) => document.getElementById(id);
  const ROUTES_KEY = 'walksound.routes'; // 画面で読み込んだルート（{ 名前: GeoJSON の文字列 }）

  const CONDITIONS = [
    { id: 'none', label: '① 何もなし（時計だけ）' },
    { id: 'screen', label: '② 画面で表示（残り時間・早い／遅い）' },
    { id: 'music', label: '③ 音楽で誘導' },
    { id: 'musicVoice', label: '④ 音楽＋音声（半分の地点で1回）' },
  ];
  const DIFFICULTY = { easy: '余裕', just: 'ちょうど', tight: 'ややきつい', clock: '時刻を指定' };

  const QUESTIONS = [
    { id: 'q1', text: '1. 焦った', likert: true },
    { id: 'q2', text: '2. ストレスを感じた', likert: true },
    { id: 'q3', text: '3. 間に合うか不安だった', likert: true },
    { id: 'q4', text: '4. 自分のペースで歩けた', likert: true },
    { id: 'q5', text: '5. 何かに急かされている感じがした', likert: true },
    { id: 'q6', text: '6. 歩くのが気持ちよかった', likert: true },
    { id: 'q7', text: '7. この方法をふだんも使いたい', likert: true },
  ];

  const TRIAL_COLS = ['participant', 'trial', 'condId', 'condLabel', 'difficulty', 'routeName', 'routeM', 'startedAt',
    'arriveInSec', 'marginSec', 'arrivalErrSec', 'arrivalErrAdjSec', 'arriveRemainM', 'onTime', 'arrivedBy', 'durationSec', 'avgSpeed',
    'naturalCadence', 'strideCalibM', 'strideEndM', 'cadenceMean', 'cadenceSd', 'bpmMin', 'bpmMax',
    'peekCount', 'warnCount', 'warnDelaySec', 'stoppedSec', 'pattern',
    'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'stepLagMs', 'outLagMs', 'sim', 'fast'];
  const LOG_COLS = ['type', 't', 'phase', 'lat', 'lon', 'acc', 'remainM', 'timeLeftSec', 'vreq', 'speed', 'cadence', 'bpm', 'target',
    'stride', 'stopped', 'slackSec', 'text'];

  const PHASE_TEXT = { calib: '最初の1分（ふだんの速さで）', guide: '誘導中', survey: '到着' };

  // ---------- ルート ----------
  function userRoutes() {
    try { return JSON.parse(root.localStorage.getItem(ROUTES_KEY) || '{}'); } catch (e) { return {}; }
  }

  function allRoutes() {
    const out = [];
    for (const r of root.WS_ROUTES || []) out.push({ key: 'builtin:' + r.file, geojson: r.geojson, file: r.file });
    const u = userRoutes();
    for (const k of Object.keys(u)) out.push({ key: 'user:' + k, geojson: u[k], file: k });
    return out.map((r) => {
      try { const route = new RouteMath.Route(r.geojson); return Object.assign(r, { route: route, label: (route.name || r.file) + `（${Math.round(route.length)}m）` }); } catch (e) { return null; }
    }).filter(Boolean);
  }

  function fillRoutes(selectKey) {
    const sel = $('cRoute');
    const keep = selectKey || sel.value;
    sel.innerHTML = '';
    for (const r of allRoutes()) sel.add(new Option(r.label, r.key));
    if (keep && [...sel.options].some((o) => o.value === keep)) sel.value = keep;
    prefillClock();
  }

  function selectedRoute() {
    const r = allRoutes().find((x) => x.key === $('cRoute').value);
    return r ? r.route : null;
  }

  function onRouteFile() {
    const f = $('cRouteFile').files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const route = new RouteMath.Route(String(rd.result));
        const u = userRoutes();
        u[f.name] = String(rd.result);
        root.localStorage.setItem(ROUTES_KEY, JSON.stringify(u));
        fillRoutes('user:' + f.name);
        $('setupMsg').classList.add('hidden');
        if (route.length < 50) throw new Error('ルートが短すぎます（' + Math.round(route.length) + 'm）');
      } catch (e) {
        $('setupMsg').textContent = 'ルートを読み込めませんでした：' + e.message;
        $('setupMsg').classList.remove('hidden');
      }
    };
    rd.readAsText(f);
  }

  // ふつうの速さで歩いたときにかかる時間（秒）
  function travelSec(route) {
    const v = +$('cNatSpeed').value || 1.3;
    return route.length / v;
  }

  // 「時刻を指定」の初期値：いまから、ふつうの速さでかかる時間＋1分を切り上げた時刻
  function prefillClock() {
    const r = selectedRoute();
    if (!r || $('cArrive').dataset.touched) return;
    const d = new Date(Date.now() + (travelSec(r) + 60) * 1000);
    d.setSeconds(0); d.setMinutes(d.getMinutes() + 1);
    $('cArrive').value = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  // 出発から着きたい時刻までの秒数（企画書 5章の「時間の厳しさ」）
  function arriveInSec(route) {
    const diff = $('cDifficulty').value;
    const t = travelSec(route);
    if (diff === 'easy') return t + 60;       // ふつうの速さで1分前に着く
    if (diff === 'just') return t;            // ふつうの速さでぴったり
    if (diff === 'tight') return t / 1.1;     // ふだんより約10%速く歩く必要
    const m = /^(\d{1,2}):(\d{2})/.exec($('cArrive').value || '');
    if (!m) throw new Error('着きたい時刻を入れてください');
    const d = new Date();
    d.setHours(+m[1], +m[2], 0, 0);
    if (d.getTime() < Date.now() - 3600000) d.setDate(d.getDate() + 1);
    const sec = (d.getTime() - Date.now()) / 1000;
    if (sec <= 0) throw new Error('着きたい時刻が過ぎています');
    return sec;
  }

  // ---------- 音 ----------
  function speak(text) {
    try {
      if (!root.speechSynthesis) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      root.speechSynthesis.speak(u);
    } catch (e) { /* 音声が使えなくても進行は止めない */ }
  }

  function chime(ctx) {
    const t = ctx.currentTime + 0.02;
    [[880, 0], [1318.5, 0.22]].forEach(([f, d]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.5, t + d + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.8);
      o.connect(g); g.connect(ctx.destination);
      o.start(t + d); o.stop(t + d + 0.85);
    });
  }

  function firstPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('この端末では位置情報が使えません。シミュレーターにしてください。')); return; }
      navigator.geolocation.getCurrentPosition(resolve, (e) => {
        reject(new Error(e.code === 1 ? '位置情報の使用が許可されませんでした。設定 → プライバシー → 位置情報サービス → Safari を確認してください。' : '位置情報が取れませんでした：' + e.message));
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    });
  }

  // ---------- 1試行 ----------
  async function start(o) {
    const ov = Object.assign({}, o.overrides || {});
    let route = selectedRoute();
    if (ov.route) { route = new RouteMath.Route(ov.route); delete ov.route; }
    if (!route) throw new Error('ルートを選んでください');
    const condDef = CONDITIONS.find((x) => x.id === $('cond').value);
    const difficulty = $('cDifficulty').value;
    const cfg = { cond: condDef.id, arriveInSec: arriveInSec(route), stepLagMs: +$('lag').value || 0 };
    if (UI.FAST) Object.assign(cfg, { calibMs: 15000, updateMs: 1000, warnAfterMs: 3000, marginSec: 3 });
    Object.assign(cfg, ov);
    if (!o.sim) await firstPosition();

    const music = ModeC.CONDS[cfg.cond].music;
    const gait = new Gait.GaitDetector();
    const engine = music ? new Beat.BeatEngine(o.ctx, {
      pattern: +$('pattern').value, volume: +$('vol').value, kickLevel: +$('kick').value, extraLatencyMs: +$('outLag').value || 0,
    }) : null;
    const tracker = new RouteMath.RouteTracker(route);
    const peekDet = new ModeC.PeekDetector();
    let walker = null, gps = null, watchId = null;
    speak(' '); // iPhone では、ボタンを押した直後に一度話させておかないと、あとで話せない

    const run = {
      gait: gait, engine: engine, logic: null, useLock: cfg.cond !== 'screen',
      t0: () => run.logic.t0,
      active: () => !!run.logic && run.logic.active(),
      update: (now) => run.logic.update(now),
      step: (t) => { if (o.sim) gait.addStep(t); run.logic.onStep(t); },
      finish: (by) => { run.logic.arrive(performance.now(), by); },
      onKey: (k) => {
        if (k === 'e' || k === 'E') { run.finish('key'); return true; }
        if ((k === 's' || k === 'S') && walker) { walker.pause(8000); return true; } // 信号待ちのまね
        if (k === 'p' || k === 'P') { // スマホをのぞいたまね（1.5秒）
          const t = performance.now();
          peekDet.push(t, 45, 0);
          setTimeout(() => { const r = peekDet.push(performance.now(), 45, 0); if (r) run.logic.onPeek(r.t); }, 1100);
          setTimeout(() => peekDet.push(performance.now(), 90, 0), 1500);
          return true;
        }
        return false;
      },
      stop: () => {
        root.removeEventListener('devicemotion', onMotion);
        root.removeEventListener('deviceorientation', onOrient);
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        if (walker) walker.stop();
        if (gps) gps.stop();
        walker = null; gps = null; watchId = null;
        if (engine) engine.stop();
      },
      render: (now) => render(run, now),
      record: () => Object.assign({
        condId: condDef.id, condLabel: condDef.label, difficulty: DIFFICULTY[difficulty],
        pattern: music ? Beat.PATTERNS[+$('pattern').value].name : '', outLagMs: +$('outLag').value || 0,
      }, run.logic.summary()),
      logRows: () => run.logic.logRows(),
    };
    function onMotion(e) {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null) return;
      const ev = gait.push(performance.now(), a.x, a.y, a.z);
      if (ev) run.logic.onStep(ev.t);
    }
    function onOrient(e) {
      if (e.beta == null) return;
      const r = peekDet.push(performance.now(), e.beta, e.gamma);
      if (r) run.logic.onPeek(r.t);
    }

    run.logic = new ModeC.ModeC(cfg, {
      gait: gait, engine: engine, tracker: tracker, speak: speak, chime: () => chime(o.ctx),
      onPhase: (p) => { if (p === 'survey') o.onEnd(); },
    });
    run.logic.start(performance.now());

    if (o.sim) {
      const stride = +$('simStride').value || 0.7;
      if ($('autoWalk').checked) {
        walker = new Sim.SimWalker({
          cadence: +$('simCad').value || 110,
          follow: +$('simFollow').value,
          onStep: (t) => run.step(t),
          getMusic: () => (engine && engine.running ? { bpm: run.logic.bpm, beats: engine.recent } : null),
        });
        walker.start();
      }
      // 手でスペースキーを押すときは、直近の歩調で進む
      gps = new Sim.SimGPS({
        route: route,
        getSpeed: () => (walker ? (walker.walking() ? walker.cad * stride / 60 : 0) : gait.cadence(performance.now()) * stride / 60),
        onFix: (f) => run.logic.onFix(f),
      });
      gps.start();
    } else {
      root.addEventListener('devicemotion', onMotion);
      root.addEventListener('deviceorientation', onOrient);
      watchId = navigator.geolocation.watchPosition((p) => {
        run.logic.onFix({ t: performance.now(), lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy });
      }, () => { /* 一時的に取れないときは次を待つ */ }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    }
    return run;
  }

  function fmtSlack(s) {
    if (!isFinite(s)) return '—';
    const a = Math.round(Math.abs(s));
    return s >= 0 ? `${a}秒早い` : `${a}秒遅い`;
  }

  function render(run, now) {
    const m = run.logic;
    UI.phase((m.stopped && m.phase !== 'survey' ? '停止中 — ' : '') + (PHASE_TEXT[m.phase] || m.phase));
    const rem = m.remaining();
    const tl = m.timeLeftSec(now);
    UI.setStat('sEl', UI.fmtTime(now - m.t0));
    UI.setStat('sRem', isFinite(rem) ? Math.round(rem) + 'm' : 'GPS 待ち');
    UI.setStat('sLeft', (tl < 0 ? '−' : '') + UI.fmtTime(Math.abs(tl) * 1000));
    const cad = run.gait.cadence(now);
    UI.setStat('sCad', cad ? UI.f1(cad) : '—');
    UI.setStat('sBpm', run.engine ? (m.bpm > 0 ? UI.f1(m.bpm) : '—') : '（なし）');
    UI.setStat('sSlack', fmtSlack(m.slack));
    const info = $('runInfo');
    const f = m.tracker.last;
    let html = '';
    if (m.cond.screen) {
      const cls = isFinite(m.slack) ? (m.slack >= 0 ? 'early' : 'late') : '';
      html = `<small>残り時間</small><b>${(tl < 0 ? '−' : '') + UI.fmtTime(Math.abs(tl) * 1000)}</b>` +
        `<div>残り ${isFinite(rem) ? Math.round(rem) + 'm' : '—'}　<span class="${cls}">${fmtSlack(m.slack)}</span></div>`;
    }
    if (f && f.off > 40) html += `<div class="late">ルートから ${Math.round(f.off)}m 離れています</div>`;
    info.innerHTML = html;
    info.classList.toggle('hidden', !html);
  }

  function init(ui) {
    UI = ui;
    fillRoutes();
    $('cRouteFile').addEventListener('change', onRouteFile);
    $('cRoute').addEventListener('change', () => prefillClock());
    $('cNatSpeed').addEventListener('change', () => prefillClock());
    $('cArrive').addEventListener('input', () => { $('cArrive').dataset.touched = '1'; });
    const syncClock = () => $('cClockRow').classList.toggle('hidden', $('cDifficulty').value !== 'clock');
    $('cDifficulty').addEventListener('change', syncClock);
    root.WSModes.C.onSetup = () => { syncClock(); prefillClock(); $('runInfo').classList.add('hidden'); };
  }

  root.WSModes = root.WSModes || {};
  root.WSModes.C = {
    id: 'C', filePrefix: 'walkC', needsMotion: true,
    sub: '研究案C：電車に間に合わせる音楽 — 試行の設定',
    startHint: 'はじめると位置情報とモーションの許可を求めます。最初の1分はふだんの速さで歩いてください（歩幅を測ります）。そのあと音楽のテンポで、着きたい時刻に合う速さに誘導します。走らず、信号を守ってください。着いたら音が鳴ります。',
    simHint: 'スペースキー＝着地、S＝信号待ち（8秒）、P＝スマホをのぞく、E＝到着',
    lockText: '歩いてください（着いたら音が鳴ります）',
    lockHint: '着いたら長押しでロックを解除し、「到着した」を押してもよい',
    finishText: '到着した（E）',
    conditions: CONDITIONS, defaultCond: 'music', questions: QUESTIONS, trialCols: TRIAL_COLS, logCols: LOG_COLS,
    stats: [['sEl', '経過'], ['sRem', '残りの距離'], ['sLeft', '着きたい時刻まで'], ['sSlack', 'このまま歩くと'], ['sCad', '歩調（歩/分）'], ['sBpm', 'テンポ（BPM）']],
    init: init, start: start,
    doneStats: (rec, f) => [
      ['到着の誤差', isFinite(rec.arrivalErrSec) ? fmtSlack(-rec.arrivalErrSec) : '—'],
      ['間に合った', rec.onTime === 1 ? 'はい' : rec.onTime === 0 ? 'いいえ' : '—'],
      ['平均の速さ', f.f2(rec.avgSpeed) + ' m/秒'],
      ['歩幅の推定', f.f2(rec.strideCalibM) + ' m'],
      ['テンポの範囲', rec.bpmMin !== '' ? f.f1(rec.bpmMin) + '〜' + f.f1(rec.bpmMax) : 'なし'],
      ['のぞいた回数', rec.peekCount],
    ],
  };
})(this);
