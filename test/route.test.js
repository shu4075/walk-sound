// node test/route.test.js — ルートに沿った残りの距離
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Route, RouteTracker, parseGeoJSON } = require('../src/route.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} と ${b} の差が ${tol} より大きい`);

// 東へ 300m → 北へ 200m の L 字のルート（中野あたりの緯度）
const LAT0 = 35.7, LON0 = 139.66;
const mLat = 1 / 111194.9, mLon = 1 / (111194.9 * Math.cos(LAT0 * Math.PI / 180));
const P = (east, north) => [LON0 + east * mLon, LAT0 + north * mLat];
const L = new Route([P(0, 0), P(300, 0), P(300, 200)]);
const at = (east, north) => L.toLocal(LAT0 + north * mLat, LON0 + east * mLon);

test('ルートの長さ', () => near(L.length, 500, 0.5));

test('ルートの上の点：残りの距離', () => {
  let p = at(100, 0);
  near(L.remaining(L.project(p.x, p.y).s), 400, 0.5);
  p = at(300, 50);
  near(L.remaining(L.project(p.x, p.y).s), 150, 0.5);
});

test('ルートから10m外れた点：横にずれても残りの距離は変わらない', () => {
  const p = at(150, 10);
  const pr = L.project(p.x, p.y);
  near(pr.d, 10, 0.2, 'ルートからの距離');
  near(L.remaining(pr.s), 350, 0.5);
});

test('ルートの最初と最後（はみ出した点も端にくっつく）', () => {
  let p = at(-20, 0);
  near(L.remaining(L.project(p.x, p.y).s), 500, 0.5);
  p = at(300, 230);
  assert.strictEqual(L.remaining(L.project(p.x, p.y).s), 0);
});

test('折り返しのあるルート：前回の道のりに近いほうを選ぶ', () => {
  // 東へ 100m 行って、同じ道を西へ 60m 戻る（全部で 160m）
  const U = new Route([P(0, 0), P(100, 0), P(40, 0)]);
  const p = U.toLocal(LAT0, LON0 + 70 * mLon); // 東へ 70m の地点（行きでも帰りでも通る）
  near(U.project(p.x, p.y, 60).s, 70, 0.5, '行き');
  near(U.project(p.x, p.y, 125).s, 130, 0.5, '帰り');
});

test('GPS：精度の悪い値は使わない、5回分をなめらかにする、速さを出す', () => {
  const tr = new RouteTracker(L);
  assert.strictEqual(tr.push({ t: 0, lat: LAT0, lon: LON0 + 10 * mLon, accuracy: 50 }), null);
  // 1.25m/秒で東へ進む。北に ±4m 揺れる
  for (let i = 0; i <= 20; i++) {
    const r = tr.push({ t: i * 1000, lat: LAT0 + (i % 2 ? 4 : -4) * mLat, lon: LON0 + i * 1.25 * mLon, accuracy: 5 });
    assert.ok(r);
  }
  assert.ok(tr.off < 1, '揺れがならされている ' + tr.off);
  near(tr.speed(), 1.25, 0.05, '速さ');
  near(tr.meanSpeed(), 1.25, 0.05, '平均の速さ');
  // なめらかにしたぶん少し遅れる（5回の平均 → 2秒ぶん）
  near(tr.remaining(), 500 - 25 + 2.5, 0.5, '残り');
});

test('仮のルート routes/sample.geojson が読めて、約500m', () => {
  const g = fs.readFileSync(path.join(__dirname, '..', 'routes', 'sample.geojson'), 'utf8');
  const r = new Route(g);
  near(r.length, 500, 15);
  assert.ok(r.name.includes('仮'));
  assert.throws(() => parseGeoJSON({ type: 'Point', coordinates: [0, 0] }));
});

test('pointAt はルートの上の点を返す（にせ GPS 用）', () => {
  const q = L.pointAt(350);
  const p = L.toLocal(q.lat, q.lon);
  near(p.x, 300, 0.1); near(p.y, 50, 0.1);
});

console.log(`\n${passed} tests passed`);
