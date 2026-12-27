(function () {
  "use strict";

  var CFG = window.APP_CONFIG || {};
  // Sources and plume geometry live in plume.js (shared with the backend)
  var PROV = Plume.SOURCES.prov.center;
  var CPH = Plume.SOURCES.cph.center;
  var CALM = 1.0;          // m/s – below this the direction means little
  var DMI = "https://opendataapi.dmi.dk/v2/metObs/collections/observation/items?period=latest&stationId=06180&parameterId=";

  var $ = function (id) { return document.getElementById(id); };

  // ================= quiet spam signals (sent with each report, see SETUP.md) =================
  // Nothing here changes what a person sees or does. The server only uses these to decide
  // whether a report looks automated; a suspicious report is saved but not emailed.
  // Phones: move the map legend into the top of the panel so the map isn't crowded
  (function () {
    var mq = window.matchMedia("(max-width: 899px)");
    var legend = $("legend"), mapHome = legend.parentNode, mapNext = legend.nextSibling;
    function place() {
      var head = $("sheetHead");
      if (mq.matches && head) {
        head.appendChild(legend);
        legend.classList.add("in-sheet");
      } else {
        mapHome.insertBefore(legend, mapNext);
        legend.classList.remove("in-sheet");
      }
    }
    place();
    if (mq.addEventListener) mq.addEventListener("change", place); else if (mq.addListener) mq.addListener(place);
  })();

  var guard = (function () {
    var t0 = Date.now(), taps = 0, token = null, tokenAt = 0, tokenReq = null;
    function count() { if (taps < 9999) taps++; }
    ["pointerdown", "keydown", "touchstart"].forEach(function (ev) {
      document.addEventListener(ev, count, { passive: true, capture: true });
    });
    // A random id kept on this phone, so the server can limit reports per device
    var device = "";
    try {
      device = localStorage.getItem("anmeldlugt.device") || "";
      if (!/^[a-f0-9]{32}$/.test(device)) {
        var b = new Uint8Array(16); crypto.getRandomValues(b);
        device = Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
        localStorage.setItem("anmeldlugt.device", device);
      }
    } catch (e) { device = ""; }

    // Signed timestamp from the server, fetched when the page opens
    function fetchToken() {
      if (!CFG.ENDPOINT || CFG.ENDPOINT.indexOf("http") !== 0) return Promise.resolve();
      tokenReq = fetch(CFG.ENDPOINT + "?t=" + Date.now(), { redirect: "follow" })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j && j.token) { token = j.token; tokenAt = Date.now(); } })
        .catch(function () {})
        .then(function () { tokenReq = null; });
      return tokenReq;
    }
    fetchToken();
    // Before sending: make sure there is a fresh token, but never hold the person up long
    function ready() {
      if (token && Date.now() - tokenAt < 6 * 3600000) return Promise.resolve();
      var wait = tokenReq || fetchToken();
      return Promise.race([wait, new Promise(function (r) { setTimeout(r, 3500); })]);
    }
    function signals() {
      return { k: token, d: device, e: Date.now() - t0, i: taps, w: navigator.webdriver === true };
    }
    return { ready: ready, signals: signals };
  })();
  var state = { pos: null, wind: null, windAt: 0 };
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var darkMQ = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;

  // ================= geometry =================
  function rad(d) { return d * Math.PI / 180; }
  function deg(r) { return r * 180 / Math.PI; }
  function bearing(a, b) {
    var dLon = rad(b.lon - a.lon);
    var y = Math.sin(dLon) * Math.cos(rad(b.lat));
    var x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }
  function distKm(a, b) {
    var dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }
  function dest(p, brg, km) {
    var d = km / 6371, t = rad(brg), la = rad(p.lat), lo = rad(p.lon);
    var la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
    var lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    return [deg(la2), deg(lo2)];
  }
  var DIR16 = ["nord", "nordnordøst", "nordøst", "østnordøst", "øst", "østsydøst", "sydøst", "sydsydøst",
               "syd", "sydsydvest", "sydvest", "vestsydvest", "vest", "vestnordvest", "nordvest", "nordnordvest"];
  var DIR8 = ["nord", "nordøst", "øst", "sydøst", "syd", "sydvest", "vest", "nordvest"];
  function dir16(d) { return DIR16[Math.round(d / 22.5) % 16]; }
  function dir8(d) { return DIR8[Math.round(d / 45) % 8]; }
  function beaufortWord(ms) {
    if (ms < 0.3) return "stille";
    if (ms < 1.6) return "næsten stille";
    if (ms < 3.4) return "svag vind";
    if (ms < 5.5) return "let vind";
    if (ms < 8) return "jævn vind";
    if (ms < 10.8) return "frisk vind";
    if (ms < 13.9) return "hård vind";
    return "kraftig vind";
  }
  function fmt(n, d) { return n.toFixed(d).replace(".", ","); }

  // ================= map =================
  // ================= bottom sheet (phones) =================
  // The map fills the screen; the panel sits on top at one of three heights:
  // peek (mostly map), half, full. Drag the handle, or the content when it is scrolled to the top.
  var sheetCtl = (function () {
    var mq = window.matchMedia("(max-width: 899px)");
    var sheet = $("sheet"), head = $("sheetHead"), body = $("sheetBody"), root = document.documentElement;
    var state = "half", top = 0, drag = null, lastDragEnd = 0, listener = null;
    // Moved directly: a CSS variable on <html> would make the browser restyle the whole page on every step
    var riders = [$("locateFab")];

    function tops() {
      var H = window.innerHeight;
      return {
        full: Math.round(Math.max(64, H * 0.1)),
        half: Math.round(H * 0.5),
        peek: Math.round(Math.max(H * 0.62, H - (head.offsetHeight + 130))),
      };
    }
    function apply(t, animate) {
      top = t;
      sheet.classList.toggle("animate", !!animate);
      sheet.style.top = t + "px";
      riders.forEach(function (el) { el.style.bottom = Math.max(0, window.innerHeight - t) + (el === riders[0] ? 12 : 0) + "px"; });
    }
    function changed(moving) { if (listener) listener(moving); }
    function set(name, animate) {
      if (!mq.matches) return;
      state = name;
      sheet.setAttribute("data-state", name);
      root.setAttribute("data-sheet", name);
      apply(tops()[name], animate !== false);
      changed(false);
    }
    function cover() { return mq.matches ? Math.max(0, window.innerHeight - top) : 0; }
    function reveal() { if (mq.matches && state === "peek") set("half"); }

    function start(y, target) {
      drag = { y0: y, top0: top, inHead: head.contains(target), decided: false, active: false, lastY: y, lastT: Date.now(), v: 0 };
    }
    function move(y, e) {
      if (!drag) return;
      var dy = y - drag.y0;
      if (!drag.decided) {
        if (Math.abs(dy) < 6) return;
        drag.decided = true;
        // Handle: always drag. Content: up = grow the sheet first; down = only when scrolled to the top
        drag.active = drag.inHead || (dy < 0 && state !== "full") || (dy > 0 && body.scrollTop <= 0);
        if (drag.active) { root.classList.add("sheet-dragging"); changed(true); }
      }
      if (!drag.active) return;
      if (e && e.cancelable) e.preventDefault();
      var T = tops(), now = Date.now();
      drag.v = (y - drag.lastY) / Math.max(1, now - drag.lastT);
      drag.lastY = y; drag.lastT = now;
      apply(Math.min(T.peek + 40, Math.max(T.full - 30, drag.top0 + dy)), false);
    }
    function end() {
      if (!drag) return;
      var d = drag; drag = null;
      root.classList.remove("sheet-dragging");
      if (!d.active) return;
      lastDragEnd = Date.now();
      var T = tops(), names = ["full", "half", "peek"], pick;
      if (Math.abs(d.v) > 0.4) {
        // A flick goes to the next position in that direction
        var cands = names.filter(function (n) { return d.v < 0 ? T[n] < top - 8 : T[n] > top + 8; });
        cands.sort(function (a, b) { return Math.abs(T[a] - top) - Math.abs(T[b] - top); });
        pick = cands[0] || (d.v < 0 ? "full" : "peek");
      } else {
        names.sort(function (a, b) { return Math.abs(T[a] - top) - Math.abs(T[b] - top); });
        pick = names[0];
      }
      set(pick);
    }

    // Touch: non-passive move, so we can stop the page from scrolling while the sheet moves
    sheet.addEventListener("touchstart", function (e) {
      if (mq.matches && e.touches.length === 1) start(e.touches[0].clientY, e.target);
    }, { passive: true });
    sheet.addEventListener("touchmove", function (e) {
      if (drag && e.touches.length === 1) move(e.touches[0].clientY, e);
    }, { passive: false });
    sheet.addEventListener("touchend", end);
    sheet.addEventListener("touchcancel", end);
    // Mouse (narrow desktop windows): drag the handle area
    head.addEventListener("pointerdown", function (e) {
      if (!mq.matches || e.pointerType !== "mouse") return;
      start(e.clientY, e.target);
      function mm(ev) { move(ev.clientY, ev); }
      function mu() { window.removeEventListener("pointermove", mm); window.removeEventListener("pointerup", mu); end(); }
      window.addEventListener("pointermove", mm); window.addEventListener("pointerup", mu);
    });
    // Tap (or Enter) on the handle steps between the positions
    $("grabber").addEventListener("click", function () {
      if (!mq.matches || Date.now() - lastDragEnd < 400) return;
      set(state === "peek" ? "half" : state === "half" ? "full" : "half");
    });
    // Typing needs room: open fully when a text field gets focus
    body.addEventListener("focusin", function (e) {
      if (mq.matches && state !== "full" && e.target.matches('input[type="text"], input[type="email"], input[type="tel"], input[type="datetime-local"], textarea')) set("full");
    });

    function layout() {
      if (mq.matches) set(state, false);
      else { sheet.style.top = ""; sheet.classList.remove("animate"); riders.forEach(function (el) { el.style.bottom = ""; }); top = 0; changed(false); }
    }
    window.addEventListener("resize", layout);
    if (mq.addEventListener) mq.addEventListener("change", layout); else if (mq.addListener) mq.addListener(layout);
    layout();

    return { set: set, cover: cover, reveal: reveal, isPhone: function () { return mq.matches; },
      isFull: function () { return mq.matches && state === "full"; },
      onChange: function (fn) { listener = fn; },
      ride: function (el) { riders.push(el); layout(); } };
  })();

  var map = L.map("map", {
    zoomControl: false,
    attributionControl: true,
    tap: true,
    zoomSnap: 0.25,
    minZoom: 10, // the whole area fits; there is nothing to see further out
    // Shapes on one canvas: moving the map just slides a finished picture. As SVG they were
    // redrawn on every step, which is slow on phones, above all in Firefox.
    renderer: L.canvas({ padding: 0.25 }),
  });
  // Start with both Prøvestenen and the airport in view, clear of the overlays
  map.fitBounds(L.latLngBounds(Plume.footprint("prov").concat(Plume.footprint("cph"))), {
    paddingTopLeft: [24, sheetCtl.isPhone() ? 70 : 130], paddingBottomRight: [24, sheetCtl.isPhone() ? sheetCtl.cover() + 24 : 70],
  });
  map.attributionControl.setPrefix(false);
  sheetCtl.ride(map.getContainer().querySelector(".leaflet-bottom.leaflet-right"));

  // OpenStreetMap's own tiles: free, no key. Only for the area you can report from (see tiles.js)
  mutedTiles({}, Kommune.COVER).addTo(map);

  // Source labels
  function label(src, cls) {
    L.marker([src.center.lat, src.center.lon], {
      icon: L.divIcon({ className: "", html: '<div class="src-pin ' + cls + '"><span></span>' + src.name + "</div>", iconSize: [120, 26], iconAnchor: [60, 13] }),
      keyboard: false, interactive: false, zIndexOffset: 500,
    }).addTo(map);
  }
  label(Plume.SOURCES.prov, "prov");
  label(Plume.SOURCES.cph, "cph");

  // Grey out everywhere you can't report from (same outline as the backend checks)
  var outsideLayer = L.polygon([[[-85, -400], [-85, 400], [85, 400], [85, -400]]].concat(Kommune.COVER), {
    weight: 2, dashArray: "6 5", fillRule: "evenodd", interactive: false,
  }).addTo(map);
  function styleOutside() {
    var dark = darkMQ && darkMQ.matches;
    outsideLayer.setStyle({ color: dark ? "#84969f" : "#364955", opacity: 0.8, fillColor: dark ? "#263239" : "#c3ccd1", fillOpacity: 1 }); // same colour as #map in style.css
    outsideLayer.bringToBack();
  }
  styleOutside();
  // Say why, once you zoom out or move the map away from the area
  function refreshCoverNote() {
    var size = map.getSize(), visible = Math.max(80, size.y - sheetCtl.cover());
    var c = map.containerPointToLatLng([size.x / 2, visible / 2]);
    $("coverNote").hidden = map.getZoom() > 10.5 && Kommune.covers(c.lat, c.lng);
  }
  map.on("moveend zoomend resize", refreshCoverNote);
  // Dragged so far that only grey is left? Go back to the area
  var coverBounds = L.latLngBounds(Kommune.COVER[0]);
  map.on("moveend", function () {
    var size = map.getSize(), visible = Math.max(80, size.y - sheetCtl.cover());
    var seen = L.latLngBounds(map.containerPointToLatLng([0, visible]), map.containerPointToLatLng([size.x, 0]));
    if (!seen.intersects(coverBounds)) map.fitBounds(coverBounds, { paddingTopLeft: [10, 70], paddingBottomRight: [10, sheetCtl.cover() + 10] });
  });
  refreshCoverNote();

  var footLayer = L.layerGroup().addTo(map);
  var coneLayer = L.layerGroup().addTo(map);
  var plumeLayer = L.layerGroup().addTo(map);
  var youMarker = null, accCircle = null, youLine = null;

  function colors() {
    var dark = darkMQ && darkMQ.matches;
    return { prov: dark ? "#f472d0" : "#b5179e", cph: dark ? "#f5c451" : "#c98a00" };
  }
  function drawFootprints() {
    footLayer.clearLayers();
    var c = colors();
    ["prov", "cph"].forEach(function (k) {
      L.polygon(Plume.footprint(k), { color: c[k], weight: 1.5, opacity: 0.8, fillColor: c[k], fillOpacity: 0.18, interactive: false }).addTo(footLayer);
    });
  }
  drawFootprints();

  function drawPlume() {
    plumeLayer.clearLayers();
    var w = state.wind;
    if (!w || w.speed < CALM) { $("legend").hidden = true; return; }
    var c = colors();
    ["prov", "cph"].forEach(function (k) {
      // Several lengths on top of each other: strongest near the source, fading with distance
      [1.5, 3, 4.5, 6, 8].forEach(function (km) {
        L.polygon(Plume.polygon(k, w.dir, km), { stroke: false, fillColor: c[k], fillOpacity: 0.07, interactive: false }).addTo(plumeLayer);
      });
      L.polygon(Plume.polygon(k, w.dir, 8), { color: c[k], weight: 1.2, opacity: 0.5, dashArray: "3 6", fill: false, interactive: false }).addTo(plumeLayer);
    });
    $("legend").hidden = false;
  }
  if (darkMQ && darkMQ.addEventListener) darkMQ.addEventListener("change", function () { styleOutside(); drawFootprints(); drawPlume(); drawCone(); });

  // Narrow cone from you, pointing upwind: where the smell most likely comes from.
  // Brightest along the centre line, fading out to +/- CONE_HALF degrees.
  var CONE_HALF = 6, CONE_KM = 10;
  function drawCone() {
    coneLayer.clearLayers();
    var w = state.wind, p = state.pos;
    var show = !!(p && w && w.speed >= CALM);
    $("legendCone").hidden = !show;
    if (!show) return;
    var blue = darkMQ && darkMQ.matches ? "#5b8cff" : "#2563eb";
    [CONE_HALF, CONE_HALF * 0.66, CONE_HALF * 0.33].forEach(function (half) {
      var pts = [[p.lat, p.lon]];
      for (var a = -half; a <= half + 0.01; a += half / 4) pts.push(dest(p, w.dir + a, CONE_KM));
      L.polygon(pts, { stroke: false, fillColor: blue, fillOpacity: 0.13, interactive: false }).addTo(coneLayer);
    });
    L.polyline([[p.lat, p.lon], dest(p, w.dir, CONE_KM)], { color: blue, weight: 2, opacity: 0.7, dashArray: "1 6", lineCap: "round", interactive: false }).addTo(coneLayer);
  }

  function placeYou(fit) {
    var p = state.pos;
    var ll = [p.lat, p.lon];
    if (!youMarker) {
      youMarker = L.marker(ll, {
        icon: L.divIcon({ className: "", html: '<div class="you-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
        draggable: true, zIndexOffset: 1000, title: "Dig – træk for at flytte", alt: "Din position",
      }).addTo(map);
      youMarker.on("dragend", function () {
        var q = youMarker.getLatLng();
        setPos(q.lat, q.lng, null, "kort");
      });
    } else {
      youMarker.setLatLng(ll);
    }
    if (accCircle) { map.removeLayer(accCircle); accCircle = null; }
    if (p.source === "gps" && p.acc && p.acc > 30 && p.acc < 3000) {
      accCircle = L.circle(ll, { radius: p.acc, color: "#2563eb", weight: 1, opacity: 0.4, fillOpacity: 0.08, interactive: false }).addTo(map);
    }
    if (youLine) { map.removeLayer(youLine); youLine = null; }

    if (fit) {
      var r = relation();
      // Fit you + the whole outline of the source(s), not just their centre points
      var pts = (outside() ? [] : [ll]).concat(Plume.footprint("prov"));
      if (r && (r.cph.level === "yes" || r.cph.level === "maybe" || r.cph.km < r.prov.km)) pts = pts.concat(Plume.footprint("cph"));
      var b = L.latLngBounds(pts);
      // Keep clear of the wind card (top) and the legend + bottom sheet edge (bottom)
      var bottomPad, topPad;
      if (sheetCtl.isPhone()) {
        // The sheet covers the bottom of the full-screen map; the legend is inside the sheet
        bottomPad = sheetCtl.cover() + 24; topPad = 70;
      } else {
        var legend = $("legend"), mapBox = $("map").getBoundingClientRect();
        bottomPad = !legend.hidden ? Math.max(70, mapBox.bottom - legend.getBoundingClientRect().top + 40) : 160; // +40: the cone row may still be added. 160: legend not shown yet
        topPad = 135;
      }
      map.flyToBounds(b, { paddingTopLeft: [30, topPad], paddingBottomRight: [30, bottomPad], maxZoom: 15, duration: reduceMotion ? 0 : 0.9 });
    }
  }

  function setPos(lat, lon, acc, source, fit) {
    state.pos = { lat: lat, lon: lon, acc: acc ? Math.round(acc) : null, source: source };
    placeYou(fit);
    drawCone();
    renderVerdict();
    clearStatus();
    refreshSoon();
    // Say exactly who gets the contact details
    var k = Kommune.at(lat, lon);
    $("contactKommune").textContent = k.key === "kbh" ? k.handler :
      "Tårnby Kommune" + (k.key === "dragoer" ? ", som behandler miljøsager for Dragør" : "") +
      " (og til Københavns Kommune, hvis lugten ser ud til at komme fra Prøvestenen)" + (k.key === "dragoer" ? "," : "");
  }

  map.on("click", function (e) { setPos(e.latlng.lat, e.latlng.lng, null, "kort"); });

  // ================= wind =================
  var DMI_OBS = "https://opendataapi.dmi.dk/v2/metObs/collections/observation/items?stationId=06180&parameterId=";
  // `at` = a past moment, or null for the latest observation
  function fetchParam(p, at) {
    var url = DMI + p;
    if (at) {
      var iso = function (d) { return d.toISOString().slice(0, 19) + "Z"; };
      url = DMI_OBS + p + "&datetime=" + iso(new Date(at.getTime() - 40 * 60000)) + "/" + iso(at) + "&sortorder=observed,DESC&limit=1";
    }
    return fetch(url, { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("DMI " + r.status); return r.json(); })
      .then(function (j) {
        var f = j.features && j.features[0];
        if (!f) throw new Error("no data");
        return { value: f.properties.value, observed: f.properties.observed };
      });
  }
  var windReq = 0;
  function loadWind() {
    var at = isPastStart() ? startTime() : null;
    var my = ++windReq;
    return Promise.all([fetchParam("wind_dir", at), fetchParam("wind_speed", at)])
      .then(function (r) {
        if (my !== windReq) return;
        state.wind = { dir: r[0].value, speed: r[1].value, observed: r[0].observed, past: !!at };
        state.windAt = Date.now();
      })
      .catch(function () { if (my === windReq) state.wind = null; })
      .then(function () {
        if (my !== windReq) return;
        renderWind(); drawPlume(); drawCone(); renderVerdict(); renderTimeSummary();
      });
  }
  function renderWind() {
    var w = state.wind;
    if (!w) {
      $("windMain").textContent = "Ingen vinddata";
      $("windSub").textContent = "";
      return;
    }
    var t = new Date(w.observed);
    var time = isNaN(t) ? "" : "kl. " + t.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
    // Two short lines, so the card fits beside the buttons on a phone
    $("windMain").textContent = w.speed < CALM ? "Vindstille" : "Fra " + dir8(w.dir);
    $("windSub").textContent = fmt(w.speed, 1) + " m/s" + (w.past ? " · " + time + ", da lugten startede" : "");
    $("windBadge").title = "Vind målt af DMI i Københavns Lufthavn" + (time ? ", " + time : "");
    // The arrow shows where the air is going
    $("compassArrow").style.transform = "rotate(" + ((w.dir + 180) % 360) + "deg)";
    particles.setWind(w);
  }

  function relation() {
    if (!state.pos) return null;
    var dir = state.wind && state.wind.speed >= CALM ? state.wind.dir : null;
    return {
      prov: Plume.relate("prov", state.pos.lat, state.pos.lon, dir),
      cph: Plume.relate("cph", state.pos.lat, state.pos.lon, dir),
    };
  }

  // Is the chosen place somewhere you can't report from?
  function outside() { return !!state.pos && !Kommune.covers(state.pos.lat, state.pos.lon); }

  // ================= verdict =================
  function verdictState(r) {
    if (!r) return "nopos";
    if (outside()) return "outside";
    if (!state.wind) return "nowind";
    if (state.wind.speed < CALM) return "calm";
    var p = r.prov.level, c = r.cph.level;
    if (p === "yes" && c === "yes") return "both";
    if (p === "yes") return "prov";
    if (c === "yes") return "cph";
    if (p === "maybe") return "prov-maybe";
    if (c === "maybe") return "cph-maybe";
    return "none";
  }
  function kmText(km) { return km < 0.05 ? "på stedet" : fmt(km, 1) + " km væk"; }

  // Smell from the airport: the municipality doesn't act on it, so also point to Miljømåler CPH
  (function () {
    var ua = navigator.userAgent;
    var store = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ?
      "https://apps.apple.com/dk/app/id1485115926" :
      /Android/.test(ua) ? "https://play.google.com/store/apps/details?id=com.gmail.chholbech.cph" : null;
    if (store) document.querySelectorAll("[data-cph-store]").forEach(function (a) { a.href = store; });
  })();
  function fromAirport(s) { return s === "cph" || s === "cph-maybe" || s === "both"; }

  function renderVerdict(stateOverride, text) {
    var v = $("verdict"), title = $("verdictTitle"), body = $("verdictText"), hint = $("verdictHint"), btn = $("locateBtn");
    var r = relation();
    var s = stateOverride || verdictState(r);
    v.dataset.state = s;
    $("airportNote").hidden = !fromAirport(s);
    refreshSoon(); // the wind also decides whether the municipality gets the report
    btn.hidden = s !== "nopos";

    var moved = r && state.pos.source === "kort" ? "Du har valgt stedet på kortet. " : "";
    var drag = moved + "Forkert sted? Træk i den blå prik.";
    var past = state.wind && state.wind.past;
    var T = function (now, then) { return past ? then : now; };
    var pk = r ? "Prøvestenen er " + kmText(r.prov.km) : "";
    var ck = r ? "Lufthavnen er " + kmText(r.cph.km) : "";

    switch (s) {
      case "nopos":
        title.textContent = "Hvor er du?";
        body.textContent = text || "Del din position, så kan vi se, om vinden kommer fra Prøvestenen eller Lufthavnen.";
        hint.textContent = "…eller tryk på kortet, hvor du er.";
        break;
      case "locating":
        title.textContent = "Finder din position…";
        body.textContent = "Tillad adgang til placering, hvis telefonen spørger.";
        hint.textContent = "Du kan også bare trykke på kortet.";
        break;
      case "outside":
        title.textContent = "Du kan ikke melde herfra";
        body.textContent = (state.pos.source === "gps" ? "Din position" : "Stedet, du har valgt,") +
          " er uden for København, Frederiksberg, Tårnby og Dragør. Kontakt i stedet den kommune, hvor det lugter.";
        hint.textContent = "Forkert sted? Træk i den blå prik, eller tryk et sted på kortet, der ikke er gråt.";
        break;
      case "prov":
        title.textContent = T("Vinden blæser", "Vinden blæste") + " fra Prøvestenen mod dig";
        body.textContent = pk + ". Din melding bliver markeret som mulig lugt fra Prøvestenen." +
          (r.cph.level === "maybe" ? " Lufthavnen ligger også tæt på vindretningen." : "");
        hint.textContent = drag;
        break;
      case "cph":
        title.textContent = T("Vinden blæser", "Vinden blæste") + " fra Lufthavnen mod dig";
        body.textContent = ck + ". Lugt af brændstof og udstødning kan komme fra flyene" +
          (r.prov.level === "maybe" ? " – men Prøvestenen ligger også tæt på vindretningen." : " – ikke fra Prøvestenen.");
        hint.textContent = drag;
        break;
      case "both":
        title.textContent = "Både Prøvestenen og Lufthavnen " + T("ligger", "lå") + " i vindretningen";
        body.textContent = "Begge kan være kilden. Vælg så præcist som muligt, hvad det lugter af – det hjælper med at skelne.";
        hint.textContent = drag;
        break;
      case "prov-maybe":
        title.textContent = T("Vinden kommer", "Vinden kom") + " næsten fra Prøvestenen";
        body.textContent = pk + ". Du er lige uden for retningen, men vinden svinger, så lugten kan godt komme derfra.";
        hint.textContent = drag;
        break;
      case "cph-maybe":
        title.textContent = T("Vinden kommer", "Vinden kom") + " næsten fra Lufthavnen";
        body.textContent = ck + ". Du er lige uden for retningen, men vinden svinger, så lugten kan godt komme derfra.";
        hint.textContent = drag;
        break;
      case "none":
        title.textContent = T("Vinden kommer", "Vinden kom") + " hverken fra Prøvestenen eller Lufthavnen";
        body.textContent = T("Den blæser", "Den blæste") + " fra " + dir8(state.wind.dir) + ". Lugten har nok en anden kilde – meld den alligevel.";
        hint.textContent = drag;
        break;
      case "calm":
        title.textContent = T("Næsten vindstille", "Næsten vindstille, da lugten startede");
        body.textContent = "Uden vind kan lugt brede sig i alle retninger. " + pk + ", " + ck.charAt(0).toLowerCase() + ck.slice(1) + ".";
        hint.textContent = drag;
        break;
      case "nowind":
        title.textContent = "Din position er sat";
        body.textContent = pk + ". Vinden kunne ikke hentes lige nu, men den registreres, når du sender.";
        if (past) body.textContent = pk + ".";
        hint.textContent = drag;
        break;
    }
  }

  // ================= location =================
  function locate(silent) {
    if (!("geolocation" in navigator) || !window.isSecureContext) {
      if (!silent) renderVerdict("nopos", "Din browser kan ikke dele position her. Tryk på kortet, hvor du er.");
      return;
    }
    if (!silent) renderVerdict("locating");
    $("locateFab").classList.add("busy");
    navigator.geolocation.getCurrentPosition(function (p) {
      $("locateFab").classList.remove("busy");
      setPos(p.coords.latitude, p.coords.longitude, p.coords.accuracy, "gps", true);
    }, function (err) {
      $("locateFab").classList.remove("busy");
      if (silent) return;
      if (state.pos) { renderVerdict(); return; }
      renderVerdict("nopos", err.code === 1
        ? "Telefonen gav ikke adgang til din position. Tryk i stedet på kortet, hvor du er."
        : "Vi kunne ikke finde din position. Tryk på kortet, hvor du er, eller prøv igen.");
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }
  $("locateBtn").addEventListener("click", function () { locate(false); });
  $("locateFab").addEventListener("click", function () { locate(false); });

  // If the user already allowed location earlier, just use it
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: "geolocation" }).then(function (p) {
      if (p.state === "granted" && !state.pos) locate(false);
    }).catch(function () {});
  }

  // ================= wind particles =================
  var particles = (function () {
    var cv = $("windCanvas"), ctx = cv.getContext("2d");
    // Kept cheap on purpose (Firefox on Android draws this on the CPU): about 30 frames a second,
    // moderate resolution, only the part of the map you can see, and streaks drawn in a few batches.
    var W = 0, H = 0, dpr = 1, list = [], vx = 0, vy = 0, spd = 0, len = 0, running = false, raf = 0, last = 0;
    var FRAME = 32, BATCHES = 5;
    function resize() {
      var box = $("map").getBoundingClientRect(), dprNow = Math.min(window.devicePixelRatio || 1, 1.25);
      var w = box.width, h = Math.max(1, box.height - sheetCtl.cover() + (sheetCtl.isPhone() ? 24 : 0));
      if (w === W && h === H && dprNow === dpr) return;
      W = w; H = h; dpr = dprNow;
      cv.style.height = H + "px";
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var n = Math.max(30, Math.min(200, Math.round(W * H / 5500)));
      list = [];
      for (var i = 0; i < n; i++) list.push(spawn(true));
    }
    function spawn(anyAge) {
      var life = 90 + Math.random() * 110;
      return { x: Math.random() * W, y: Math.random() * H, age: anyAge ? Math.random() * life : 0, life: life };
    }
    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (now - last < FRAME - 4) return;
      var step = Math.min(4, (now - last) / 16.7); // same speed on 60, 90 and 120 Hz screens
      last = now;
      if (busy) return; // the map or the panel is being moved: leave the power to that
      ctx.clearRect(0, 0, W, H);
      var dark = darkMQ && darkMQ.matches, batch = [], i, p;
      for (i = 0; i < list.length; i++) {
        p = list[i];
        p.x += vx * spd * step; p.y += vy * spd * step; p.age += step;
        if (p.age > p.life || p.x < -20 || p.x > W + 20 || p.y < -20 || p.y > H + 20) { list[i] = spawn(false); continue; }
        var b = Math.min(BATCHES - 1, Math.floor(Math.sin(Math.PI * p.age / p.life) * BATCHES));
        (batch[b] = batch[b] || []).push(p);
      }
      ctx.lineWidth = 1.4;
      ctx.lineCap = "round";
      for (i = 0; i < BATCHES; i++) {
        if (!batch[i]) continue;
        ctx.strokeStyle = (dark ? "rgba(255,255,255," : "rgba(12,28,38,") + (i + 0.5) / BATCHES * (dark ? 0.45 : 0.38) + ")";
        ctx.beginPath();
        batch[i].forEach(function (q) { ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - vx * len, q.y - vy * len); });
        ctx.stroke();
      }
    }
    var busy = false;
    map.on("movestart zoomstart", function () { busy = true; });
    map.on("moveend", function () { busy = false; });
    function start() { if (!running && !reduceMotion && spd > 0) { running = true; raf = requestAnimationFrame(frame); } }
    function stop() { running = false; cancelAnimationFrame(raf); }
    function sync() { document.hidden || sheetCtl.isFull() ? stop() : start(); } // full panel: the map is hidden
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", sync);
    sheetCtl.onChange(function (moving) { busy = moving; if (!moving) { resize(); sync(); } });
    resize();
    return {
      setWind: function (w) {
        var down = rad((w.dir + 180) % 360);
        vx = Math.sin(down); vy = -Math.cos(down);
        spd = w.speed < 0.3 ? 0 : 0.45 + w.speed * 0.2;
        len = 8 + Math.min(w.speed, 12) * 1.8;
        if (spd === 0) { stop(); ctx.clearRect(0, 0, W, H); } else sync();
      },
      resize: resize,
    };
  })();

  // ================= time =================
  var when = { startNow: true, start: null, ended: false, endNow: true, end: null };
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function toInput(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function fromInput(v) {
    var m = v && v.match(/^(\d+)-(\d+)-(\d+)T(\d+):(\d+)/);
    return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : null;
  }
  function minutesAgo(m) { var d = new Date(Date.now() - m * 60000); d.setSeconds(0, 0); return d; }
  function startTime() { return when.startNow ? new Date() : when.start; }
  function endTime() { return !when.ended ? null : (when.endNow ? new Date() : when.end); }
  function isPastStart() { var s = startTime(); return !!s && Date.now() - s.getTime() > 10 * 60000; }
  function clock(d) { return pad(d.getHours()) + "." + pad(d.getMinutes()); }
  function durText(min) {
    min = Math.round(min);
    if (min < 60) return min + " min";
    var h = Math.floor(min / 60), m = min % 60;
    return h + (h === 1 ? " time" : " timer") + (m ? " " + m + " min" : "");
  }

  function setPressed(groupId, min) {
    Array.prototype.forEach.call($(groupId).querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", String(min !== null && +b.dataset.min === min));
    });
  }
  function syncInputs() {
    var now = new Date(), min = new Date(now.getTime() - 7 * 86400000);
    ["startTime", "endTime"].forEach(function (id) { $(id).max = toInput(now); $(id).min = toInput(min); });
    if (when.startNow) $("startTime").value = toInput(now);
    if (when.ended && when.endNow) $("endTime").value = toInput(now);
  }
  function timeProblem() {
    var s = startTime(), e = endTime(), now = Date.now();
    if (!s) return "Vælg hvornår lugten startede.";
    if (s.getTime() > now + 2 * 60000) return "Starttidspunktet ligger i fremtiden.";
    if (now - s.getTime() > 7 * 86400000) return "Lugten skal være startet inden for den sidste uge.";
    if (when.ended) {
      if (!e) return "Vælg hvornår lugten forsvandt.";
      if (e.getTime() > now + 2 * 60000) return "Sluttidspunktet ligger i fremtiden.";
      if (e.getTime() < s.getTime()) return "Lugten kan ikke forsvinde, før den startede.";
    }
    return "";
  }
  function renderTimeSummary() {
    var el = $("timeSummary"), err = timeProblem();
    el.className = "time-summary" + (err ? " err" : "");
    if (err) { el.textContent = err; return; }
    var s = startTime(), e = endTime(), parts = [];
    if (when.ended) parts.push("Lugten varede ca. " + durText((e - s) / 60000) + ".");
    else if (!when.startNow) parts.push("Startede for " + durText((Date.now() - s) / 60000) + " siden og er der stadig.");
    if (state.wind && state.wind.past) parts.push("Kortet viser vinden kl. " + clock(new Date(state.wind.observed)) + ", da lugten startede.");
    el.textContent = parts.join(" ");
  }

  var windTimer = 0;
  function startChanged() {
    renderTimeSummary();
    clearTimeout(windTimer);
    windTimer = setTimeout(loadWind, 350);
  }

  $("startQuick").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    var m = +b.dataset.min;
    when.startNow = m === 0;
    when.start = m === 0 ? null : minutesAgo(m);
    $("startTime").value = toInput(when.startNow ? new Date() : when.start);
    setPressed("startQuick", m);
    startChanged();
  });
  $("startTime").addEventListener("change", function () {
    var d = fromInput(this.value);
    if (!d) return;
    when.startNow = Math.abs(Date.now() - d.getTime()) < 90000;
    when.start = d;
    setPressed("startQuick", when.startNow ? 0 : null);
    startChanged();
  });

  $("ended").addEventListener("change", function () {
    when.ended = this.checked;
    $("endWrap").hidden = !this.checked;
    if (this.checked) { when.endNow = true; when.end = null; setPressed("endQuick", 0); syncInputs(); }
    renderTimeSummary();
  });
  $("endQuick").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    var m = +b.dataset.min;
    when.endNow = m === 0;
    when.end = m === 0 ? null : minutesAgo(m);
    $("endTime").value = toInput(when.endNow ? new Date() : when.end);
    setPressed("endQuick", m);
    renderTimeSummary();
  });
  $("endTime").addEventListener("change", function () {
    var d = fromInput(this.value);
    if (!d) return;
    when.endNow = Math.abs(Date.now() - d.getTime()) < 90000;
    when.end = d;
    setPressed("endQuick", when.endNow ? 0 : null);
    renderTimeSummary();
  });

  function resetTime() {
    when = { startNow: true, start: null, ended: false, endNow: true, end: null };
    $("ended").checked = false;
    $("endWrap").hidden = true;
    setPressed("startQuick", 0);
    setPressed("endQuick", 0);
    syncInputs();
    renderTimeSummary();
  }
  resetTime();
  setInterval(function () { syncInputs(); renderTimeSummary(); }, 30000);

  // ================= remembered contact details (only on this device) =================
  var CONTACT_KEY = "anmeldlugt.contact";
  var EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  // The copy option only makes sense once there is an email address to send it to
  function syncReceipt() { $("receiptRow").hidden = !EMAIL_OK.test($("email").value.trim()); }
  $("email").addEventListener("input", syncReceipt);
  function contactSummary() {
    var box = $("contactBox"); if (!box) return;
    box.querySelector(".contact-add").textContent = box.open ? "Skjul" : "Tilføj";
    var e = $("email").value.trim(), p = $("phone").value.trim();
    $("contactSub").textContent = !$("airportOnlyNote").hidden ? "Kommunen svarer ikke på lugt fra lufthavnen." : (e || p) ?
      "Kommunen kan svare dig på " + (e && p ? e + " eller " + p : e || p) + "." :
      "Skriv din e-mail eller dit nummer, så kan de kontakte dig. Helt frivilligt.";
  }
  // The little "Tilføj kontaktinfo" link above Send: only while the card is closed and empty
  function contactJumpState() {
    var box = $("contactBox"), has = $("name").value.trim() || $("email").value.trim() || $("phone").value.trim();
    $("contactJump").hidden = box.open || !!has || !$("airportOnlyNote").hidden;
  }
  $("contactJump").addEventListener("click", function () {
    var box = $("contactBox");
    box.open = true;
    sheetCtl.reveal();
    box.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    setTimeout(function () { $("email").focus({ preventScroll: true }); }, reduceMotion ? 0 : 350);
  });
  $("contactBox").addEventListener("toggle", contactJumpState);
  ["name", "email", "phone"].forEach(function (id) { $(id).addEventListener("input", contactJumpState); });
  $("contactBox").addEventListener("toggle", contactSummary);
  ["email", "phone"].forEach(function (id) { $(id).addEventListener("input", contactSummary); });

  function loadContact() {
    try {
      var c = JSON.parse(localStorage.getItem(CONTACT_KEY) || "null");
      if (!c) return;
      $("name").value = c.name || ""; $("email").value = c.email || ""; $("phone").value = c.phone || "";
      if (typeof c.receipt === "boolean") $("receipt").checked = c.receipt;
      if (c.name || c.email || c.phone) { document.querySelector(".contact").open = true; $("forget").hidden = false; }
      contactSummary(); contactJumpState();
    } catch (e) {}
  }
  function saveContact() {
    try {
      var c = { name: $("name").value.trim(), email: $("email").value.trim(), phone: $("phone").value.trim(), receipt: $("receipt").checked };
      if ($("remember").checked && (c.name || c.email || c.phone)) {
        localStorage.setItem(CONTACT_KEY, JSON.stringify(c));
        $("forget").hidden = false;
      } else if (!$("remember").checked) {
        localStorage.removeItem(CONTACT_KEY);
        $("forget").hidden = true;
      }
    } catch (e) {}
  }
  $("forget").addEventListener("click", function () {
    try { localStorage.removeItem(CONTACT_KEY); } catch (e) {}
    $("name").value = ""; $("email").value = ""; $("phone").value = "";
    this.hidden = true; syncReceipt();
    toast("Dine oplysninger er glemt på denne telefon");
  });
  loadContact(); syncReceipt(); contactSummary(); contactJumpState();

  // ================= form =================
  var LEVELS = { 1: "Svag", 2: "Let", 3: "Tydelig", 4: "Kraftig", 5: "Meget kraftig" };
  Array.prototype.forEach.call(document.querySelectorAll('input[name="intensity"]'), function (r) {
    r.addEventListener("change", function () { $("intensityLabel").textContent = LEVELS[r.value]; });
  });
  $("smellOther").addEventListener("change", function () {
    $("descOpt").textContent = this.checked ? "(skriv hvad det lugter af)" : "(valgfrit)";
    if (this.checked) $("description").focus();
  });

  function clearStatus() { $("formStatus").textContent = ""; }

  // ----- What's still missing before the report can be sent (shown live above the button) -----
  function chosenSmells() {
    return Array.prototype.map.call(document.querySelectorAll('input[name="smell"]:checked'), function (c) { return c.value; });
  }
  function missing() {
    var out = [], smells = chosenSmells(), desc = $("description").value.trim();
    if (!state.pos) out.push({ label: "din position", el: $("verdict"), msg: "Vis os hvor du er – brug knappen eller tryk på kortet." });
    else if (outside()) out.push({ label: "et sted, du kan melde fra", el: $("verdict"), msg: "Du kan kun melde fra København, Frederiksberg, Tårnby og Dragør." });
    if (!smells.length && !desc) out.push({ label: "hvad det lugter af", el: $("smellBlock"), msg: "Vælg hvad det lugter af, eller beskriv det." });
    else if (smells.length === 1 && smells[0] === "Andet" && !desc) out.push({ label: "en beskrivelse af lugten", el: $("description"), msg: "Skriv kort hvad det lugter af.", focus: true });
    var tErr = timeProblem();
    if (tErr) out.push({ label: "et gyldigt tidspunkt", el: $("timeBlock"), msg: tErr });
    return out;
  }
  function goTo(m, quiet) {
    if (quiet) {
      // The button already says what's missing, so just take the user there
      sheetCtl.reveal();
      if (m.focus) { m.el.focus(); return; }
      m.el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      m.el.classList.remove("attention"); void m.el.offsetWidth; m.el.classList.add("attention");
      return;
    }
    complain(m.msg, m.focus ? null : m.el);
    if (m.focus) { sheetCtl.reveal(); m.el.focus(); }
  }
  function setButton(main, sub) {
    var btn = $("submit");
    btn.querySelector(".btn-main").textContent = main;
    btn.querySelector(".btn-sub").textContent = sub || "";
  }
  // Clearly airport smell: saved and on the map, but not mailed to the municipality (see kommune.js)
  function airportOnly() {
    var r = relation();
    return !!r && !outside() && Kommune.airportOnly(r.prov.level, r.cph.level, chosenSmells(), $("description").value.trim());
  }
  function refreshReady() {
    var btn = $("submit");
    if (btn.disabled) return; // sending
    var only = airportOnly();
    if ($("airportOnlyNote").hidden === only) {
      $("airportOnlyNote").hidden = !only;
      $("contactNote").hidden = only;
      $("contactAirport").hidden = !only;
      contactSummary(); contactJumpState();
    }
    if (only) $("airportNote").hidden = true; // one airport box at a time
    else $("airportNote").hidden = !fromAirport($("verdict").dataset.state);
    var list = missing();
    btn.classList.toggle("waiting", list.length > 0);
    btn.setAttribute("aria-disabled", list.length ? "true" : "false");
    // What's missing is written inside the grey button: "Mangler din position og hvad det lugter af"
    var names = list.map(function (m) { return m.label; });
    var sub = !names.length ? (only ? "Registreres på kortet, sendes ikke til kommunen" : "") : "Mangler " + (names.length === 1 ? names[0] : names.slice(0, -1).join(", ") + " og " + names[names.length - 1]);
    if (outside()) setButton("Du kan ikke melde herfra", "Vælg et sted på kortet, der ikke er gråt");
    else setButton("Send melding", sub);
    if (!list.length) clearStatus();
  }
  var readyTimer = null;
  function refreshSoon() { clearTimeout(readyTimer); readyTimer = setTimeout(refreshReady, 0); }
  ["input", "change", "click"].forEach(function (ev) { $("report").addEventListener(ev, refreshSoon); });
  refreshSoon();
  setInterval(refreshReady, 30000); // "now" moves, so a start time can drift in or out of range
  function complain(msg, el) {
    var st = $("formStatus");
    st.textContent = msg;
    var b = $("submit");
    b.classList.remove("shake"); void b.offsetWidth; b.classList.add("shake");
    if (el) {
      sheetCtl.reveal();
      el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      el.classList.remove("attention"); void el.offsetWidth; el.classList.add("attention");
    }
  }

  $("report").addEventListener("submit", function (e) {
    e.preventDefault();
    var smells = chosenSmells();
    var desc = $("description").value.trim();
    var intensityEl = document.querySelector('input[name="intensity"]:checked');

    var todo = missing();
    if (todo.length) return goTo(todo[0], true);
    if (!CFG.ENDPOINT || CFG.ENDPOINT.indexOf("http") !== 0) return complain("Appen er ikke sat op endnu (ENDPOINT mangler i config.js).");

    var r = relation();
    var payload = {
      lat: state.pos.lat, lon: state.pos.lon, accuracy: state.pos.acc, locationSource: state.pos.source,
      smells: smells, description: desc,
      intensity: intensityEl ? Number(intensityEl.value) : null,
      name: $("name").value.trim(), email: $("email").value.trim(), phone: $("phone").value.trim(),
      receipt: !$("receiptRow").hidden && $("receipt").checked,
      website: document.querySelector('input[name="website"]').value,
      clientTime: new Date().toISOString(),
      startTime: startTime().toISOString(),
      endTime: when.ended ? endTime().toISOString() : null,
      clientWind: state.wind, clientLevels: r ? { prov: r.prov.level, cph: r.cph.level } : null,
      userAgent: navigator.userAgent.slice(0, 200),
      airportOnly: !$("airportOnlyNote").hidden, // what the person was told; the server keeps to it
    };

    var btn = $("submit");
    btn.disabled = true;
    setButton("Sender…", "");
    clearStatus();

    // text/plain avoids a CORS preflight, which Apps Script cannot answer
    guard.ready()
      .then(function () {
        payload._g = guard.signals();
        return fetch(CFG.ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload),
          redirect: "follow",
        });
      })
      .then(function (res) { return res.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.error || "Ukendt fejl");
        saveContact();
        showDone(j.provestenen, j.lufthavnen, j.receipt, Kommune.at(payload.lat, payload.lon), j.airportOnly === true);
      })
      .catch(function (err) {
        complain("Kunne ikke sende: " + err.message + ". Tjek forbindelsen og prøv igen.");
      })
      .then(function () { btn.disabled = false; refreshReady(); });
  });

  function isStandalone() {
    return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
  }
  var CALL_TEXT = {
    kbh: "Ring til Københavns Kommune. Kommer klagen mens lugten er der, kan de ofte sende en tilsynsførende ud med det samme.",
    taarnby: "Ring til Tårnby Kommune i åbningstiden, mens lugten er der.",
    dragoer: "Ring til Miljøtelefonen hos Tårnby Kommune, som behandler miljøsager for Dragør. Den er åben mandag–fredag kl. 9–11. Ved akut forurening uden for åbningstiden: Hovedstadens Beredskab på 26 88 29 80.",
  };
  function showDone(prov, cph, receipt, kommune, only) {
    $("doneTitle").textContent = only ? "Tak – din melding er registreret" : "Tak – din melding er sendt";
    $("callText").textContent = CALL_TEXT[kommune.key];
    $("callBtn").href = "tel:+45" + kommune.tel.replace(/ /g, "");
    $("callNumber").textContent = "Ring " + kommune.tel;
    $("formView").hidden = true;
    $("doneView").hidden = false;
    $("doneText").textContent = only ? "Den er gemt og kommer med på kortet, men er ikke sendt til kommunen." :
      prov === "yes" && cph === "yes" ? "Både Prøvestenen og Lufthavnen lå i vindretningen – det står i meldingen." :
      prov === "yes" ? "Vinden kom fra Prøvestenen, så meldingen er markeret som mulig Prøvestenen-lugt." :
      cph === "yes" ? "Vinden kom fra Lufthavnen – det står i meldingen." :
      prov === "maybe" ? "Vinden kom næsten fra Prøvestenen – det står i meldingen." :
      "Meldingen er gemt med din position og vinden lige nu.";
    if (receipt) $("doneText").textContent += " Du får en kopi på mail om lidt.";
    var airport = cph === "yes" || cph === "maybe";
    $("doneAirport").hidden = !airport && !only;
    $("doneAirportText").textContent = only ?
      "Lugten ligner flybrændstof fra lufthavnen, og kommunen er ikke myndighed for lufthavnen." :
      "Kommunen er ikke myndighed for lufthavnen, men har fået meldingen, fordi der også kan være andre kilder i samme retning.";
    // The municipality can't act on airport smell; keep the phone number when Prøvestenen may be involved too
    $("callKommune").hidden = only || airport && prov !== "yes" && prov !== "maybe";
    $("installTip").hidden = isStandalone();
    if (sheetCtl.isPhone()) sheetCtl.set("half");
    $("sheetBody").scrollTop = 0; $("sheet").scrollTop = 0;
  }

  $("again").addEventListener("click", function () {
    var wasPast = state.wind && state.wind.past;
    resetTime();
    if (wasPast) state.windAt = 0;
    $("report").reset();
    loadContact(); syncReceipt(); contactSummary(); contactJumpState(); refreshSoon();
    $("intensityLabel").textContent = "";
    $("descOpt").textContent = "(valgfrit)";
    clearStatus();
    $("doneView").hidden = true;
    $("formView").hidden = false;
    if (Date.now() - state.windAt > 5 * 60 * 1000) loadWind();
  });

  // ================= info overlay =================
  var lastFocus = null;
  function openInfo() {
    lastFocus = document.activeElement;
    $("info").hidden = false;
    $("info").querySelector(".close").focus();
  }
  function closeInfo() {
    $("info").hidden = true;
    if (lastFocus) lastFocus.focus();
  }
  $("infoBtn").addEventListener("click", openInfo);
  Array.prototype.forEach.call(document.querySelectorAll("[data-open-info]"), function (b) { b.addEventListener("click", openInfo); });
  Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (b) { b.addEventListener("click", closeInfo); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("info").hidden) closeInfo(); });

  if (CFG.CONTACT_EMAIL) {
    $("privContact").href = "mailto:" + CFG.CONTACT_EMAIL;
    $("privContact").textContent = CFG.CONTACT_EMAIL;
  }
  if (CFG.FORWARDS_TO_KOMMUNE) $("privKommune").textContent = " og til miljøtilsynet i den kommune, du melder fra";

  // ================= install =================
  // Chrome, Edge and Samsung Internet (Android + desktop) let a page show the real
  // install dialog. Safari and Firefox don't, so there we show steps written for
  // exactly that phone and browser, with an arrow pointing at the right menu.
  var install = (function () {
    var ua = navigator.userAgent;
    var isIPad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
    var isIOS = /iPhone|iPad|iPod/.test(ua) || isIPad;
    var isAndroid = /Android/.test(ua);
    var inApp = /FBAN|FBAV|FB_IAB|Instagram|Messenger|LinkedInApp|Snapchat|Line\/|MicroMessenger|TikTok|musical_ly|GSA\//.test(ua);
    var iosMajor = (function () { var m = ua.match(/OS (\d+)_/); return m ? +m[1] : (isIPad ? 26 : 0); })();
    var iosBrowser = /CriOS/.test(ua) ? "chrome" : /FxiOS/.test(ua) ? "firefox" : /EdgiOS/.test(ua) ? "edge" : "safari";
    var andBrowser = /SamsungBrowser/.test(ua) ? "samsung" : /Firefox/.test(ua) ? "firefox" : /EdgA/.test(ua) ? "edge" : "chrome";
    // Android: opened inside another app (a QR scanner, a mail or chat app) instead of the browser itself.
    // A bare WebView says "; wv)" in its user agent. A browser "app window" (Custom Tab) looks like the
    // browser, but usually gets the opening app as referrer: android-app://com.some.app
    var andWebView = isAndroid && /; wv\)/.test(ua);
    var andFromApp = isAndroid && /^android-app:\/\//.test(document.referrer || "");
    var andOpenIn = andWebView ? "Åbn i browser" :
      { firefox: "Åbn i Firefox", samsung: "Åbn i Samsung Internet", edge: "Åbn i Edge", chrome: "Åbn i Chrome" }[andBrowser];
    var iosWebView = isIOS && !/Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    var OTHER_APP = "inde i en anden app, såsom Messenger, Facebook eller en QR-kode-scanner";
    var deferred = null;

    var I = {
      share: '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 3v11M8 7l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
      dots: '<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>',
      kebab: '<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="12" cy="5" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="19" r="2" fill="currentColor"/></svg>',
      compass: '<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 8.5l-2 5-5 2 2-5z" fill="currentColor"/></svg>',
      burger: '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
      plus: '<svg viewBox="0 0 24 24" width="18" height="18"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8.5v7M8.5 12h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    };
    function k(icon, label) { return '<span class="key-ui">' + (icon ? I[icon] : "") + (label ? "<b>" + label + "</b>" : "") + "</span>"; }

    // Each guide: steps (HTML), optional arrow position, optional extra
    function guide() {
      if (inApp || iosWebView || andWebView || andFromApp) {
        // On Android an app window from a browser (Custom Tab) reports that browser, i.e. the one you use
        var openIn = isIOS ? null : (andFromApp && !inApp && !andWebView) ? andOpenIn : "Åbn i browser";
        return {
          title: "Åbn siden i din browser først",
          sub: "Siden er åbnet " + OTHER_APP + ", og derfra kan den ikke installeres.",
          steps: [
            isIOS ? "Tryk på " + k("dots") + " eller " + k("compass") + " i et af hjørnerne"
                  : "Tryk på " + k("kebab") + " øverst til højre",
            isIOS ? "Vælg " + k(null, "Åbn i Safari") + " eller " + k(null, "Åbn i browser")
                  : "Vælg " + k(null, openIn) + " <small>Hedder det noget andet, så vælg det punkt, der åbner siden i din browser.</small>",
            "Tryk på " + k(null, "Installer") + " igen derinde",
          ],
          copy: true,
          arrow: isIOS ? null : "top-right",
        };
      }
      // iPhone/iPad. Names follow Apple's own guide (Danish): "Del", "Føj til hjemmeskærm",
      // "Rediger handlinger", "Åbn som webapp", "Tilføj". Icons are shown too, because the
      // buttons are often only icons and the names can differ a little between iOS versions.
      var notFound = "Kan du ikke se " + k("plus", "Føj til hjemmeskærm") + "? Rul helt ned i listen, tryk på " +
        k(null, "Rediger handlinger") + " og slå den til.";
      var safariInApp = "<br><br>Kan du slet ikke finde " + k("share", "Del") + "? Er siden åbnet " + OTHER_APP +
        ", så tryk først på " + k("compass") + " nederst til højre eller vælg " + k(null, "Åbn i Safari") + ".";
      if (isIOS && iosBrowser === "safari") {
        if (iosMajor >= 26) return {
          steps: [
            "Tryk på " + k("dots") + " ved adresselinjen og vælg " + k("share", "Del") +
              "<small>Har du adresselinjen øverst eller nederst, kan du se " + k("share") + " direkte.</small>",
            "Rul ned i listen og tryk på " + k("plus", "Føj til hjemmeskærm"),
            "Lad " + k(null, "Åbn som webapp") + " være slået til, og tryk på " + k(null, "Tilføj"),
          ],
          note: notFound + safariInApp,
          arrow: isIPad ? null : "bottom-right",
        };
        return {
          steps: [
            "Tryk på " + k("share", "Del") + (isIPad ? " øverst til højre" : " i bjælken nederst") +
              (isIPad ? "" : "<small>Kan du ikke se bjælken, så tryk nederst på skærmen eller rul lidt op.</small>"),
            "Rul ned i listen og tryk på " + k("plus", "Føj til hjemmeskærm"),
            "Tryk på " + k(null, "Tilføj") + " øverst til højre",
          ],
          note: notFound + safariInApp,
          arrow: isIPad ? null : "bottom-center",
        };
      }
      if (isIOS) {
        if (iosMajor && iosMajor < 16) return {
          title: "Åbn siden i Safari",
          sub: "På din iOS-version kan kun Safari lægge apps på hjemmeskærmen.",
          steps: ["Kopiér linket herunder", "Åbn " + k(null, "Safari") + " og indsæt det", "Tryk på " + k(null, "Installer") + " igen"],
          copy: true,
        };
        if (iosBrowser === "chrome") return {
          steps: [
            "Tryk på " + k("share", "Del") + " i adresselinjen øverst<small>Er den der ikke, så tryk på " + k("dots") + " og vælg " + k("share", "Del") + ".</small>",
            "Rul ned i listen og tryk på " + k("plus", "Føj til hjemmeskærm"),
            "Tryk på " + k(null, "Tilføj"),
          ],
          note: notFound,
          arrow: "top-right",
        };
        return {
          steps: [
            "Tryk på " + (iosBrowser === "firefox" ? k("burger") : k("dots")) + " menuen og vælg " + k("share", "Del"),
            "Rul ned i listen og tryk på " + k("plus", "Føj til hjemmeskærm"),
            "Tryk på " + k(null, "Tilføj"),
          ],
          note: notFound + (iosBrowser === "firefox" || iosBrowser === "edge" ?
            " Virker det ikke, så åbn siden i " + k(null, "Safari") + " i stedet." : ""),
        };
      }
      if (isAndroid) {
        var andNote = "Ser menuen anderledes ud? Er siden åbnet " + OTHER_APP + ", så tryk først på " +
          k("kebab") + " og vælg " + k(null, andOpenIn) + ".";
        if (andBrowser === "samsung") return {
          note: andNote,
          steps: [
            "Tryk på " + k("burger") + " menuen nederst",
            "Tryk på " + k(null, "Tilføj side til"),
            "Vælg " + k(null, "Startskærm"),
          ],
          arrow: "bottom-right",
        };
        if (andBrowser === "firefox") return {
          note: andNote,
          steps: [
            "Tryk på " + k("kebab") + " menuen øverst til højre",
            "Tryk på " + k("kebab", "mere"),
            "Tryk på " + k(null, "Installer") + " eller " + k("plus", "Føj app til startskærm"),
            "Bekræft med " + k(null, "Tilføj"),
          ],
        };
        return {
          note: andNote,
          steps: [
            "Tryk på " + k("kebab") + " øverst til højre",
            "Tryk på " + k(null, "Installer app") + " eller " + k("plus", "Føj til startskærm"),
            "Bekræft med " + k(null, "Installer"),
          ],
          arrow: "top-right",
        };
      }
      return {
        title: "Appen er lavet til telefonen",
        sub: "Scan koden med telefonens kamera, og tryk på Installer, når siden åbner.",
        steps: [],
        qr: true,
        copy: true,
      };
    }

    function render() {
      var g = guide();
      $("installTitle").textContent = g.title || "Læg appen på hjemmeskærmen";
      $("installSub").textContent = g.sub || "Så åbner den som en app – klar med ét tryk.";
      $("installSteps").innerHTML = g.steps.map(function (s) { return "<li>" + s + "</li>"; }).join("");
      $("installSteps").hidden = !g.steps.length;
      $("installNote").innerHTML = g.note || "";
      $("installNote").hidden = !g.note;
      var extra = $("installExtra");
      extra.innerHTML = "";
      var url = location.href.split("#")[0].split("?")[0];
      if (g.qr && window.QR) {
        try {
          var qr = document.createElement("div");
          qr.className = "qr-box";
          qr.innerHTML = QR.svg(url, { label: "QR-kode til " + url.replace(/^https?:\/\//, "") });
          extra.appendChild(qr);
        } catch (e) { /* too long to encode: the copy box below still works */ }
      }
      if (g.copy) {
        var box = document.createElement("div");
        box.className = "copy-box";
        box.innerHTML = '<code></code><button type="button" class="btn btn-dark small">Kopiér link</button>';
        box.querySelector("code").textContent = url.replace(/^https?:\/\//, "");
        box.querySelector("button").addEventListener("click", function () {
          var b = this;
          var done = function () { b.textContent = "Kopieret ✓"; };
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { prompt("Kopiér linket:", url); });
          else prompt("Kopiér linket:", url);
        });
        extra.appendChild(box);
      }
      var arrow = $("pointArrow");
      arrow.hidden = !g.arrow;
      arrow.className = "point-arrow " + (g.arrow || "");
    }

    function open() {
      if (deferred) {
        var d = deferred;
        deferred = null; // Chrome allows one prompt per event
        d.prompt();
        d.userChoice.then(function (c) { if (c.outcome === "accepted") installed(); }).catch(function () {});
        return;
      }
      render();
      $("installSheet").hidden = false;
      $("installSheet").querySelector(".close").focus();
    }
    function close() { $("installSheet").hidden = true; }

    function installed() {
      close();
      setVisible(false);
      toast("Appen er installeret – find den på din hjemmeskærm");
    }
    function setVisible(v) {
      $("installTop").hidden = !v;
      Array.prototype.forEach.call(document.querySelectorAll("[data-install]"), function (b) { b.hidden = !v; });
    }

    window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferred = e; });
    window.addEventListener("appinstalled", installed);
    $("installTop").addEventListener("click", open);
    Array.prototype.forEach.call(document.querySelectorAll("[data-install]"), function (b) { b.addEventListener("click", function () { if (!$("info").hidden) closeInfo(); open(); }); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-close-install]"), function (b) { b.addEventListener("click", close); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("installSheet").hidden) close(); });

    setVisible(!isStandalone());
    return { open: open };
  })();

  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, 4000);
  }

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});

  // ================= lifecycle =================
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && Date.now() - state.windAt > 5 * 60 * 1000) loadWind();
  });
  window.addEventListener("resize", function () { map.invalidateSize(); });

  renderVerdict();
  loadWind();
})();
