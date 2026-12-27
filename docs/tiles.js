/*
 * The muted background map, shared by index.html and meldinger.html.
 *
 * The colours are toned down (inverted in dark mode) once per tile, when it loads. A CSS filter on the
 * whole map did the same, but the browser then had to redo it on every step while you drag the
 * map, which was the main reason dragging was slow in Firefox on Android.
 *
 * cover (optional): rings of [lat, lon]. Tiles entirely outside it are never loaded.
 */
window.mutedTiles = function (options, cover) {
  "use strict";
  var darkMQ = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  var LIGHT = "saturate(.25) contrast(.92) brightness(1.04)";
  var DARK = "invert(1) hue-rotate(180deg) saturate(.2) brightness(.82) contrast(.9)";
  var canFilter = "filter" in document.createElement("canvas").getContext("2d"); // not in older Safari

  var projected = {}; // the cover's rings in map pixels, per zoom
  function wanted(map, coords, size) {
    if (!cover) return true;
    var rings = projected[coords.z] || (projected[coords.z] = cover.map(function (r) {
      return r.map(function (p) { return map.project(p, coords.z); });
    }));
    var min = L.point(coords.x * size.x, coords.y * size.y), box = L.bounds(min, min.add(size));
    var c = false;
    for (var k = 0; k < rings.length; k++) {
      var r = rings[k];
      for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
        if (L.LineUtil.clipSegment(r[j], r[i], box, false)) return true; // the border runs through the tile
        if ((r[i].y > min.y) !== (r[j].y > min.y) && min.x < (r[j].x - r[i].x) * (min.y - r[i].y) / (r[j].y - r[i].y) + r[i].x) c = !c;
      }
    }
    return c; // no border in it: all inside or all outside
  }

  var Tiles = L.TileLayer.extend({
    createTile: function (coords, done) {
      if (!wanted(this._map, coords, this.getTileSize())) {
        var empty = document.createElement("div");
        setTimeout(function () { done(null, empty); }, 0);
        return empty;
      }
      if (!canFilter) return L.TileLayer.prototype.createTile.call(this, coords, done);
      var tile = document.createElement("canvas"), img = new Image();
      tile.width = tile.height = 256;
      img.onload = function () {
        var ctx = tile.getContext("2d", { willReadFrequently: true }); // small still picture: no need for the GPU
        ctx.filter = darkMQ && darkMQ.matches ? DARK : LIGHT;
        ctx.drawImage(img, 0, 0, 256, 256);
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
