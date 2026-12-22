/**
 * Anmeld lugt – HTML-mail til kommunen.
 *
 * Bygget med tabeller og inline-styles, så den ser rigtig ud i Outlook, Gmail og på telefonen.
 * Kortet er et statisk Google-kort fra Apps Scripts indbyggede Maps-tjeneste (ingen API-nøgle),
 * vedhæftet som inline-billede (cid:map).
 */

var MAIL = {
  prov: '#b5179e', provSoft: '#fbe8f6',
  cph: '#c98a00', cphSoft: '#fbf2dc',
  ink: '#0c1c26', ink2: '#364955', muted: '#667a86', line: '#dbe3e7', bg: '#f2f5f6',
  teal: '#0f766e', blue: '#2563eb', live: '#c0262d', liveSoft: '#fdecec',
  font: "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
};

function esc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

var DIR8_DA = ['nord', 'nordøst', 'øst', 'sydøst', 'syd', 'sydvest', 'vest', 'nordvest'];
function dir8da_(deg) { return DIR8_DA[Math.round(deg / 45) % 8]; }
// Arrow showing where the air is going (wind FROM north blows south ↓)
function windArrow_(from) { return ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][Math.round(((from + 180) % 360) / 45) % 8]; }

function kmDa_(km) { return km < 0.05 ? 'på stedet' : (Math.round(km * 10) / 10).toString().replace('.', ',') + ' km'; }

function durDa_(ms) {
  var m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return m + ' min';
  var h = Math.floor(m / 60), r = m % 60;
  return h + (h === 1 ? ' time' : ' timer') + (r ? ' ' + r + ' min' : '');
}

/** The headline: what does the wind say about the source? */
function verdict_(rep) {
  var p = rep.prov.level, c = rep.cph.level, bl = 'blæste';
  if (!rep.wind) return { color: MAIL.muted, soft: MAIL.bg, title: 'Kilde ukendt', text: 'Vinddata kunne ikke hentes fra DMI.' };
  if (rep.wind.speed < 1) return { color: MAIL.muted, soft: MAIL.bg, title: 'Næsten vindstille', text: 'Uden vind kan lugten komme fra alle retninger. Prøvestenen var ' + kmDa_(rep.prov.km) + ' væk.' };
  if (p === 'yes' && c === 'yes') return { color: MAIL.prov, soft: MAIL.provSoft, title: 'Prøvestenen eller Lufthavnen', text: 'Begge lå i vindretningen. Lugtbeskrivelsen kan hjælpe med at skelne.' };
  if (p === 'yes') return { color: MAIL.prov, soft: MAIL.provSoft, title: 'Sandsynligvis fra Prøvestenen', text: 'Vinden ' + bl + ' fra Prøvestenen mod borgeren, der var ' + kmDa_(rep.prov.km) + ' væk.' };
  if (c === 'yes') return { color: MAIL.cph, soft: MAIL.cphSoft, title: 'Sandsynligvis fra Lufthavnen', text: 'Vinden ' + bl + ' fra Københavns Lufthavn mod borgeren – ikke fra Prøvestenen.' };
  if (p === 'maybe') return { color: MAIL.prov, soft: MAIL.provSoft, title: 'Muligvis fra Prøvestenen', text: 'Borgeren var lige uden for vindretningen fra Prøvestenen (' + kmDa_(rep.prov.km) + ' væk). Vinden svinger, så det er muligt.' };
  if (c === 'maybe') return { color: MAIL.cph, soft: MAIL.cphSoft, title: 'Muligvis fra Lufthavnen', text: 'Borgeren var lige uden for vindretningen fra Lufthavnen. Vinden svinger, så det er muligt.' };
  return { color: MAIL.teal, soft: '#e2f2ef', title: 'Ikke fra Prøvestenen eller Lufthavnen', text: 'Vinden kom fra ' + dir8da_(rep.wind.dir) + '. Kilden er sandsynligvis en anden – se den blå kegle på kortet.' };
}

/** Destination point (km along a bearing) – for the cone */
function destPt_(lat, lon, brg, km) {
  var R = Math.PI / 180, d = km / 6371, t = brg * R, la = lat * R, lo = lon * R;
  var la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
  var lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [la2 / R, lo2 / R];
}

/** Map view (centre + zoom) that shows the citizen and the source that matters */
function mapView_(rep) {
  var key;
  if (rep.prov.level === 'yes' || rep.prov.level === 'maybe') key = 'prov';
  else if (rep.cph.level === 'yes' || rep.cph.level === 'maybe') key = 'cph';
  else key = rep.prov.km <= rep.cph.km ? 'prov' : 'cph';
  var c = Plume.SOURCES[key].center;
  // What must be visible: the citizen's pin, and the source (its middle ± ~0.6 km).
  // Pick the closest whole zoom where both fit in the 600 x 340 image, then keep the citizen
  // as near the middle as that zoom allows: the map only slides towards the source when it has to.
  var W = 600, H = 340, SRC_KM = 0.6;
  var dLat = SRC_KM / 111, dLon = SRC_KM / (111 * Math.cos(c.lat * Math.PI / 180));
  function frame(z) {
    var me = px_(rep.lat, rep.lon, z), a = px_(c.lat + dLat, c.lon - dLon, z), b = px_(c.lat - dLat, c.lon + dLon, z);
    // the pin reaches ~44 px above the point; leave a little room on the other sides
    var box = { minX: Math.min(me.x - 16, a.x), maxX: Math.max(me.x + 16, b.x), minY: Math.min(me.y - 44, a.y), maxY: Math.max(me.y + 8, b.y) };
    box.fits = box.maxX - box.minX <= W - 20 && box.maxY - box.minY <= H - 20;
    box.me = me;
    return box;
  }
  var z = 15, f = frame(z);
  while (!f.fits && z > 9) f = frame(--z);
  var cx = clamp_(f.me.x, f.maxX - W / 2 + 10, f.minX + W / 2 - 10);
  var cy = clamp_(f.me.y - 18, f.maxY - H / 2 + 10, f.minY + H / 2 - 10); // -18: centre the pin, not its tip
  var ll = unpx_(cx, cy, z);
  return { lat: ll.lat, lon: ll.lon, zoom: z };
}
// Web Mercator: lat/lon <-> world pixels at a zoom level (the same maths Google Maps uses)
function px_(lat, lon, z) {
  var s = 256 * Math.pow(2, z), sin = Math.sin(lat * Math.PI / 180);
  return { x: (lon + 180) / 360 * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}
function unpx_(x, y, z) {
  var s = 256 * Math.pow(2, z), n = Math.PI - 2 * Math.PI * y / s;
  return { lat: 180 / Math.PI * Math.atan(Math.sinh(n)), lon: x / s * 360 - 180 };
}
function clamp_(v, lo, hi) { return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)); }

/** Everything the map shows, as plain data (also used by the preview script) */
function mapSpec_(rep) {
  var v = mapView_(rep), paths = [];
  var windy = rep.wind && rep.wind.speed >= 1;
  if (windy) {
    paths.push({ pts: Plume.polygon('prov', rep.wind.dir, 9), weight: 1, color: '0xB5179E99', fill: '0xB5179E2E' });
    paths.push({ pts: Plume.polygon('cph', rep.wind.dir, 9), weight: 1, color: '0xC98A0099', fill: '0xC98A002E' });
  }
  paths.push({ pts: Plume.footprint('prov'), weight: 2, color: '0xB5179EFF', fill: '0xB5179E66' });
  paths.push({ pts: Plume.footprint('cph'), weight: 2, color: '0xC98A00FF', fill: '0xC98A0066' });
  if (windy) {
    var cone = [[rep.lat, rep.lon]];
    for (var a = -6; a <= 6; a += 2) cone.push(destPt_(rep.lat, rep.lon, rep.wind.dir + a, 10));
    paths.push({ pts: cone, weight: 1, color: '0x2563EB55', fill: '0x2563EB40' });
    paths.push({ pts: [[rep.lat, rep.lon], destPt_(rep.lat, rep.lon, rep.wind.dir, 10)], weight: 3, color: '0x2563EBCC', open: true });
  }
  return { width: 600, height: 340, center: v, paths: paths, marker: { lat: rep.lat, lon: rep.lon } };
}

/** Render the map with Apps Script's built-in static maps. Returns a PNG blob, or null. */
function staticMap_(rep) {
  try {
    var s = mapSpec_(rep);
    var m = Maps.newStaticMap().setSize(s.width, s.height).setLanguage('da')
      .setMapType(Maps.StaticMap.Type.ROADMAP).setCenter(s.center.lat, s.center.lon).setZoom(s.center.zoom);
    s.paths.forEach(function (p) {
      m.setPathStyle(Math.max(1, p.weight), p.color, p.open ? '0x00000000' : p.fill);
      m.beginPath();
      p.pts.forEach(function (q) { m.addPoint(q[0], q[1]); });
      if (!p.open) m.addPoint(p.pts[0][0], p.pts[0][1]);
      m.endPath();
    });
    m.setMarkerStyle(Maps.StaticMap.MarkerSize.MID, '0x2563EB', 'B');
    m.addMarker(s.marker.lat, s.marker.lon);
    return m.getBlob().setName('kort.png');
  } catch (e) {
    console.warn('Kort kunne ikke laves: ' + e);
    return null;
  }
}

/** Nearest street address (Google geocoder, built in). Returns '' if none. */
function address_(lat, lon) {
  try {
    var r = Maps.newGeocoder().setLanguage('da').reverseGeocode(lat, lon);
    if (r.status === 'OK' && r.results.length) return r.results[0].formatted_address.replace(/, Danmark$/, '');
  } catch (e) {}
  return '';
}

function button_(href, label, bg, fg) {
  return '<a href="' + esc_(href) + '" style="display:inline-block;background:' + bg + ';color:' + (fg || '#ffffff') +
    ';font-family:' + MAIL.font + ';font-size:14px;font-weight:700;text-decoration:none;padding:11px 18px;border-radius:8px;margin:4px 8px 4px 0;">' + label + '</a>';
}

function row_(label, html) {
  return '<tr><td valign="top" style="padding:9px 12px 9px 0;width:110px;font-family:' + MAIL.font + ';font-size:13px;color:' + MAIL.muted + ';border-top:1px solid ' + MAIL.line + ';">' + label + '</td>' +
    '<td valign="top" style="padding:9px 0;font-family:' + MAIL.font + ';font-size:15px;color:' + MAIL.ink + ';border-top:1px solid ' + MAIL.line + ';">' + html + '</td></tr>';
}

/**
 * rep: { id, received, start, end, pastStart, lat, lon, accuracy, source, address, mapLink,
 *        smells[], desc, intensity, prov, cph, wind, name, email, phone, hasMap, tz }
 */
function buildEmailHtml_(rep) {
  var F = MAIL.font, tz = rep.tz;
  var t = function (d) { return Utilities.formatDate(d, tz, 'HH.mm'); };
  var dt = function (d) { return Utilities.formatDate(d, tz, 'dd-MM-yyyy HH.mm'); };
  var v = verdict_(rep);
  var live = !rep.end;

  // --- status strip ---
  var status = live
    ? '<span style="color:' + MAIL.live + ';font-weight:700;">&#9679; LUGTEN VAR DER STADIG</span> &nbsp;da den blev meldt kl. ' + t(rep.received) +
      ' &middot; startede kl. ' + t(rep.start) + (rep.pastStart ? ' (' + durDa_(rep.received - rep.start) + ' før)' : '')
    : '<span style="color:' + MAIL.ink2 + ';font-weight:700;">&#9675; Lugten er forsvundet</span> &nbsp;' + t(rep.start) + '–' + t(rep.end) +
      ' &middot; varede ' + durDa_(rep.end - rep.start);

  // --- smell chips ---
  var chips = rep.smells.filter(function (s) { return s !== 'Andet'; }).map(function (s) {
    return '<span style="display:inline-block;background:' + MAIL.bg + ';border:1px solid ' + MAIL.line + ';border-radius:14px;padding:3px 10px;margin:0 4px 4px 0;font-size:14px;">' + esc_(s) + '</span>';
  }).join('');
  var smellHtml = (chips || '') + (rep.desc ? '<div style="margin-top:' + (chips ? '6' : '0') + 'px;font-style:italic;color:' + MAIL.ink2 + ';">&ldquo;' + esc_(rep.desc) + '&rdquo;</div>' : '');

  // --- intensity bar ---
  var LEVELS = ['', 'Svag', 'Let', 'Tydelig', 'Kraftig', 'Meget kraftig'];
  var SHADES = ['#fbe3f5', '#f3bfe6', '#e690d3', '#c94fb3', '#941780'];
  var intensityHtml = 'Ikke angivet';
  if (rep.intensity) {
    intensityHtml = '<table cellpadding="0" cellspacing="0" border="0" style="display:inline-table;vertical-align:middle;"><tr>';
    for (var i = 1; i <= 5; i++) {
      intensityHtml += '<td style="width:22px;height:12px;background:' + (i <= rep.intensity ? SHADES[i - 1] : MAIL.line) + ';border-radius:3px;font-size:0;line-height:0;">&nbsp;</td><td style="width:3px;font-size:0;">&nbsp;</td>';
    }
    intensityHtml += '</tr></table> &nbsp;<b>' + rep.intensity + ' af 5</b> &ndash; ' + LEVELS[rep.intensity];
  }

  // --- where ---
  var where = (rep.address ? '<b>' + esc_(rep.address) + '</b><br>' : '') +
    '<span style="color:' + MAIL.muted + ';font-size:13px;">' + rep.lat.toFixed(5) + ', ' + rep.lon.toFixed(5) + ' &middot; ' +
    (rep.source === 'GPS' ? 'GPS, ca. ' + (rep.accuracy || '?') + ' m præcis' : 'valgt af borgeren på kortet') + '</span>';

  // --- wind ---
  var windHtml = 'Kunne ikke hentes fra DMI';
  if (rep.wind) {
    windHtml = '<span style="font-size:20px;line-height:1;color:' + MAIL.blue + ';">' + windArrow_(rep.wind.dir) + '</span> &nbsp;<b>Fra ' + dir8da_(rep.wind.dir) + ' (' + Math.round(rep.wind.dir) + '°)' +
      '</b>, ' + String(rep.wind.speed).replace('.', ',') + ' m/s' +
      '<br><span style="color:' + MAIL.muted + ';font-size:13px;">DMI, Københavns Lufthavn, målt ' + esc_(rep.wind.observed) + (rep.pastStart ? ' (da lugten startede)' : '') + '</span>';
  }

  var dist = '<span style="color:' + MAIL.prov + ';">&#9632;</span> Prøvestenen ' + kmDa_(rep.prov.km) +
    ' &nbsp; <span style="color:' + MAIL.cph + ';">&#9632;</span> Lufthavnen ' + kmDa_(rep.cph.km);

  // --- contact ---
  var hasContact = rep.name || rep.email || rep.phone;
  var contact;
  if (hasContact) {
    var subj = 'Svar på din lugtmelding fra ' + dt(rep.start);
    contact = '<div style="font-family:' + F + ';font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:' + MAIL.teal + ';">Borgeren vil gerne have svar</div>' +
      '<div style="font-family:' + F + ';font-size:16px;color:' + MAIL.ink + ';margin:6px 0 10px;">' +
      (rep.name ? '<b>' + esc_(rep.name) + '</b><br>' : '') +
      (rep.email ? '<a href="mailto:' + esc_(rep.email) + '" style="color:' + MAIL.teal + ';">' + esc_(rep.email) + '</a><br>' : '') +
      (rep.phone ? '<a href="tel:' + esc_(rep.phone.replace(/\s/g, '')) + '" style="color:' + MAIL.teal + ';">' + esc_(rep.phone) + '</a>' : '') + '</div>' +
      (rep.email ? button_('mailto:' + rep.email + '?subject=' + encodeURIComponent(subj), 'Svar borgeren', MAIL.teal) : '') +
      (rep.phone ? button_('tel:' + rep.phone.replace(/\s/g, ''), 'Ring op', '#ffffff', MAIL.teal).replace('border-radius:8px;', 'border-radius:8px;border:1.5px solid ' + MAIL.teal + ';') : '');
  } else {
    contact = '<div style="font-family:' + F + ';font-size:14px;color:' + MAIL.muted + ';">Anonym melding – borgeren har ikke oplyst kontaktoplysninger.</div>';
  }

  var mapImg = rep.hasMap
    ? '<a href="' + esc_(rep.mapLink) + '"><img src="cid:map" width="552" alt="Kort over borgerens position, Prøvestenen, Lufthavnen og vindretningen" style="display:block;width:100%;max-width:552px;height:auto;border:1px solid ' + MAIL.line + ';border-radius:10px;"></a>' +
      '<div style="font-family:' + F + ';font-size:12px;color:' + MAIL.muted + ';padding-top:8px;line-height:1.6;">' +
      '<span style="color:' + MAIL.blue + ';">&#9679;</span> B = borgeren &nbsp; ' +
      '<span style="color:' + MAIL.blue + ';">&#9650;</span> Blå kegle: hvor lugten sandsynligvis kom fra &nbsp; ' +
      '<span style="color:' + MAIL.prov + ';">&#9632;</span> Prøvestenen &nbsp; <span style="color:' + MAIL.cph + ';">&#9632;</span> Lufthavnen (lys farve = hvor luften derfra drev hen)</div>'
    : '';

  var preheader = v.title + ' · ' + (live ? 'lugten var der stadig' : 'lugten er forsvundet') + ' · ' + (rep.address || '');

  return '<!DOCTYPE html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lugtmelding</title></head>' +
    '<body style="margin:0;padding:0;background:' + MAIL.bg + ';">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + esc_(preheader) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + MAIL.bg + ';"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid ' + MAIL.line + ';border-radius:14px;overflow:hidden;">' +

    // top bar
    '<tr><td style="background:' + MAIL.ink + ';padding:16px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td style="font-family:' + F + ';font-size:16px;font-weight:700;color:#ffffff;">Lugtmelding &middot; Amager</td>' +
    '<td align="right" style="font-family:' + F + ';font-size:13px;color:#b9c7cf;">' + (rep.id ? '#' + rep.id + ' &middot; ' : '') + dt(rep.received) + '</td>' +
    '</tr></table></td></tr>' +

    // status
    '<tr><td style="background:' + (live ? MAIL.liveSoft : MAIL.bg) + ';padding:11px 24px;font-family:' + F + ';font-size:14px;color:' + MAIL.ink + ';">' + status + '</td></tr>' +

    // verdict
    '<tr><td style="padding:20px 24px 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + v.soft + ';border-left:6px solid ' + v.color + ';border-radius:8px;"><tr><td style="padding:14px 18px;">' +
    '<div style="font-family:' + F + ';font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:' + v.color + ';">Vurdering ud fra vinden</div>' +
    '<div style="font-family:' + F + ';font-size:22px;font-weight:700;color:' + MAIL.ink + ';padding-top:4px;">' + esc_(v.title) + '</div>' +
    '<div style="font-family:' + F + ';font-size:14px;color:' + MAIL.ink2 + ';padding-top:4px;">' + esc_(v.text) + '</div>' +
    '</td></tr></table></td></tr>' +

    // map
    (mapImg ? '<tr><td style="padding:16px 24px 0;">' + mapImg + '</td></tr>' : '') +

    // facts
    '<tr><td style="padding:16px 24px 6px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    row_('Lugt', smellHtml || 'Ikke angivet') +
    row_('Styrke', intensityHtml) +
    row_('Hvornår', 'Startede ' + dt(rep.start) + '<br>' + (live ? '<span style="color:' + MAIL.live + ';font-weight:700;">Stadig til stede ved meldingen</span>' : 'Forsvandt ' + t(rep.end) + ' (varede ' + durDa_(rep.end - rep.start) + ')')) +
    row_('Hvor', where) +
    (rep.kommune ? row_('Kommune', esc_(rep.kommune)) : '') +
    row_('Vind', windHtml) +
    row_('Afstand', dist) +
    '</table></td></tr>' +

    // actions
    '<tr><td style="padding:6px 24px 4px;">' + button_(rep.mapLink, 'Åbn i Google Maps', MAIL.ink) + '</td></tr>' +

    // contact
    '<tr><td style="padding:14px 24px 22px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ' + MAIL.line + ';border-radius:10px;"><tr><td style="padding:14px 18px;">' + contact + '</td></tr></table></td></tr>' +

    // footer
    '<tr><td style="background:' + MAIL.bg + ';padding:14px 24px;font-family:' + F + ';font-size:12px;line-height:1.5;color:' + MAIL.muted + ';">' +
    'Sendt automatisk af borgerappen &ldquo;Anmeld lugt&rdquo; (uafhængigt borgerinitiativ). Vinddata fra DMI. Vurderingen bygger på vindretningen målt i Kastrup og er vejledende.' +
    (rep.email ? ' Tryk &ldquo;Svar&rdquo; for at skrive direkte til borgeren.' : '') +
    '</td></tr>' +

    '</table></td></tr></table></body></html>';
}
