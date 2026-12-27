/*
 * The muted background map, shared by index.html and meldinger.html.
 *
 * The colours are toned down (inverted in dark mode) once per tile, when it loads. A CSS filter on the
 * whole map did the same, but the browser then had to redo it on every step while you drag the
 * map, which was the main reason dragging was slow in Firefox on Android.
 *
 * cover (optional): rings of [lat, lon]. Tiles entirely outside it are never loaded, and tiles on
 * its border are cut along it, so what shows outside is the background colour of the map element.
 */
window.mutedTiles = function (options, cover) {
  "use strict";
  var darkMQ = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  var LIGHT = "saturate(.25) contrast(.92) brightness(1.04)";
  var DARK = "invert(1) hue-rotate(180deg) saturate(.2) brightness(.82) contrast(.9)";
  var canFilter = "filter" in document.createElement("canvas").getContext("2d"); // not in older Safari

  var projected = {}; // the cover's rings in map pixels, per zoom
  function rings(map, z) {
    return projected[z] || (projected[z] = cover.map(function (r) {
      return r.map(function (p) { return map.project(p, z); });
    }));
  }
  // Where is a tile? "in", "out", or "edge" when the border runs through it
  function place(map, coords, size) {
    if (!cover) return "in";
    var min = L.point(coords.x * size.x, coords.y * size.y), c = false;
    var near = L.bounds(min.subtract([2, 2]), min.add(size).add([2, 2])); // room for the border line
    var all = rings(map, coords.z);
    for (var k = 0; k < all.length; k++) {
      var r = all[k];
      for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
        if (L.LineUtil.clipSegment(r[j], r[i], near, false)) return "edge";
        if ((r[i].y > min.y) !== (r[j].y > min.y) && min.x < (r[j].x - r[i].x) * (min.y - r[i].y) / (r[j].y - r[i].y) + r[i].x) c = !c;
      }
    }
    return c ? "in" : "out";
  }
  function trace(ctx, map, coords, size) {
    ctx.beginPath();
    rings(map, coords.z).forEach(function (r) {
      r.forEach(function (p, i) { ctx[i ? "lineTo" : "moveTo"](p.x - coords.x * size.x, p.y - coords.y * size.y); });
      ctx.closePath();
    });
  }

  var Tiles = L.TileLayer.extend({
    createTile: function (coords, done) {
      var map = this._map, size = this.getTileSize(), where = place(map, coords, size);
      if (where === "out") {
        var empty = document.createElement("div");
        setTimeout(function () { done(null, empty); }, 0);
        return empty;
      }
      if (where === "in" && !canFilter) return L.TileLayer.prototype.createTile.call(this, coords, done);
      var tile = document.createElement("canvas"), img = new Image(), k = where === "edge" ? 2 : 1; // sharper border line
      tile.width = tile.height = 256 * k;
      img.onload = function () {
        var ctx = tile.getContext("2d", { willReadFrequently: true }); // small still picture: no need for the GPU
        var dark = canFilter && darkMQ && darkMQ.matches;
        ctx.scale(k, k);
        ctx.save();
        // Cut the map itself along the border. A grey cover on top would lag behind a fast drag.
        if (where === "edge") { trace(ctx, map, coords, size); ctx.clip("evenodd"); }
        if (canFilter) ctx.filter = dark ? DARK : LIGHT;
        ctx.drawImage(img, 0, 0, 256, 256);
        ctx.restore();
        if (where === "edge") {
          trace(ctx, map, coords, size);
          ctx.setLineDash([6, 5]);
          ctx.lineWidth = 2;
          ctx.strokeStyle = dark ? "rgba(132,150,159,.8)" : "rgba(54,73,85,.8)";
          ctx.stroke();
        }
        done(null, tile);
      };
      img.onerror = function () { done(new Error("tile"), tile); };
      img.alt = "";
      img.src = this.getTileUrl(coords);
      return tile;
    },
  });
  var layer = new Tiles("https://tile.openstreetmap.org/{z}/{x}/{y}.png", L.extend({
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }, options));
  layer.on("add", function () { if (!canFilter) this._map.getContainer().classList.add("css-filter"); });
  if (canFilter && darkMQ && darkMQ.addEventListener) darkMQ.addEventListener("change", function () { layer.redraw(); });
  return layer;
};
