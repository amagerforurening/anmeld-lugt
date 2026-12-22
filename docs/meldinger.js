/* Anmeld lugt – map of all reports.
   Reads the public, anonymised feed (ENDPOINT?reports=1): time, a ~200 m grid square, smell types,
   strength, wind and the verdict. Contact details and free text never leave the server. */
(function () {
  "use strict";
  var CFG = window.APP_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  var SHORT = {
    "Olie / benzin / diesel": "Olie / benzin", "Brændt / asfalt / tjære": "Brændt / asfalt",
    "Gas / svovl / rådne æg": "Gas / svovl", "Kemikalier / opløsningsmiddel": "Kemisk",
    "Flybrændstof / udstødning": "Flybrændstof", "Kloak / affald": "Kloak / affald", "Andet": "Andet",
  };
  var CAT_NAME = { prov: "Prøvestenen", cph: "Lufthavnen", other: "Anden / ukendt" };
  var DIR8 = ["nord", "nordøst", "øst", "sydøst", "syd", "sydvest", "vest", "nordvest"];
  function dir8(d) { return DIR8[Math.round(((d % 360) + 360) % 360 / 45) % 8]; }
  function cat(r) {
    if (r.p === "yes" || r.p === "maybe") return "prov";
    if (r.c === "yes" || r.c === "maybe") return "cph";
    return "other";
  }
  var TZ = "Europe/Copenhagen";
  var fmtDay = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", timeZone: TZ });
  var fmtTime = new Intl.DateTimeFormat("da-DK", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
  var fmtWeekday = new Intl.DateTimeFormat("da-DK", { weekday: "short", day: "numeric", month: "short", timeZone: TZ });
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  // ---------- map ----------
  var map = L.map("rmap", { zoomControl: false, attributionControl: true }).setView([55.645, 12.6], 12);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: "bottomright" }).addTo(map);

  // The two sources, as on the front page
  [["prov", "#b5179e", "Prøvestenen"], ["cph", "#c98a00", "Lufthavnen"]].forEach(function (s) {
    if (!window.Plume || !Plume.footprint) return;
    L.polygon(Plume.footprint(s[0]), { color: s[1], weight: 2, fillColor: s[1], fillOpacity: 0.18, interactive: false }).addTo(map);
    var c = Plume.SOURCES[s[0]].center;
    L.marker([c.lat, c.lon], {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: "r-src-label", html: '<span><i class="dot ' + s[0] + '"></i>' + s[2] + "</span>", iconSize: null }),
    }).addTo(map);
  });
  var lineLayer = L.layerGroup().addTo(map);   // thin wind lines (source view)
  var heatLayer = null;                         // the heatmap image
  var layer = L.layerGroup().addTo(map);        // report dots
  var hotLayer = L.layerGroup().addTo(map);     // "the lines cross here" ring

  // ---------- state ----------
  var all = [], days = 30, show = { prov: true, cph: true, other: true }, firstFit = true;
  var view = "source"; // "source" = where the wind lines cross, "hot" = where most people smell it, "dots" = every report
  var VIEW_TEXT = {
    source: "Hver melding tegner en linje mod vinden – den vej, lugten kom fra. Hvor mange linjer krydser, ligger kilden sandsynligvis.",
    hot: "Hvor der er meldt lugt mest. Jo rødere, jo flere meldinger tæt på hinanden.",
    dots: "Én prik pr. felt på ca. 200 × 200 m. Tallet er antallet af meldinger. Tryk på en prik for at se dem.",
  };

  function filtered() {
    var since = Date.now() - days * 86400000;
    return all.filter(function (r) { return r.time >= since && show[r.cat]; });
  }

  function render() {
    var list = filtered();
    drawMap(list);
    drawStats(list);
  }

  // ---------- heatmap + wind lines ----------
  var KX = 111.32 * Math.cos(55.65 * Math.PI / 180), KY = 110.57;
  function upwind(r, km) {
    var t = r.wd * Math.PI / 180;
    return [r.lat + Math.cos(t) * km / KY, r.lon + Math.sin(t) * km / KX];
  }
  function drawHeat(list) {
    if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; }
    lineLayer.clearLayers(); hotLayer.clearLayers();
    if (view === "dots" || !window.Heat) { finding(null); return; }
    var res = view === "source" ? Heat.rays(list) : Heat.density(list);
    if (res.used) {
      // power > 1 for the lines: single lines fade, the crossings stand out
      var canvas = Heat.image(res.grid, view === "source" ? 1.25 : 1);
      heatLayer = L.imageOverlay(canvas.toDataURL("image/png"), Heat.bounds(), { opacity: 0.85, interactive: false, className: "r-heat" }).addTo(map);
    }
    if (view !== "source") { finding(null); return; }
    var windy = list.filter(Heat.usable);
    // With not too many reports, also show the lines themselves, faintly
    var css = getComputedStyle(document.body), colour = {};
    ["prov", "cph", "other"].forEach(function (c) { colour[c] = css.getPropertyValue("--c-" + c).trim() || "#888"; });
    if (windy.length <= 250) windy.forEach(function (r) {
      L.polyline([[r.lat, r.lon], upwind(r, 6)], {
        color: colour[r.cat],
        weight: 1.5, opacity: 0.35, interactive: false, className: "r-ray",
      }).addTo(lineLayer);
    });
    finding(res, windy);
  }

  // What the lines say, in words, plus a ring on the map where they cross most
  function finding(res, windy) {
    var box = $("rFinding");
    if (!res) { box.hidden = true; return; }
    box.hidden = false;
    if (windy.length < 3) {
      box.innerHTML = "Der skal mindst 3 meldinger med vind i perioden, før linjerne kan pege på en kilde.";
      return;
    }
    // Lines only cross if the wind came from different directions
    var sx = 0, sy = 0;
    windy.forEach(function (r) { sx += Math.sin(r.wd * Math.PI / 180); sy += Math.cos(r.wd * Math.PI / 180); });
    var R = Math.sqrt(sx * sx + sy * sy) / windy.length, mean = (Math.atan2(sx, sy) * 180 / Math.PI + 360) % 360;
    if (R > 0.95) {
      box.innerHTML = "<strong>Vinden kom fra omtrent samme retning (fra " + dir8(mean) + ") i alle " + windy.length +
        " meldinger.</strong> Så løber linjerne næsten parallelt og kan ikke krydse. Kortet viser retningen, men ikke hvor langt væk kilden er. Det bliver tydeligere, når der kommer meldinger med vind fra flere retninger.";
      return;
    }
    // The strongest crossing, plus up to two weaker ones that are clearly somewhere else
    var spots = Heat.peaks(res.grid, 3, 2.5, 0.2).filter(function (h, i) { return i === 0 || Heat.crosses(h.lat, h.lon, windy); });
    function place(h) {
      var pr = Plume.relate("prov", h.lat, h.lon, null).km, cp = Plume.relate("cph", h.lat, h.lon, null).km;
      return pr < 0.7 ? "ved Prøvestenen" : cp < 0.7 ? "ved Lufthavnen" :
        "et andet sted – ca. " + (Math.min(pr, cp)).toFixed(1).replace(".", ",") + " km fra " + (pr < cp ? "Prøvestenen" : "Lufthavnen");
    }
    var text = "<strong>Linjerne krydser mest " + esc(place(spots[0])) + ".</strong>";
    var others = spots.slice(1).map(place).filter(function (p, i, a) { return a.indexOf(p) === i && p !== place(spots[0]); });
    if (others.length) text += " Der er også et mindre krydspunkt " + esc(others.join(" og ")) + ".";
    box.innerHTML = text + " Det bygger på " + windy.length +
      " meldinger med vind. Vinden måles i Københavns Lufthavn og kan dreje lidt nede ved jorden, så se det som et fingerpeg – ikke et bevis.";
    spots.forEach(function (h, i) {
      L.marker([h.lat, h.lon], {
        interactive: false, keyboard: false, zIndexOffset: 1000 - i,
        icon: L.divIcon({ className: "r-hot" + (i ? " minor" : ""), iconSize: i ? [32, 32] : [46, 46],
          html: "<i></i>" + (i ? "" : "<span>Linjerne krydser her</span>") }),
      }).addTo(hotLayer);
    });
  }

  // One marker per grid square; size grows with the number of reports, colour = most common source
  function drawMap(list) {
    drawHeat(list);
    layer.clearLayers();
    var small = view !== "dots";
    var cells = {};
    list.forEach(function (r) {
      var k = r.lat + "," + r.lon;
      (cells[k] = cells[k] || { lat: r.lat, lon: r.lon, items: [] }).items.push(r);
    });
    var bounds = [];
    Object.keys(cells).forEach(function (k) {
      var cell = cells[k], n = cell.items.length, count = { prov: 0, cph: 0, other: 0 };
      cell.items.forEach(function (r) { count[r.cat]++; });
      var main = ["prov", "cph", "other"].sort(function (a, b) { return count[b] - count[a]; })[0];
      var size = small ? 10 : Math.round(18 + Math.min(26, 7 * Math.sqrt(n - 1)));
      var newest = Math.max.apply(null, cell.items.map(function (r) { return r.time; }));
      var recent = Date.now() - newest < 3 * 3600000; // last 3 hours: a soft pulse
      var m = L.marker([cell.lat, cell.lon], {
        title: n + (n === 1 ? " melding" : " meldinger"),
        icon: L.divIcon({
          className: "r-cell " + main + (small ? " small" : "") + (recent ? " recent" : ""), iconSize: [size, size],
          html: n > 1 && !small ? "<span>" + n + "</span>" : "",
        }),
        riseOnHover: true,
      });
      m.bindPopup(function () { return popupHtml(cell.items); }, { maxWidth: 290, autoPanPadding: [20, 80] });
      m.addTo(layer);
      bounds.push([cell.lat, cell.lon]);
    });
    if (firstFit && bounds.length) {
      firstFit = false;
      Plume && Plume.SOURCES && ["prov", "cph"].forEach(function (s) { var c = Plume.SOURCES[s].center; bounds.push([c.lat, c.lon]); });
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14, animate: false });
    }
  }

  function popupHtml(items) {
    items = items.slice().sort(function (a, b) { return b.time - a.time; });
    var shown = items.slice(0, 8), h = '<div class="r-pop"><strong>' + items.length + (items.length === 1 ? " melding" : " meldinger") + " her</strong><ul>";
    shown.forEach(function (r) {
      var d = new Date(r.time), parts = [];
      var smells = (r.s || []).map(function (x) { return SHORT[x] || x; });
      if (!smells.length && r.d) smells = ["Egen beskrivelse"];
      parts.push(smells.join(", ") || "Ikke angivet");
      if (r.k) parts.push("styrke " + r.k + "/5");
      var wind = r.ws == null ? "" : r.ws < 1 ? "næsten vindstille" : "vind fra " + dir8(r.wd) + " " + String(r.ws).replace(".", ",") + " m/s";
      var end = r.e ? "–" + fmtTime.format(new Date(r.e)) : "";
      h += '<li><i class="dot ' + r.cat + '"></i><div><b>' + esc(fmtWeekday.format(d) + " kl. " + fmtTime.format(d) + end) + "</b>" +
        "<span>" + esc(parts.join(" · ")) + "</span>" +
        (wind ? "<span>" + esc(wind) + (r.cat !== "other" ? " – fra " + CAT_NAME[r.cat] : "") + "</span>" : "") + "</div></li>";
    });
    if (items.length > shown.length) h += '<li class="more">… og ' + (items.length - shown.length) + " mere</li>";
    return h + "</ul></div>";
  }

  // ---------- panel ----------
  function drawStats(list) {
    $("rStats").hidden = false;
    $("rCount").textContent = list.length;
    var periodText = { 1: "det sidste døgn", 7: "den sidste uge", 30: "den sidste måned", 365: "det sidste år" }[days];
    $("rCountLabel").textContent = (list.length === 1 ? "melding " : "meldinger ") + periodText;

    var count = { prov: 0, cph: 0, other: 0 };
    list.forEach(function (r) { count[r.cat]++; });
    var share = $("rShare"), leg = $("rShareLegend");
    share.innerHTML = ""; leg.innerHTML = "";
    ["prov", "cph", "other"].forEach(function (c) {
      if (!list.length) return;
      var pct = count[c] / list.length * 100;
      if (pct > 0) { var s = document.createElement("i"); s.className = c; s.style.width = pct + "%"; share.appendChild(s); }
      var li = document.createElement("li");
      li.innerHTML = '<i class="dot ' + c + '"></i>' + esc(CAT_NAME[c]) + " <b>" + Math.round(pct) + " %</b>";
      leg.appendChild(li);
    });
    share.hidden = !list.length;

    drawChart(list);

    var tally = {};
    list.forEach(function (r) {
      var s = (r.s || []);
      if (!s.length && r.d) s = ["Egen beskrivelse"];
      s.forEach(function (x) { tally[x] = (tally[x] || 0) + 1; });
    });
    var top = Object.keys(tally).sort(function (a, b) { return tally[b] - tally[a]; });
    var max = top.length ? tally[top[0]] : 1, ul = $("rSmells");
    ul.innerHTML = top.length ? "" : '<li class="empty">Ingen meldinger i perioden.</li>';
    top.forEach(function (x) {
      var li = document.createElement("li");
      li.innerHTML = "<span>" + esc(SHORT[x] || x) + "</span><i style=\"width:" + (tally[x] / max * 100) + '%"></i><b>' + tally[x] + "</b>";
      ul.appendChild(li);
    });
  }

  // Bars over time, stacked by source. Hour bars for a day, day bars for a week/month, week bars for a year.
  function drawChart(list) {
    var unit = days === 1 ? 3600000 : days === 365 ? 7 * 86400000 : 86400000;
    var n = days === 1 ? 24 : days === 7 ? 7 : days === 30 ? 30 : 53;
    var now = Date.now(), bins = [];
    for (var i = 0; i < n; i++) bins.push({ prov: 0, cph: 0, other: 0 });
    list.forEach(function (r) {
      var idx = n - 1 - Math.floor((now - r.time) / unit);
      if (idx >= 0 && idx < n) bins[idx][r.cat]++;
    });
    var max = 1;
    bins.forEach(function (b) { max = Math.max(max, b.prov + b.cph + b.other); });
    var W = 320, H = 96, gap = n > 30 ? 1 : 2, bw = (W - gap * (n - 1)) / n, svg = "";
    bins.forEach(function (b, i) {
      var x = i * (bw + gap), y = H;
      ["other", "cph", "prov"].forEach(function (c) {
        if (!b[c]) return;
        var h = b[c] / max * (H - 4);
        y -= h;
        svg += '<rect class="' + c + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="1.5"/>';
      });
      if (!(b.prov + b.cph + b.other)) svg += '<rect class="none" x="' + x.toFixed(1) + '" y="' + (H - 2) + '" width="' + bw.toFixed(1) + '" height="2"/>';
    });
    var left = days === 1 ? "for 24 timer siden" : days === 365 ? "for et år siden" : fmtDay.format(new Date(now - (n - 1) * unit));
    $("rChart").innerHTML =
      '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="Antal meldinger over tid">' + svg + "</svg>" +
      '<div class="r-axis"><span>' + esc(left) + "</span><span>" + (days === 1 ? "nu" : "i dag") + "</span></div>" +
      '<div class="r-axis-max">højeste: ' + max + (days === 1 ? " i en time" : days === 365 ? " på en uge" : " på en dag") + "</div>";
  }

  // ---------- controls ----------
  function setView(v) {
    view = v;
    Array.prototype.forEach.call(document.querySelectorAll("#view button"), function (x) { x.setAttribute("aria-pressed", String(x.getAttribute("data-view") === v)); });
    $("viewText").textContent = VIEW_TEXT[v];
    $("keyDots").hidden = v !== "dots";
    $("keyHeat").hidden = v === "dots";
    $("keyHeatLabel").textContent = v === "source" ? "Linjer, der krydser" : "Meldinger tæt på hinanden";
    render();
  }
  Array.prototype.forEach.call(document.querySelectorAll("#view button"), function (b) {
    b.addEventListener("click", function () { setView(b.getAttribute("data-view")); });
  });
  Array.prototype.forEach.call(document.querySelectorAll("#period button"), function (b) {
    b.addEventListener("click", function () {
      days = Number(b.getAttribute("data-days"));
      Array.prototype.forEach.call(document.querySelectorAll("#period button"), function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      render();
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll(".r-toggles .tg"), function (b) {
    b.addEventListener("click", function () {
      var c = b.getAttribute("data-cat"), on = b.getAttribute("aria-pressed") !== "true";
      show[c] = on; b.setAttribute("aria-pressed", String(on));
      render();
    });
  });

  // ---------- data ----------
  function status(text, isError) {
    var el = $("rStatus");
    el.hidden = !text; el.textContent = text || "";
    el.classList.toggle("err", !!isError);
  }
  function load() {
    if (!CFG.ENDPOINT || CFG.ENDPOINT.indexOf("http") !== 0) { status("Kortet er ikke sat op endnu (ENDPOINT mangler i config.js).", true); return; }
    status("Henter meldinger…");
    fetch(CFG.ENDPOINT + "?reports=1&t=" + Math.floor(Date.now() / 60000), { redirect: "follow" })
      .then(function (res) { return res.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.error || "Ukendt fejl");
        if (j.off) { status("Kortet over meldinger er slået fra."); return; }
        if (!Array.isArray(j.reports)) { status("Serveren skal opdateres, før kortet kan vise meldinger (se SETUP.md).", true); return; }
        all = (j.reports || []).map(function (r) {
          r.time = Date.parse(r.t); r.cat = cat(r); return r;
        }).filter(function (r) { return !isNaN(r.time) && typeof r.lat === "number" && typeof r.lon === "number"; });
        status(all.length ? "" : "Der er ikke kommet nogen meldinger endnu.");
        // Start on the shortest period that has something to show
        if (all.length) {
          var newest = Math.max.apply(null, all.map(function (r) { return r.time; }));
          var age = (Date.now() - newest) / 86400000, pick = age < 1 ? 30 : age < 30 ? 30 : 365;
          if (pick !== days) document.querySelector('#period [data-days="' + pick + '"]').click();
        }
        setView(view);
      })
      .catch(function (e) { if (window.console) console.error(e); status("Kunne ikke hente meldingerne (" + e.message + "). Prøv igen om lidt.", true); });
  }
  load();
})();
