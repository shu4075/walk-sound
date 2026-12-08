// route.js — ルートの読み込み、現在地をルートに投影、ルートに沿った残りの距離（研究案C）
// 画面に依存しないので Node でもテストできる。
(function (root) {
  'use strict';

  const R_EARTH = 6371000; // m
  const RAD = Math.PI / 180;

  // GeoJSON（LineString、または LineString を含む Feature / FeatureCollection）から [[経度, 緯度], ...] を取り出す
  function parseGeoJSON(g) {
    if (typeof g === 'string') g = JSON.parse(g);
    let name = '';
    const pick = (geom) => {
      if (!geom) return null;
      if (geom.type === 'LineString') return geom.coordinates;
      if (geom.type === 'MultiLineString') return [].concat(...geom.coordinates);
      return null;
    };
    let coords = null;
    if (g.type === 'FeatureCollection') {
      for (const f of g.features || []) {
        coords = pick(f.geometry);
        if (coords) { name = (f.properties && f.properties.name) || ''; break; }
      }
      if (!name && g.name) name = g.name;
    } else if (g.type === 'Feature') {
      coords = pick(g.geometry);
      name = (g.properties && g.properties.name) || '';
    } else {
      coords = pick(g);
    }
    if (!coords || coords.length < 2) throw new Error('ルートの線（LineString）が見つかりません');
    return { name: name, coords: coords.map((c) => [+c[0], +c[1]]) };
  }

  class Route {
    // geo：GeoJSON（オブジェクトか文字列）、または [[経度, 緯度], ...]
    constructor(geo, name) {
      const p = Array.isArray(geo) ? { name: name || '', coords: geo } : parseGeoJSON(geo);
      this.name = name || p.name || '';
      this.coords = p.coords;
      this.lon0 = this.coords[0][0];
      this.lat0 = this.coords[0][1];
      this.kx = Math.cos(this.lat0 * RAD) * R_EARTH * RAD; // 経度1度あたりの m
      this.ky = R_EARTH * RAD;                              // 緯度1度あたりの m
      this.pts = this.coords.map((c) => this.toLocal(c[1], c[0]));
      this.cum = [0];
      for (let i = 1; i < this.pts.length; i++) {
        const a = this.pts[i - 1], b = this.pts[i];
        this.cum.push(this.cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
      }
      this.length = this.cum[this.cum.length - 1];
    }

    // 緯度・経度 → ルートの最初の点を原点にした平面の座標（m）。数km の範囲ならこれで十分
    toLocal(lat, lon) { return { x: (lon - this.lon0) * this.kx, y: (lat - this.lat0) * this.ky }; }
    toLatLon(x, y) { return { lat: this.lat0 + y / this.ky, lon: this.lon0 + x / this.kx }; }

    // 各区間への投影。{ s: 最初からの道のり, d: ルートからの距離, seg }
    candidates(x, y) {
      const out = [];
      for (let i = 1; i < this.pts.length; i++) {
        const a = this.pts[i - 1], b = this.pts[i];
        const vx = b.x - a.x, vy = b.y - a.y;
        const L2 = vx * vx + vy * vy;
        let u = L2 > 0 ? ((x - a.x) * vx + (y - a.y) * vy) / L2 : 0;
        u = Math.max(0, Math.min(1, u));
        const px = a.x + u * vx, py = a.y + u * vy;
        out.push({ s: this.cum[i - 1] + u * Math.sqrt(L2), d: Math.hypot(x - px, y - py), seg: i - 1 });
      }
      return out;
    }

    // 点をルートに投影する。hintS（前回の道のり）を渡すと、折り返しのあるルートで前回に近いほうを選ぶ
    project(x, y, hintS, tolM) {
      const cs = this.candidates(x, y);
      let best = cs[0];
      for (const c of cs) if (c.d < best.d) best = c;
      if (hintS == null || !isFinite(hintS)) return best;
      // 一番近い区間から tolM 以内の区間の中で、前回の道のりに一番近いものを選ぶ
      const tol = tolM != null ? tolM : 15;
      let pick = best;
      for (const c of cs) {
        if (c.d <= best.d + tol && Math.abs(c.s - hintS) < Math.abs(pick.s - hintS)) pick = c;
      }
      return pick;
    }

    remaining(s) { return Math.max(0, this.length - s); }

    // 道のり s の地点（緯度・経度）。シミュレーターのにせ GPS で使う
    pointAt(s) {
      s = Math.max(0, Math.min(this.length, s));
      let i = 1;
      while (i < this.cum.length - 1 && this.cum[i] < s) i++;
      const a = this.pts[i - 1], b = this.pts[i];
      const segL = this.cum[i] - this.cum[i - 1];
      const u = segL > 0 ? (s - this.cum[i - 1]) / segL : 0;
      return this.toLatLon(a.x + u * (b.x - a.x), a.y + u * (b.y - a.y));
    }
  }

  // GPS の値を受け取り、なめらかにして残りの距離と速さを出す
  class RouteTracker {
    constructor(route, opt) {
      opt = opt || {};
      this.route = route;
      this.maxAccuracy = opt.maxAccuracy != null ? opt.maxAccuracy : 30; // m：これより悪い値は使わない
      this.smoothN = opt.smoothN != null ? opt.smoothN : 5;              // 直近何回分を平均するか
      this.speedWindowMs = opt.speedWindowMs != null ? opt.speedWindowMs : 10000;
      this.reset();
    }

    reset() {
      this.buf = [];       // なめらかにする前の位置 {x, y}
      this.hist = [];      // {t, s}
      this.s = NaN;
      this.off = NaN;
      this.last = null;
      this.rejected = 0;
      this.firstFull = null; // なめらかにする分がそろった最初の {t, s}
      this.all = [];         // なめらかにした {t, s} を全部（最大 600）。最初の1分の平均の速さに使う
    }

    // fix = { t（ms）, lat, lon, accuracy（m） }。使えない値なら null
    push(fix) {
      if (!fix || !isFinite(fix.lat) || !isFinite(fix.lon)) return null;
      if (fix.accuracy != null && fix.accuracy > this.maxAccuracy) { this.rejected++; return null; }
      const p = this.route.toLocal(fix.lat, fix.lon);
      this.buf.push(p);
      if (this.buf.length > this.smoothN) this.buf.shift();
      let x = 0, y = 0;
      for (const q of this.buf) { x += q.x; y += q.y; }
      x /= this.buf.length; y /= this.buf.length;
      const pr = this.route.project(x, y, isFinite(this.s) ? this.s : null);
      this.s = pr.s;
      this.off = pr.d;
      // 速さは、なめらかにする分（smoothN 回）がそろってから測る。そろう前は平均が遅れて動き、速さが小さく出るため
      if (this.buf.length >= this.smoothN) {
        this.hist.push({ t: fix.t, s: pr.s });
        if (!this.firstFull) this.firstFull = { t: fix.t, s: pr.s };
        this.all.push({ t: fix.t, s: pr.s });
        if (this.all.length > 600) this.all.shift();
      }
      while (this.hist.length > 2 && fix.t - this.hist[1].t >= this.speedWindowMs) this.hist.shift();
      this.last = { t: fix.t, s: pr.s, off: pr.d, remaining: this.route.remaining(pr.s), accuracy: fix.accuracy, lat: fix.lat, lon: fix.lon };
      return this.last;
    }

    // 測り始めて（なめらかにする分がそろって）からの平均の速さ（m/秒）。
    // 最初と最後の2点だけだと GPS の揺れの影響が大きいので、全部の点に直線をあてはめた傾きを使う
    meanSpeed() {
      const a = this.all;
      if (a.length < 2) return NaN;
      const n = a.length;
      let mt = 0, ms = 0;
      for (const p of a) { mt += p.t; ms += p.s; }
      mt /= n; ms /= n;
      let num = 0, den = 0;
      for (const p of a) { num += (p.t - mt) * (p.s - ms); den += (p.t - mt) * (p.t - mt); }
      return den > 0 ? Math.max(0, num / den * 1000) : NaN;
    }

    remaining() { return isFinite(this.s) ? this.route.remaining(this.s) : NaN; }

    // ルートに沿って進む速さ（m/秒）。直近 speedWindowMs の進み。分からなければ NaN
    speed() {
      if (this.hist.length < 2) return NaN;
      const a = this.hist[0], b = this.hist[this.hist.length - 1];
      const dt = (b.t - a.t) / 1000;
      if (dt < 2) return NaN;
      return Math.max(0, (b.s - a.s) / dt);
    }
  }

  const RouteMath = { Route: Route, RouteTracker: RouteTracker, parseGeoJSON: parseGeoJSON };
  if (typeof module !== 'undefined' && module.exports) module.exports = RouteMath;
  else root.RouteMath = RouteMath;
})(this);
