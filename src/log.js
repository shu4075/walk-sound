// log.js — 記録の保存と CSV 書き出し（研究案 A・C・D で共通）
(function (root) {
  'use strict';

  const KEY = 'walksound.v1';

  const Store = {
    load() {
      try {
        const s = root.localStorage && root.localStorage.getItem(KEY);
        if (s) return JSON.parse(s);
      } catch (e) { /* 保存が使えない環境では空から */ }
      return { trials: [], logs: [] };
    },
    save(data) {
      try { root.localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch (e) { return false; }
    },
    clear() {
      try { root.localStorage.removeItem(KEY); } catch (e) { /* なにもしない */ }
    },
  };

  function fmt(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') {
      if (!isFinite(v)) return '';
      return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
    }
    const s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(rows, cols) {
    const lines = [cols.join(',')];
    for (const r of rows) lines.push(cols.map((c) => fmt(r[c])).join(','));
    return lines.join('\n') + '\n';
  }

  // スマホなら共有シート、だめならダウンロード。Excel で文字化けしないよう BOM を付ける
  async function exportCSV(filename, text) {
    const blob = new Blob(['﻿' + text], { type: 'text/csv' });
    try {
      if (typeof File !== 'undefined' && navigator.canShare) {
        const file = new File([blob], filename, { type: 'text/csv' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: filename });
          return 'shared';
        }
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return 'downloaded';
  }

  const Log = { Store: Store, toCSV: toCSV, exportCSV: exportCSV, fmt: fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = Log;
  else root.Log = Log;
})(this);
