/*
 * Plume geometry – shared by the app (docs/plume.js) and the backend (backend/Plume.gs).
 * Keep the two files identical.
 *
 * A plume starts as the full footprint of a source (Prøvestenen or the airport)
 * and is swept downwind, widening only SPREAD degrees on each side.
 * "yes"   = inside that plume
 * "maybe" = inside a wider margin (MAYBE degrees), because the wind is measured
 *           at Kastrup and real wind near the ground wanders a bit
 * "no"    = neither
 */
var Plume = (function () {
  var SPREAD = 8;      // degrees the plume widens on each side
  var MAYBE = 20;      // degrees for the "maybe" margin
  var REACH_KM = 12;   // how far downwind we look

  // Outlines from OpenStreetMap (simplified). [lat, lon]
  var SOURCES = {
    prov: {
      key: "prov", name: "Prøvestenen",
      outline: [[55.6805,12.62491],[55.67403,12.63051],[55.67198,12.63351],[55.67117,12.63233],[55.67023,12.63399],[55.67019,12.63663],[55.6695,12.63672],[55.66811,12.63866],[55.66684,12.63672],[55.66704,12.6409],[55.66817,12.63876],[55.66972,12.63967],[55.6699,12.64349],[55.66713,12.64143],[55.66711,12.64193],[55.67054,12.64494],[55.67,12.64446],[55.67039,12.63649],[55.67063,12.64127],[55.67139,12.64175],[55.67185,12.64467],[55.67092,12.64574],[55.672,12.64483],[55.67426,12.64644],[55.67525,12.64822],[55.6759,12.64769],[55.67608,12.64813],[55.67915,12.64469],[55.67915,12.64044],[55.6765,12.63947],[55.677,12.63631],[55.6757,12.63461],[55.67571,12.63298],[55.6778,12.63514],[55.67775,12.63469],[55.67943,12.63432],[55.67955,12.63517],[55.6789,12.63526],[55.67868,12.6355],[55.6797,12.63551],[55.68042,12.63974],[55.68044,12.63916],[55.68504,12.63557],[55.68167,12.62667],[55.68264,12.62578],[55.6814,12.62625]],
    },
    cph: {
      key: "cph", name: "Lufthavnen",
      outline: [[55.59077,12.59616],[55.58622,12.59949],[55.58635,12.60396],[55.58747,12.60408],[55.58751,12.60765],[55.59128,12.60839],[55.59122,12.61124],[55.59455,12.61153],[55.5946,12.61476],[55.59614,12.61445],[55.59801,12.6219],[55.59915,12.62184],[55.59951,12.62341],[55.60204,12.62117],[55.60065,12.62285],[55.60008,12.62996],[55.60138,12.63629],[55.60361,12.63819],[55.60335,12.64072],[55.60504,12.6443],[55.60379,12.65345],[55.60708,12.65459],[55.60692,12.67443],[55.61088,12.6797],[55.62743,12.67357],[55.63206,12.66417],[55.63189,12.65973],[55.62819,12.6545],[55.62976,12.62604],[55.62067,12.62791],[55.61944,12.63234],[55.61674,12.63059],[55.61427,12.63131],[55.61272,12.62891],[55.61295,12.62563],[55.60967,12.62414],[55.60195,12.61361],[55.60225,12.61176],[55.59983,12.61057],[55.60059,12.60544],[55.59736,12.60488],[55.59611,12.59913],[55.59357,12.59752],[55.59327,12.59903]],
    },
  };

  var R = Math.PI / 180;

  // Flat projection around an origin, in km (accurate enough at this scale)
  function projector(o) {
    var kx = 111.32 * Math.cos(o.lat * R), ky = 110.574;
    return {
      to: function (lat, lon) { return [(lon - o.lon) * kx, (lat - o.lat) * ky]; },
      from: function (x, y) { return [o.lat + y / ky, o.lon + x / kx]; },
    };
  }

  function convexHull(pts) {
    var p = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lower = [], upper = [], i;
    for (i = 0; i < p.length; i++) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p[i]) <= 0) lower.pop();
      lower.push(p[i]);
    }
    for (i = p.length - 1; i >= 0; i--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p[i]) <= 0) upper.pop();
      upper.push(p[i]);
    }
    upper.pop(); lower.pop();
    return lower.concat(upper);
  }

  function inside(pt, poly) {
    var x = pt[0], y = pt[1], c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  function segDist(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    var t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    var x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1];
    return Math.sqrt(x * x + y * y);
  }

  // Prepare each source once: centre, projector and footprint (convex hull, in km)
  Object.keys(SOURCES).forEach(function (k) {
    var s = SOURCES[k], lat = 0, lon = 0;
    s.outline.forEach(function (p) { lat += p[0]; lon += p[1]; });
    s.center = { lat: lat / s.outline.length, lon: lon / s.outline.length };
    s.proj = projector(s.center);
    s.foot = convexHull(s.outline.map(function (p) { return s.proj.to(p[0], p[1]); }));
  });

  // The plume polygon in local km coordinates
  function plumeXY(s, windFrom, km, spread) {
    var down = ((windFrom + 180) % 360) * R;
    var ux = Math.sin(down), uy = Math.cos(down);   // downwind unit vector
    var nx = uy, ny = -ux;                           // perpendicular
    var w = km * Math.tan(spread * R);
    var pts = s.foot.slice();
    s.foot.forEach(function (p) {
      var side = (p[0] * nx + p[1] * ny) >= 0 ? 1 : -1;
      pts.push([p[0] + ux * km + nx * side * w, p[1] + uy * km + ny * side * w]);
    });
    return convexHull(pts);
  }

  function toLatLng(s, xy) { return xy.map(function (p) { return s.proj.from(p[0], p[1]); }); }

  return {
    SPREAD: SPREAD, MAYBE: MAYBE, REACH_KM: REACH_KM, SOURCES: SOURCES,

    /** Footprint of a source as [lat, lon] points */
    footprint: function (key) { var s = SOURCES[key]; return toLatLng(s, s.foot); },

    /** Plume polygon as [lat, lon] points, km long, widening `spread` degrees */
    polygon: function (key, windFrom, km, spread) {
      var s = SOURCES[key];
      return toLatLng(s, plumeXY(s, windFrom, km, spread == null ? SPREAD : spread));
    },

    /**
     * Where is a person relative to a source?
     * Returns { level: "yes"|"maybe"|"no"|null, km, bearing }
     * km = distance to the nearest edge of the source, bearing = from person to its centre.
     */
    relate: function (key, lat, lon, windFrom) {
      var s = SOURCES[key], p = s.proj.to(lat, lon), f = s.foot, d = Infinity;
      for (var i = 0, j = f.length - 1; i < f.length; j = i++) d = Math.min(d, segDist(p, f[j], f[i]));
      if (inside(p, f)) d = 0;
      var brg = (Math.atan2(-p[0], -p[1]) / R + 360) % 360;
      var level = null;
      if (windFrom != null) {
        if (d === 0 || inside(p, plumeXY(s, windFrom, REACH_KM, SPREAD))) level = "yes";
        else if (inside(p, plumeXY(s, windFrom, REACH_KM, MAYBE))) level = "maybe";
        else level = "no";
      }
      return { level: level, km: d, bearing: brg };
    },
  };
})();
