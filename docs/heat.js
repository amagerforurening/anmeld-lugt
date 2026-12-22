/* Heatmaps for the reports map (meldinger.html).
   Works on a grid of 125 m squares over Amager and the waters around it.

   Heat.rays(list)    – "Hvor kommer lugten fra": each report sends a narrow cone upwind, the way the
                        smell came from. The cone widens a little with distance, because the wind is
                        measured at Kastrup and turns near the ground. Where many cones overlap, the
                        lines cross: that is the most likely source.
   Heat.density(list) – "Hvor lugter det mest": a soft blob around every report.
   Heat.image(grid)   – a small canvas (one pixel per square) to lay over the map.
   Heat.hottest(grid) – the square with the most heat. */
var Heat = (function () {
  "use strict";
  var O = { lat: 55.65, lon: 12.62 };
  var KX = 111.32 * Math.cos(O.lat * Math.PI / 180), KY = 110.57; // km per degree
  var X0 = -15, X1 = 15, Y0 = -13, Y1 = 13, CELL = 0.125;
  var COLS = Math.round((X1 - X0) / CELL), ROWS = Math.round((Y1 - Y0) / CELL);
  var RAD = Math.PI / 180;

  function toXY(lat, lon) { return [(lon - O.lon) * KX, (lat - O.lat) * KY]; }
  function toLL(x, y) { return { lat: O.lat + y / KY, lon: O.lon + x / KX }; }
  // row 0 is the top (north) edge, so the grid reads like an image
  function cellX(i) { return X0 + (i + 0.5) * CELL; }
  function cellY(j) { return Y1 - (j + 0.5) * CELL; }
  function col(x) { return Math.floor((x - X0) / CELL); }
  function row(y) { return Math.floor((Y1 - y) / CELL); }
  function clampI(v, n) { return Math.max(0, Math.min(n - 1, v)); }

  var LEN = 12; // km: how far upwind a line reaches
  // Far away the direction is less certain; count those squares a bit less
  function fall(d) { return d < 3 ? 1 : Math.max(0.3, 1 - (d - 3) / 12); }
  function usable(r) { return r.wd != null && r.ws != null && r.ws >= 1 && isFinite(r.wd); }

  function rays(list) {
    var g = new Float32Array(COLS * ROWS), used = 0;
    // Reports from the same square with the same wind draw the same cone: draw it once, weighted.
    var groups = {};
    list.forEach(function (r) {
      if (!usable(r)) return;
      used++;
      var k = r.lat + "," + r.lon + "," + Math.round(r.wd) + "," + (r.ws < 2 ? 0 : 1);
      if (groups[k]) groups[k].n++;
      else groups[k] = { lat: r.lat, lon: r.lon, wd: Math.round(r.wd), light: r.ws < 2, n: 1 };
    });
    Object.keys(groups).forEach(function (key) {
      var r = groups[key], o = toXY(r.lat, r.lon);
      var sig = r.light ? 12 : 7;         // degrees; light wind wanders more
      var half = 2.5 * sig, tanHalf = Math.tan(half * RAD);
      var ux = Math.sin(r.wd * RAD), uy = Math.cos(r.wd * RAD); // unit vector pointing upwind
      var k2 = 1 / (2 * (sig * RAD) * (sig * RAD));
      // bounding box of the cone
      var xs = [o[0]], ys = [o[1]];
      for (var a = -half; a <= half; a += half / 2) {
        var t = (r.wd + a) * RAD;
        xs.push(o[0] + Math.sin(t) * LEN); ys.push(o[1] + Math.cos(t) * LEN);
      }
      var i0 = clampI(col(Math.min.apply(null, xs)), COLS), i1 = clampI(col(Math.max.apply(null, xs)), COLS);
      var j0 = clampI(row(Math.max.apply(null, ys)), ROWS), j1 = clampI(row(Math.min.apply(null, ys)), ROWS);
      for (var j = j0; j <= j1; j++) {
        var dy = cellY(j) - o[1], base = j * COLS;
        for (var i = i0; i <= i1; i++) {
          var dx = cellX(i) - o[0];
          var along = dx * ux + dy * uy;               // km upwind
          if (along <= 0) continue;
          var perp = dx * uy - dy * ux;                // km to the side
          var ap = perp < 0 ? -perp : perp;
          if (ap > along * tanHalf) continue;          // outside the cone
          var d2 = along * along + perp * perp;
          if (d2 < 0.04 || d2 > LEN * LEN) continue;
          var ang = Math.atan(ap / along);             // radians off the centre line
          g[base + i] += r.n * Math.exp(-ang * ang * k2) * fall(Math.sqrt(d2));
        }
      }
    });
    return { grid: smooth(g), used: used };
  }

  function density(list) {
    var g = new Float32Array(COLS * ROWS), SIG = 0.3, R = 3 * SIG, s2 = 2 * SIG * SIG;
    list.forEach(function (r) {
      var o = toXY(r.lat, r.lon);
      var i0 = clampI(col(o[0] - R), COLS), i1 = clampI(col(o[0] + R), COLS);
      var j0 = clampI(row(o[1] + R), ROWS), j1 = clampI(row(o[1] - R), ROWS);
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        var dx = cellX(i) - o[0], dy = cellY(j) - o[1];
        g[j * COLS + i] += Math.exp(-(dx * dx + dy * dy) / s2);
      }
    });
    return { grid: g, used: list.length };
  }

  // One gentle 3×3 blur, so the squares don't show
  function smooth(g) {
    var out = new Float32Array(g.length);
    for (var j = 0; j < ROWS; j++) for (var i = 0; i < COLS; i++) {
      var s = 0, n = 0;
      for (var b = -1; b <= 1; b++) for (var a = -1; a <= 1; a++) {
        var ii = i + a, jj = j + b;
        if (ii < 0 || jj < 0 || ii >= COLS || jj >= ROWS) continue;
        var w = (a === 0 && b === 0) ? 4 : (a === 0 || b === 0) ? 2 : 1;
        s += g[jj * COLS + ii] * w; n += w;
      }
      out[j * COLS + i] = s / n;
    }
    return out;
  }

  function hottest(g) {
    var best = -1, at = 0;
    for (var k = 0; k < g.length; k++) if (g[k] > best) { best = g[k]; at = k; }
    var i = at % COLS, j = Math.floor(at / COLS), ll = toLL(cellX(i), cellY(j));
    return { lat: ll.lat, lon: ll.lon, value: best };
  }

  // Up to n separate hot spots, each at least minKm from the others and at least minFrac of the hottest
  function peaks(g, n, minKm, minFrac) {
    var out = [], max = 0, k;
    for (k = 0; k < g.length; k++) if (g[k] > max) max = g[k];
    if (!max) return out;
    var order = [];
    for (k = 0; k < g.length; k++) if (g[k] >= max * minFrac) order.push(k);
    order.sort(function (a, b) { return g[b] - g[a]; });
    for (var q = 0; q < order.length && out.length < n; q++) {
      var idx = order[q], ci = idx % COLS, cj = Math.floor(idx / COLS), x = cellX(ci), y = cellY(cj), near = false;
      for (var p = 0; p < out.length; p++) if (Math.hypot(out[p].x - x, out[p].y - y) < minKm) { near = true; break; }
      if (near) continue;
      if (out.length && (!localMax(g, ci, cj, 6) || !separate(g, out, x, y, g[idx]))) continue;
      var ll = toLL(x, y);
      out.push({ x: x, y: y, lat: ll.lat, lon: ll.lon, value: g[idx], share: g[idx] / max });
    }
    return out;
  }

  // Do lines from different directions really meet at this point? (at least 3 lines, at least 20° apart)
  function crosses(lat, lon, list) {
    var p = toXY(lat, lon), dirs = [];
    list.forEach(function (r) {
      if (!usable(r)) return;
      var o = toXY(r.lat, r.lon), dx = p[0] - o[0], dy = p[1] - o[1], d = Math.sqrt(dx * dx + dy * dy);
      if (d < 0.2 || d > LEN) return;
      var diff = ((Math.atan2(dx, dy) / RAD - r.wd) % 360 + 540) % 360 - 180;
      if (Math.abs(diff) <= 15) dirs.push(r.wd);
    });
    if (dirs.length < 3) return false;
    for (var i = 0; i < dirs.length; i++) for (var j = i + 1; j < dirs.length; j++) {
      var dd = Math.abs(((dirs[i] - dirs[j]) % 360 + 540) % 360 - 180);
      if (dd >= 20) return true;
    }
    return false;
  }

  function localMax(g, ci, cj, r) {
    var v = g[cj * COLS + ci];
    for (var b = -r; b <= r; b++) for (var a = -r; a <= r; a++) {
      var i = ci + a, j = cj + b;
      if (i >= 0 && j >= 0 && i < COLS && j < ROWS && g[j * COLS + i] > v) return false;
    }
    return true;
  }
  // A separate crossing has a clear dip between it and every stronger one (not just the edge of the same hill)
  function separate(g, found, x, y, v) {
    for (var p = 0; p < found.length; p++) {
      var low = Infinity;
      for (var t = 0.1; t < 0.95; t += 0.025) {
        var sx = x + (found[p].x - x) * t, sy = y + (found[p].y - y) * t;
        var i = clampI(col(sx), COLS), j = clampI(row(sy), ROWS);
        low = Math.min(low, g[j * COLS + i]);
      }
      if (low > v * 0.6) return false;
    }
    return true;
  }

  // Pale yellow → orange → red → deep crimson
  var STOPS = [[0, 255, 236, 150], [0.35, 253, 174, 60], [0.62, 240, 70, 35], [0.85, 190, 10, 50], [1, 120, 0, 70]];
  function ramp(v) {
    for (var k = 1; k < STOPS.length; k++) if (v <= STOPS[k][0]) {
      var a = STOPS[k - 1], b = STOPS[k], t = (v - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
    }
    return STOPS[STOPS.length - 1].slice(1);
  }

  // power > 1 makes the strongest spots (the crossings) stand out more from single lines
  function image(g, power) {
    var max = 0;
    for (var k = 0; k < g.length; k++) if (g[k] > max) max = g[k];
    var c = document.createElement("canvas");
    c.width = COLS; c.height = ROWS;
    var ctx = c.getContext("2d"), img = ctx.createImageData(COLS, ROWS), px = img.data;
    if (max > 0) for (k = 0; k < g.length; k++) {
      var v = Math.pow(g[k] / max, power || 1);
      if (v < 0.03) continue;
      var rgb = ramp(v);
      px[k * 4] = rgb[0]; px[k * 4 + 1] = rgb[1]; px[k * 4 + 2] = rgb[2];
      px[k * 4 + 3] = Math.round(255 * Math.min(0.88, 0.25 + v * 0.75) * Math.min(1, v * 6));
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  function bounds() { var a = toLL(X0, Y0), b = toLL(X1, Y1); return [[a.lat, a.lon], [b.lat, b.lon]]; }

  return { rays: rays, density: density, image: image, hottest: hottest, peaks: peaks, crosses: crosses, bounds: bounds, usable: usable, ramp: ramp, LEN: LEN };
})();
