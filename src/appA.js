// appA.js — 研究案A「気づかないうちに歩く速さが変わる音楽」の画面（進行そのものは modeA.js）
(function (root) {
  'use strict';
  let UI = null;
  const $ = (id) => document.getElementById(id);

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
    { id: 'q6', text: '6. 歩く速さを決めていたのは自分だった', likert: true },
  ];
  // 足音で誘導した試行だけに足す質問
  const Q_STEPS = { id: 'q7', text: '7. 聞こえていた足音は、自分の足音だと感じた', likert: true };

  const CUES = { music: '音楽', steps: '自分の足音', both: '音楽＋足音' };
  let voice = null;
  async function getVoice(ctx) {
    if (!voice || voice.ctx !== ctx) {
      voice = new StepSound.StepVoice(ctx);
      await voice.load(root.WS_STEP_SOUNDS || []);
    }
    return voice;
  }

  // 拍ごとに「足音」を鳴らすエンジン。テンポとビートの位置の決め方は BeatEngine と同じ（ModeA からは同じに見える）
  function makeEngine(ctx, cue, opt, v) {
    const e = new Beat.BeatEngine(ctx, opt);
    if (cue === 'music') return e;
    const music = e.scheduleSounds.bind(e);
    e.scheduleSounds = function (t, idx, P) {
      if (cue === 'both') music(t, idx, P);
      v.play(t, 'normal');
    };
    return e;
  }

  const TRIAL_COLS = ['participant', 'trial', 'condId', 'condLabel', 'cue', 'pattern', 'startedAt', 'kind', 'dir', 'rate', 'max', 'stepSize',
    'calibCadence', 'baseBpm', 'holdTempo', 'holdCadence', 'tempoChangePct', 'cadenceChangePct', 'followRatio',
    'syncR', 'syncOffsetMs', 'holdR', 'holdOffsetMs', 'noticeCount', 'firstNoticeSec', 'firstNoticePhase', 'firstNoticePct',
    'q1', 'q1dir', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'soundSource', 'durationSec', 'stepLagMs', 'outLagMs', 'sim', 'fast'];
  const LOG_COLS = ['type', 't', 'phase', 'cadence', 'bpm', 'offsetMs', 'changePct', 'source'];

  const PHASE_TEXT = { calib: '無音で歩調を測定中', sync: '同期（歩調に合わせる）', ramp: 'ランプ（テンポを変えている）', hold: '維持', survey: 'アンケートへ' };

  function buildConfig(overrides) {
    const c = CONDITIONS.find((x) => x.id === $('cond').value);
    const cond = Object.assign({}, c.cond);
    if (cond.kind === 'ramp') cond.max = +$('max').value || 10;
    const cfg = { cond: cond, stepLagMs: +$('lag').value || 0 };
    if (UI.FAST) {
      Object.assign(cfg, { calibMs: 3000, syncMs: 6000, rampMaxMs: 18000, holdMs: 6000, baseWindowMs: 4000 });
      if (cond.kind === 'ramp') cond.rate *= 10;
    }
    const o = Object.assign({}, overrides || {});
    delete o.cue;
    Object.assign(cfg, o);
    if (o.cond) cfg.cond = Object.assign({}, cond, o.cond);
    return { cfg: cfg, condDef: c };
  }

  // 1試行の進み（app.js から呼ばれる）
  async function start(o) {
    const built = buildConfig(o.overrides);
    const cue = (o.overrides && o.overrides.cue) || $('aCue').value;
    const gait = new Gait.GaitDetector();
    const v = cue === 'music' ? null : await getVoice(o.ctx);
    if (v) v.volume = +$('vol').value * 1.2;
    const engine = makeEngine(o.ctx, cue, {
      pattern: +$('pattern').value, volume: +$('vol').value, kickLevel: +$('kick').value, extraLatencyMs: +$('outLag').value || 0,
    }, v);
    const patternName = cue === 'steps' ? '' : Beat.PATTERNS[+$('pattern').value].name;
    const outLagMs = +$('outLag').value || 0;
    let walker = null;
    const run = {
      gait: gait, engine: engine, logic: null,
      questions: cue === 'music' ? QUESTIONS : QUESTIONS.concat([Q_STEPS]),
      t0: () => run.logic.t0,
      active: () => !!run.logic && ['calib', 'sync', 'ramp', 'hold'].includes(run.logic.phase),
      update: (now) => run.logic.update(now),
      step: (t) => { if (o.sim) gait.addStep(t); run.logic.onStep(t); },
      notice: (src) => run.logic.notice(performance.now(), src),
      onDoubleTap: () => run.notice('doubletap'),
      onEarphone: (act) => { if (run.notice('earphone:' + act)) UI.flash(); UI.render(); },
      onKey: (k) => (k === 'n' || k === 'N') && run.notice('key'),
      stop: () => {
        root.removeEventListener('devicemotion', onMotion);
        if (walker) walker.stop();
        walker = null;
        engine.stop();
      },
      render: (now) => render(run, now),
      record: () => Object.assign({
        condId: built.condDef.id, condLabel: built.condDef.label, cue: CUES[cue], pattern: patternName, outLagMs: outLagMs,
        soundSource: v ? (v.source === 'recorded' ? '録音' : '合成') : '',
      }, run.logic.summary()),
      logRows: () => run.logic.logRows(),
    };
    function onMotion(e) {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null) return;
      const ev = gait.push(performance.now(), a.x, a.y, a.z);
      if (ev) run.logic.onStep(ev.t);
    }
    run.logic = new ModeA.ModeA(built.cfg, {
      gait: gait, engine: engine,
      onPhase: (p) => { if (p === 'survey') o.onEnd(); },
    });
    run.logic.start(performance.now());
    if (o.sim) {
      if ($('autoWalk').checked) {
        walker = new Sim.SimWalker({
          cadence: +$('simCad').value || 110,
          follow: +$('simFollow').value,
          onStep: (t) => run.step(t),
          getMusic: () => (engine.running ? { bpm: run.logic.bpm, beats: engine.recent } : null),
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
    UI.setStat('sEl', UI.fmtTime(now - m.t0));
    const cad = run.gait.cadence(now);
    UI.setStat('sCad', cad ? UI.f1(cad) : '—');
    UI.setStat('sBpm', m.phase === 'calib' ? '（無音）' : UI.f1(m.bpm));
    UI.setStat('sChg', isFinite(m.base) ? (m.bpm >= m.base ? '+' : '') + UI.f1((m.bpm / m.base - 1) * 100) + '%' : '—');
    const lastStep = m.steps.length ? m.steps[m.steps.length - 1].t : null;
    const bts = run.engine.recent;
    UI.setStat('sOff', lastStep !== null && bts.length && m.phase !== 'calib' ? Math.round(TempoMath.nearestOffset(lastStep, bts)) + 'ms' : '—');
    UI.setStat('sNot', m.notices.length);
  }

  function init(ui) {
    UI = ui;
    Beat.PATTERNS.forEach((p, i) => $('pattern').add(new Option(p.name, String(i))));
    $('noticeBtn').addEventListener('click', () => {
      const r = root.__ws && root.__ws.run;
      if (r && r.notice) { r.notice('button'); UI.render(); }
    });
    $('preview').addEventListener('click', () => {
      const ctx = UI.ensureAudio();
      const e = new Beat.BeatEngine(ctx, { pattern: +$('pattern').value, volume: +$('vol').value, kickLevel: +$('kick').value });
      e.getNextBeat = (t) => t + 60000 / 110;
      e.start(performance.now() + 100);
      setTimeout(() => e.stop(), 5000);
    });
  }

  root.WSModes = root.WSModes || {};
  root.WSModes.A = {
    id: 'A', filePrefix: 'walkA',
    sub: '研究案A：気づかないうちに歩く速さが変わる音楽 — 試行の設定',
    startHint: 'はじめると画面が黒い「ロック表示」になります。スマホを腕バンドかポケットに入れ、有線イヤホンで聞いてください。テンポが変わった気がしたら、イヤホンのボタン（再生／一時停止）を1回押すか、画面を2回タップします。',
    simHint: 'スペースキー＝着地、N＝気づいた',
    lockText: '歩いてください',
    lockHint: '2回タップ：テンポが変わった気がした',
    conditions: CONDITIONS, defaultCond: 'up2', questions: QUESTIONS, trialCols: TRIAL_COLS, logCols: LOG_COLS,
    stats: [['sEl', '経過'], ['sCad', '歩調（歩/分）'], ['sBpm', 'テンポ（BPM）'], ['sChg', '基準からの変化'], ['sOff', '着地とビートのずれ'], ['sNot', '気づいた回数']],
    init: init, start: start,
    doneStats: (rec, f) => [
      ['基準テンポ', f.f1(rec.baseBpm) + ' BPM'],
      ['維持のテンポの変化', f.f1(rec.tempoChangePct) + '%'],
      ['維持の歩調の変化', f.f1(rec.cadenceChangePct) + '%'],
      ['ついてきた割合', f.f2(rec.followRatio)],
      ['同期の揃い具合 R', f.f2(rec.syncR)],
      ['気づいた（最初）', rec.noticeCount ? f.f1(rec.firstNoticePct) + '% の時点' : 'なし'],
    ],
  };
})(this);
