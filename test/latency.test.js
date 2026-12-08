// node test/latency.test.js — 机を叩いたときの検出
'use strict';
const assert = require('assert');
const { TapDetector } = require('../src/latency.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('静かなときは反応せず、急な変化で1回だけ反応する', () => {
  const d = new TapDetector({ threshold: 3, refractoryMs: 300 });
  let hits = 0;
  for (let t = 0; t < 1000; t += 10) {
    const z = t === 500 ? 15 : 9.8 + (Math.random() - 0.5) * 0.2; // 500ms で叩いた
    if (d.push(t, 0, 0, z)) hits++;
  }
  // 叩いた直後に値が戻るときの変化は、反応しない時間（300ms）の中なので数えない
  assert.strictEqual(hits, 1);
});

test('反応しない時間を過ぎれば、次の叩きも数える', () => {
  const d = new TapDetector({ threshold: 3, refractoryMs: 300 });
  const hits = [];
  for (let t = 0; t < 2000; t += 10) {
    const z = (t === 500 || t === 1200) ? 15 : 9.8;
    if (d.push(t, 0, 0, z)) hits.push(t);
  }
  assert.deepStrictEqual(hits, [500, 1200]);
});

console.log(`\n${passed} tests passed`);
