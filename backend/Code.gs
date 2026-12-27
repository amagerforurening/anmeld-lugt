/**
 * Anmeld lugt – backend (Google Apps Script, bound to a Google Sheet)
 *
 * Every report is added as a row in the sheet and sent as an email.
 * Emails are sent FROM the Google account that owns this script,
 * so set this up while logged in to the new account you made for the app.
 *
 * Needs these files next to it: Plume.gs and Kommune.gs (same as the app's docs/plume.js and
 * docs/kommune.js) and Email.gs (the HTML mail).
 *
 * Free quota on a normal Gmail account: 100 email recipients per day.
 * Each report uses one recipient per address it is sent to.
 */

var CONFIG = {
  // Where reports are emailed. Leave '' to send to the account that owns the script.
  OWNER_EMAIL: 'amagerforurening@gmail.com',

  // Each report also goes to the municipality the position is in. '' = don't send to that one.
  // Dragør's environmental cases are handled by Tårnby, so both use Tårnby's address.
  // Reports from Tårnby and Dragør that point to Prøvestenen also go to København, where Prøvestenen is.
  // Not if the airport is just as likely: down there it is then almost certainly the airport.
  KOMMUNE_EMAIL: 'virkmiljoe@tmf.kk.dk',     // København, and everywhere outside Tårnby and Dragør
  TAARNBY_EMAIL: 'miljo@taarnby.dk',
  DRAGOER_EMAIL: 'miljo@taarnby.dk',

  // Name of the tab in the sheet that collects reports
  SHEET_NAME: 'Rapporter',

  // Ignore reports from far away (km from Prøvestenen). Stops random spam from elsewhere.
  MAX_DISTANCE_KM: 25,

  // ---- Abuse protection (see "Abuse protection" in SETUP.md) ----
  MAX_REPORTS_PER_10_MIN: 30,     // all reports together; above this the app says "try again shortly"
  MAX_REPORTS_PER_DEVICE_HOUR: 6, // from one phone; more than this is marked suspicious
  MAX_KOMMUNE_PER_DAY: 30,        // mails per day to each municipality; after that only you get them
  MAX_COPIES_PER_DAY: 20,         // copies to citizens per day, all addresses together
  MAX_COPIES_PER_EMAIL_6H: 5,     // copies to the same citizen address

  // ---- The public map of reports (docs/meldinger.html) ----
  // Shows reports with their position rounded to ~200 m, time, smell types, strength and wind.
  // Never names, e-mail, phone, the free text, the address or suspicious reports. false = turn it off.
  PUBLIC_MAP: true,
  PUBLIC_MAP_DAYS: 365,           // how far back the map goes
};

// The smell types the app offers. Anything else sent to the server is dropped.
var ALLOWED_SMELLS = [
  'Benzin', 'Diesel', 'Olie', 'Tjære', 'Asfalt', 'Brændt', 'Gas', 'Svovl', 'Rådne æg',
  'Kemikalier', 'Opløsningsmiddel', 'Flybrændstof', 'Udstødning', 'Kloak', 'Affald', 'Andet',
];
// Combined names used before the types were split. Only read back (the public map), never accepted.
var OLD_SMELLS = [
  'Olie / benzin / diesel', 'Brændt / asfalt / tjære', 'Gas / svovl / rådne æg',
  'Kemikalier / opløsningsmiddel', 'Flybrændstof / udstødning', 'Kloak / affald',
];
function knownSmell_(x) { return ALLOWED_SMELLS.indexOf(x) >= 0 || OLD_SMELLS.indexOf(x) >= 0; }

var HEADERS = [
  'Modtaget', 'Lugt startede', 'Lugt stoppede', 'Fra Prøvestenen?', 'Afstand Prøvestenen (km)', 'Fra Lufthavnen?', 'Afstand Lufthavnen (km)',
  'Lugt (valgt)', 'Lugt (egen beskrivelse)', 'Styrke (1-5)',
  'Breddegrad', 'Længdegrad', 'Præcision (m)', 'Positionskilde', 'Adresse',
  'Vindretning (°)', 'Vind fra', 'Vindhastighed (m/s)', 'Vind målt',
  'Navn', 'E-mail', 'Telefon', 'Klienttid', 'Browser',
  'Sendt til', 'Kontrol', 'Enhed',
];

/** At most CONFIG.MAX_COPIES_PER_EMAIL_6H copies to the same address per 6 hours */
function underReceiptCap_(email) {
  var cache = CacheService.getScriptCache();
  var key = 'rc_' + Utilities.base64EncodeWebSafe(email.toLowerCase()).slice(0, 200);
  var n = Number(cache.get(key) || 0);
  if (n >= CONFIG.MAX_COPIES_PER_EMAIL_6H) return false;
  cache.put(key, String(n + 1), 21600); // 6 h is the longest CacheService keeps a value
  return true;
}

/** The app fetches a signed timestamp when the page loads and sends it back with the report. */
function doGet(e) {
  if (e && e.parameter && e.parameter.reports) {
    try { return json_(publicReports_()); }
    catch (err) { console.error(err); return json_({ ok: false, error: 'Serverfejl' }); }
  }
  return json_({ ok: true, service: 'anmeld-lugt', token: makeToken_() });
}

/**
 * The reports for the public map, with nothing that can identify anyone:
 * the position snaps to the middle of a ~200 m grid square, and contact details, the free text,
 * the street address and the device id are left out. Suspicious (quarantined) reports are skipped.
 * Cached for 5 minutes, so many visitors don't each read the whole sheet.
 */
/**
 * Last line of defence for the public map: copies ONLY these fields, and only values of the
 * expected shape. Anything else (a name, an e-mail, a phone number, free text) cannot get through,
 * even if a column is added or renamed later. Contact details are never read for the map at all.
 */
var PUBLIC_FIELDS_ = {
  t: function (v) { return typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v); },
  e: function (v) { return typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v); },
  lat: function (v) { return typeof v === 'number' && isFinite(v); },
  lon: function (v) { return typeof v === 'number' && isFinite(v); },
  s: function (v) { return Array.isArray(v) && v.every(knownSmell_); },
  p: function (v) { return v === null || v === 'yes' || v === 'maybe' || v === 'no'; },
  c: function (v) { return v === null || v === 'yes' || v === 'maybe' || v === 'no'; },
  d: function (v) { return v === 1; },
  k: function (v) { return typeof v === 'number' && v >= 1 && v <= 5; },
  wd: function (v) { return typeof v === 'number' && isFinite(v); },
  ws: function (v) { return typeof v === 'number' && isFinite(v); },
};
function publicOnly_(rep) {
  var o = {};
  Object.keys(PUBLIC_FIELDS_).forEach(function (k) {
    if (rep[k] !== undefined && PUBLIC_FIELDS_[k](rep[k])) o[k] = rep[k];
  });
  return o;
}

function publicReports_() {
  if (!CONFIG.PUBLIC_MAP) return { ok: true, off: true, reports: [] };
  var cache = CacheService.getScriptCache();
  var hit = cache.get('pub_reports');
  if (hit) return JSON.parse(hit);

  var sh = sheet_(), rows = sh.getDataRange().getValues(), head = rows.shift() || [];
  function col(name) { return head.indexOf(name); }
  var C = {
    start: col('Lugt startede'), end: col('Lugt stoppede'), prov: col('Fra Prøvestenen?'), cph: col('Fra Lufthavnen?'),
    smells: col('Lugt (valgt)'), desc: col('Lugt (egen beskrivelse)'), strength: col('Styrke (1-5)'),
    lat: col('Breddegrad'), lon: col('Længdegrad'), wdir: col('Vindretning (°)'), wspeed: col('Vindhastighed (m/s)'),
    sent: col('Sendt til'),
  };
  var LV = { 'JA': 'yes', 'Muligvis': 'maybe', 'Nej': 'no' };
  var since = Date.now() - CONFIG.PUBLIC_MAP_DAYS * 86400000;
  var STEP_LAT = 0.002, STEP_LON = 0.0035; // ≈ 220 m each way at Amager's latitude
  function snap(v, step) { return Math.round((Math.floor(v / step) + 0.5) * step * 1e5) / 1e5; }
  function at(r, i) { return i < 0 ? '' : r[i]; }

  var out = [];
  for (var i = rows.length - 1; i >= 0 && out.length < 3000; i--) {
    var r = rows[i];
    if (String(at(r, C.sent)).indexOf('Ingen') === 0) continue; // suspicious: never shown
    var start = at(r, C.start), lat = num_(at(r, C.lat)), lon = num_(at(r, C.lon));
    if (!(start instanceof Date) || lat === null || lon === null) continue;
    if (start.getTime() < since) continue;
    var end = at(r, C.end);
    var smells = String(at(r, C.smells) || '').split(', ').filter(knownSmell_);
    var rep = {
      t: start.toISOString(),
      lat: snap(lat, STEP_LAT), lon: snap(lon, STEP_LON),
      s: smells,
      p: LV[at(r, C.prov)] || null, c: LV[at(r, C.cph)] || null,
    };
    if (end instanceof Date) rep.e = end.toISOString();
    if (String(at(r, C.desc) || '').trim()) rep.d = 1; // only *that* there was a description, never the text
    var k = num_(at(r, C.strength)); if (k !== null) rep.k = k;
    var wd = num_(at(r, C.wdir)), ws = num_(at(r, C.wspeed));
    if (wd !== null && ws !== null) { rep.wd = Math.round(wd); rep.ws = Math.round(ws * 10) / 10; }
    out.push(publicOnly_(rep));
  }
  var res = { ok: true, updated: new Date().toISOString(), days: CONFIG.PUBLIC_MAP_DAYS, reports: out };
  var txt = JSON.stringify(res);
  if (txt.length < 95000) cache.put('pub_reports', txt, 300);
  return res;
}

function doPost(e) {
  try {
    return json_(handleReport_(JSON.parse(e.postData.contents), false));
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'Serverfejl' });
  }
}

/** trusted = true only for testSetup() in the editor: skips the spam checks */
function handleReport_(d, trusted) {
    // Honeypot: real people never fill this field
    if (d.website) return { ok: true, provestenen: 'no', lufthavnen: 'no', receipt: false };

    var lat = num_(d.lat), lon = num_(d.lon);
    // 'gps' = phone location, 'kort' = the person tapped/dragged on the map
    var source = d.locationSource === 'gps' ? 'GPS' : 'Valgt på kort';
    var smells = (Array.isArray(d.smells) ? d.smells : []).map(function (s) { return str_(s, 60); })
      .filter(function (s, i, a) { return ALLOWED_SMELLS.indexOf(s) >= 0 && a.indexOf(s) === i; });
    var desc = str_(d.description, 1000);
    var intensity = num_(d.intensity) === null ? null : Math.min(5, Math.max(1, Math.round(num_(d.intensity))));

    if (lat === null || lon === null) return { ok: false, error: 'Mangler position' };
    if (!smells.length && !desc) return { ok: false, error: 'Mangler lugtbeskrivelse' };

    // When did the smell start / stop? (null end = still there when reported)
    var nowMs = Date.now();
    var start = d.startTime ? new Date(d.startTime) : new Date(nowMs);
    var end = d.endTime ? new Date(d.endTime) : null;
    if (isNaN(start.getTime())) start = new Date(nowMs);
    if (end && isNaN(end.getTime())) end = null;
    if (start.getTime() > nowMs + 5 * 60000) return { ok: false, error: 'Starttidspunktet ligger i fremtiden' };
    if (nowMs - start.getTime() > 7 * 86400000) return { ok: false, error: 'Lugten skal være startet inden for den sidste uge' };
    if (end && end.getTime() < start.getTime()) return { ok: false, error: 'Sluttidspunktet er før starttidspunktet' };
    if (end && end.getTime() > nowMs + 5 * 60000) return { ok: false, error: 'Sluttidspunktet ligger i fremtiden' };
    var pastStart = nowMs - start.getTime() > 10 * 60000;

    if (Plume.relate('prov', lat, lon, null).km > CONFIG.MAX_DISTANCE_KM) return { ok: false, error: 'Positionen er for langt fra Amager' };
    // Only from København, Frederiksberg, Tårnby and Dragør (the app greys out the rest of the map)
    if (typeof Kommune !== 'undefined' && !Kommune.covers(lat, lon)) return { ok: false, error: 'Stedet er uden for København, Frederiksberg, Tårnby og Dragør' };

    if (!rateOk_()) return { ok: false, error: 'For mange meldinger lige nu – prøv igen om lidt' };

    // Fetch the wind on the server, so it cannot be faked. Fall back to what the phone saw.
    var wind = fetchWind_(pastStart ? start : null);
    if (!wind && d.clientWind && num_(d.clientWind.dir) !== null) {
      wind = { dir: num_(d.clientWind.dir), speed: num_(d.clientWind.speed), observed: str_(d.clientWind.observed, 40) + ' (fra telefonen)' };
    }

    // Below 1 m/s the wind direction means little, so we don't judge the source
    var windFrom = wind && wind.speed >= 1 ? wind.dir : null;
    var prov = Plume.relate('prov', lat, lon, windFrom);
    var cph = Plume.relate('cph', lat, lon, windFrom);
    var LV = { yes: 'JA', maybe: 'Muligvis', no: 'Nej' };
    function lv(x) { return x.level ? LV[x.level] : 'Ukendt'; }

    var now = new Date();
    var mapLink = (lat !== null) ? 'https://www.google.com/maps?q=' + lat.toFixed(5) + ',' + lon.toFixed(5) : '';

    var r = {
      name: str_(d.name, 100), email: str_(d.email, 150), phone: str_(d.phone, 30),
    };

    // Nearest street address, for the sheet and the mail
    var address = address_(lat, lon);

    // ---- spam checks + save to sheet (under one lock, so the counters stay right) ----
    var reportId = null, check;
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      check = trusted ? { suspicious: false, reasons: ['test fra editoren'], device: '' } : checkReport_(d, lat, lon, desc);
      var suspicious = check.suspicious;
      // Who gets the mail? Decided now, so the sheet can say it.
      // A test from the editor never goes to a municipality.
      var kommune = kommuneAt_(lat, lon);
      var wanted = [kommune];
      var RANK = { yes: 2, maybe: 1 };
      if (kommune.key !== 'kbh' && (RANK[prov.level] || 0) > (RANK[cph.level] || 0)) {
        wanted.push({ key: 'kbh', handler: 'Københavns Kommune', email: CONFIG.KOMMUNE_EMAIL });
      }
      // Almost certainly the airport: saved and on the map, but not mailed to a municipality.
      // d.airportOnly = the app already told the person so. Keep that promise even if the wind has
      // just shifted, because it also covers their contact details.
      var airportOnly = typeof Kommune !== 'undefined' && (Kommune.airportOnly(prov.level, cph.level, smells, desc) ||
        (d.airportOnly === true && Kommune.onlyJetFuel(smells, desc)));
      if (suspicious || trusted || airportOnly) wanted = [];
      wanted = wanted.filter(function (k) { return !!k.email; });
      var kommuner = wanted.filter(function (k) { return dailyTake_('kommune_' + k.key, CONFIG.MAX_KOMMUNE_PER_DAY); });
      var capped = wanted.filter(function (k) { return kommuner.indexOf(k) < 0; }).map(function (k) { return k.handler; });
      // The public map hides rows that start with 'Ingen'
      var sentTo = suspicious ? 'Ingen (mistænkelig – ikke sendt)' : airportOnly ? 'Kun ejer (lufthavnslugt – ikke sendt til kommunen)' :
        (kommuner.length ? kommuner.map(function (k) { return k.handler; }).join(' + ') + ' + ejer' : capped.length ? 'Kun ejer' : 'Ejer') +
        (capped.length ? ' (dagsgrænse nået for ' + capped.join(' og ') + ')' : '');
      var sh = sheet_();
      sh.appendRow([
        now, start, end || '(stadig)', lv(prov), round_(prov.km, 2), lv(cph), round_(cph.km, 2),
        cell_(smells.join(', ')), cell_(desc), intensity === null ? '' : intensity,
        lat, lon, num_(d.accuracy) || '', source, cell_(address || mapLink),
        wind ? wind.dir : '', wind ? compass_(wind.dir) : '', wind ? wind.speed : '', cell_(wind ? wind.observed : ''),
        cell_(r.name), cell_(r.email), cell_(r.phone), cell_(str_(d.clientTime, 40)), cell_(str_(d.userAgent, 200)),
        sentTo, cell_(check.reasons.join(', ') || 'OK'), cell_(check.device),
      ]);
      reportId = sh.getLastRow() - 1; // row 1 is the header
    } finally {
      lock.releaseLock();
    }

    // Suspicious: saved for you to look at, but nobody is emailed. The answer looks normal,
    // so whoever is behind it can't tell.
    if (suspicious) return { ok: true, provestenen: prov.level, lufthavnen: cph.level, receipt: false };

    // Links have no business in a smell report; remove them from what is emailed
    // (the sheet keeps the original text).
    var mailDesc = stripLinks_(desc), mailName = stripLinks_(r.name);

    // ---- email ----
    var tz = Session.getScriptTimeZone() || 'Europe/Copenhagen';
    var when = Utilities.formatDate(now, tz, 'dd-MM-yyyy HH.mm');
    var smellText = smells.concat(mailDesc ? ['"' + mailDesc + '"'] : []).join(' · ');

    var tag = (prov.level === 'yes' ? '[Prøvestenen] ' : prov.level === 'maybe' ? '[Prøvestenen?] ' : '') +
              (cph.level === 'yes' ? '[Lufthavnen] ' : cph.level === 'maybe' ? '[Lufthavnen?] ' : '');
    // Only when no municipality gets it: the subject is the same for everyone on the mail
    if (airportOnly) tag = '[Ikke sendt til kommunen] ' + tag;
    if (capped.length && !kommuner.length) tag = '[Ikke sendt til kommunen – dagsgrænse nået] ' + tag;
    var subject = tag + (end ? 'Lugtmelding ' : 'Lugt NU ') + Utilities.formatDate(start, tz, 'dd-MM HH.mm') + ' – ' +
      (smells.filter(function (x) { return x !== 'Andet'; })[0] || truncate_(mailDesc, 40)) + (address ? ' – ' + address.split(',')[0] : '');

    var lines = [];
    lines.push('LUGTMELDING – ' + when);
    var fmtT = function (t) { return Utilities.formatDate(t, tz, 'dd-MM-yyyy HH.mm'); };
    var mins = function (a, b) { var m = Math.round((b - a) / 60000); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' t ' + (m % 60) + ' min'; };
    lines.push('Lugten startede: ' + fmtT(start) + (pastStart ? ' (' + mins(start, now) + ' før meldingen)' : ''));
    lines.push(end ? 'Lugten forsvandt: ' + fmtT(end) + ' (varede ' + mins(start, end) + ')' : 'Lugten var der stadig, da den blev meldt.');
    lines.push('');
    function sourceLine(name, x) {
      var dist = x.km < 0.05 ? 'på stedet' : x.km.toFixed(1) + ' km væk';
      if (x.level === 'yes') return '>>> ' + name + ': JA – vinden blæste fra ' + name + ' mod borgeren (' + dist + '). <<<';
      if (x.level === 'maybe') return name + ': MULIGVIS – borgeren var lige uden for vindretningen fra ' + name + ' (' + dist + ').';
      if (x.level === 'no') return name + ': Nej – vinden kom ikke derfra (' + dist + ').';
      return name + ': kunne ikke afgøres (vindstille eller ingen vinddata) (' + dist + ').';
    }
    lines.push(sourceLine('Prøvestenen', prov));
    lines.push(sourceLine('Lufthavnen', cph));
    if (prov.level === 'no' && cph.level === 'no') lines.push('Kilden er sandsynligvis en anden.');
    lines.push('');
    lines.push('Lugt: ' + smellText);
    lines.push('Styrke: ' + (intensity === null ? 'ikke angivet' : intensity + ' af 5'));
    lines.push('');
    lines.push('Position: ' + lat.toFixed(5) + ', ' + lon.toFixed(5) + ' – ' +
      (source === 'GPS' ? 'GPS, præcision ca. ' + (num_(d.accuracy) || '?') + ' m' : 'valgt af borgeren på kortet'));
    lines.push('Kommune: ' + kommune.name + (airportOnly ? ' (ikke sendt dertil: ligner lugt fra lufthavnen)' : ''));
    lines.push('Kort: ' + mapLink);
    lines.push('Prøvestenen ligger mod ' + compass_(prov.bearing) + ', Lufthavnen mod ' + compass_(cph.bearing) + ' set fra borgeren.');
    lines.push('');
    if (wind) {
      lines.push((pastStart ? 'Vind da lugten startede' : 'Vind') + ' (DMI, Københavns Lufthavn): fra ' + compass_(wind.dir) + ' (' + Math.round(wind.dir) + '°), ' + wind.speed + ' m/s, målt ' + wind.observed);
      if (wind.speed < 1) lines.push('Bemærk: næsten vindstille – vindretningen er usikker, og lugt kan brede sig i alle retninger.');
    } else {
      lines.push('Vind: kunne ikke hentes fra DMI');
    }
    if (r.name || r.email || r.phone) {
      lines.push('');
      lines.push('Kontakt: ' + [mailName, r.email, r.phone].filter(String).join(', '));
    } else {
      lines.push('');
      lines.push('Kontakt: anonym melding');
    }
    lines.push('');
    lines.push('Sendt via borgerappen "Anmeld lugt" (uafhængigt borgerinitiativ).');
    var body = lines.join('\n');

    var to = [CONFIG.OWNER_EMAIL || Session.getEffectiveUser().getEmail()];
    kommuner.forEach(function (k) { if (to.indexOf(k.email) < 0) to.push(k.email); });

    var report = {
      id: reportId, received: now, start: start, end: end, pastStart: pastStart, tz: tz,
      lat: lat, lon: lon, accuracy: num_(d.accuracy), source: source, address: address, kommune: kommune.name + (airportOnly ? ' (ikke sendt dertil: ligner lugt fra lufthavnen)' : ''), mapLink: mapLink,
      smells: smells, desc: mailDesc, intensity: intensity, prov: prov, cph: cph, wind: wind,
      name: mailName, email: r.email, phone: r.phone,
    };
    var mapBlob = staticMap_(report);
    report.hasMap = !!mapBlob;

    var opts = { name: 'Anmeld lugt', htmlBody: buildEmailHtml_(report) };
    if (mapBlob) opts.inlineImages = { map: mapBlob };
    var emailOk = r.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email);
    if (emailOk) opts.replyTo = r.email;

    // Copy to the citizen as Bcc, if they asked for it. Capped per address and per day, so the
    // form can't be used to send mail to strangers from this account.
    var receipt = false;
    if (d.receipt === true && emailOk && MailApp.getRemainingDailyQuota() >= to.length + 1 &&
        underReceiptCap_(r.email) && dailyTakeLocked_('copies', CONFIG.MAX_COPIES_PER_DAY)) {
      opts.bcc = r.email;
      receipt = true;
    }

    if (MailApp.getRemainingDailyQuota() >= to.length) {
      opts.to = to.join(','); opts.subject = subject; opts.body = body;
      MailApp.sendEmail(opts);
    } else {
      receipt = false; // quota used up today – the report is still saved in the sheet
    }

    return { ok: true, provestenen: prov.level, lufthavnen: cph.level, receipt: receipt, airportOnly: airportOnly };
}

// ---------- abuse protection ----------

/**
 * Hidden checks. Each finding is a reason; one strong reason or two weak ones mark the report
 * as suspicious. Real people using the app pass all of them, and even a failed token fetch
 * (bad connection) is only one weak reason.
 *   d._g = { k: token from doGet, d: device id, e: ms since page load, i: taps/keys, w: webdriver }
 */
function checkReport_(d, lat, lon, desc) {
  var g = (d && typeof d._g === 'object' && d._g) || {};
  var strong = [], weak = [];
  var cache = CacheService.getScriptCache();
  function bump(key, ttl) { var n = Number(cache.get(key) || 0) + 1; cache.put(key, String(n), ttl); return n; }
  function h(s) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s))).slice(0, 16); }

  // 1. The signed token from when the page loaded
  var tok = checkToken_(g.k);
  if (tok === 'missing') weak.push('ingen token');
  else if (tok === 'bad') strong.push('falsk token');
  else if (tok === 'old') weak.push('gammel token');
  else if (tok < 1500) strong.push('sendt ' + tok + ' ms efter token');
  if (tok !== 'missing' && tok !== 'bad' && bump('tk_' + h(g.k), 21600) > 8) strong.push('samme token brugt mange gange');

  // 2. Time from page load to send, as the page measured it
  var elapsed = num_(g.e);
  if (elapsed !== null && elapsed < 3000) strong.push('udfyldt på ' + Math.round(elapsed) + ' ms');

  // 3. Did anyone touch the page?
  if (!(num_(g.i) > 0)) weak.push('ingen tryk/taster');

  // 4. Browser says it is remote-controlled
  if (g.w === true) strong.push('automatiseret browser');
  if (!str_(d.userAgent, 10)) weak.push('ingen browserinfo');

  // 5. Per device
  var device = /^[a-f0-9]{16,64}$/.test(String(g.d || '')) ? String(g.d).slice(0, 12) : '';
  if (!device) weak.push('intet enheds-id');
  else if (bump('dv_' + device + '_' + Math.floor(Date.now() / 3600000), 3700) > CONFIG.MAX_REPORTS_PER_DEVICE_HOUR) strong.push('mange meldinger fra samme enhed');

  // 6. Many reports from the same ~250 m square within 10 minutes (weak: neighbours may smell it together)
  var cell = Math.round(lat * 450) + '_' + Math.round(lon * 250);
  if (bump('cl_' + cell + '_' + Math.floor(Date.now() / 600000), 700) > 8) weak.push('mange meldinger fra samme sted');

  // 7. The same own words from several reports within an hour
  var norm = desc.toLowerCase().replace(/[^a-zæøå0-9]+/g, ' ').trim();
  if (norm.length >= 12 && bump('tx_' + h(norm), 3600) > 2) strong.push('samme tekst flere gange');

  var reasons = strong.concat(weak);
  return { suspicious: strong.length > 0 || weak.length >= 2, reasons: reasons, device: device };
}

/** Signed timestamp: "<ms>.<signature>". The secret is made once and kept in the script's properties. */
function tokenSecret_() {
  var p = PropertiesService.getScriptProperties();
  var s = p.getProperty('TOKEN_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('TOKEN_SECRET', s); }
  return s;
}
function sign_(v) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(String(v), tokenSecret_())).slice(0, 22);
}
function makeToken_() { var t = String(Date.now()); return t + '.' + sign_(t); }
/** Returns the token's age in ms, or 'missing' / 'bad' / 'old' */
function checkToken_(k) {
  if (!k || typeof k !== 'string') return 'missing';
  var parts = k.split('.');
  if (parts.length !== 2 || !/^\d{12,14}$/.test(parts[0]) || sign_(parts[0]) !== parts[1]) return 'bad';
  var age = Date.now() - Number(parts[0]);
  if (age < -60000) return 'bad';
  if (age > 2 * 86400000) return 'old';
  return Math.max(0, age);
}

/** Counter per calendar day, kept in script properties. Call while holding the script lock. */
function dailyTake_(name, limit) {
  var p = PropertiesService.getScriptProperties();
  var today = Utilities.formatDate(new Date(), 'Europe/Copenhagen', 'yyyyMMdd');
  var key = 'day_' + name + '_' + today;
  var n = Number(p.getProperty(key) || 0);
  if (n >= limit) return false;
  p.setProperty(key, String(n + 1));
  if (n === 0) { // first one today: clear out old days
    p.getKeys().forEach(function (k) { if (k.indexOf('day_' + name + '_') === 0 && k !== key) p.deleteProperty(k); });
  }
  return true;
}
function dailyTakeLocked_(name, limit) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return dailyTake_(name, limit); } finally { lock.releaseLock(); }
}

/** Text that starts with = + - @ would be run as a formula by Google Sheets. Make it plain text. */
function cell_(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

/** Remove web links (http..., www..., or something.com/...) from free text */
function stripLinks_(s) {
  return String(s || '')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[link fjernet]')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|biz|io|ru|cn|xyz|top|link|click|site|online|shop|app|dk|eu|me|co|ly)(?:\/\S*)?\b/gi, '[link fjernet]');
}

// ---------- helpers ----------

/** The municipality at a position, with the address its reports go to */
function kommuneAt_(lat, lon) {
  // Kommune.gs missing from the project: behave as before rather than lose the report
  if (typeof Kommune === 'undefined') return { key: 'kbh', name: 'Københavns Kommune', handler: 'Københavns Kommune', email: CONFIG.KOMMUNE_EMAIL };
  var k = Kommune.at(lat, lon);
  var email = { kbh: CONFIG.KOMMUNE_EMAIL, taarnby: CONFIG.TAARNBY_EMAIL, dragoer: CONFIG.DRAGOER_EMAIL }[k.key];
  return { key: k.key, name: k.name, handler: k.handler, email: email };
}

function fetchWind_(at) {
  try {
    var base = 'https://opendataapi.dmi.dk/v2/metObs/collections/observation/items?stationId=06180&parameterId=';
    var q = '&period=latest';
    if (at) {
      var iso = function (t) { return t.toISOString().slice(0, 19) + 'Z'; };
      q = '&datetime=' + iso(new Date(at.getTime() - 40 * 60000)) + '/' + iso(at) + '&sortorder=observed,DESC&limit=1';
    }
    var reqs = UrlFetchApp.fetchAll([
      { url: base + 'wind_dir' + q, muteHttpExceptions: true },
      { url: base + 'wind_speed' + q, muteHttpExceptions: true },
    ]);
    var dir = JSON.parse(reqs[0].getContentText()).features[0].properties;
    var spd = JSON.parse(reqs[1].getContentText()).features[0].properties;
    var tz = Session.getScriptTimeZone() || 'Europe/Copenhagen';
    return { dir: dir.value, speed: spd.value, observed: 'kl. ' + Utilities.formatDate(new Date(dir.observed), tz, 'HH.mm') };
  } catch (e) {
    return null;
  }
}

function rateOk_() {
  var cache = CacheService.getScriptCache();
  var key = 'n_' + Math.floor(Date.now() / 600000);
  var n = Number(cache.get(key) || 0);
  if (n >= CONFIG.MAX_REPORTS_PER_10_MIN) return false;
  cache.put(key, String(n + 1), 700);
  return true;
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.SHEET_NAME);
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  } else if (sh.getLastColumn() < HEADERS.length) {
    // An older version made the sheet: add the new column names
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  }
  return sh;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function num_(v) { var n = Number(v); return (v === null || v === '' || v === undefined || isNaN(n)) ? null : n; }
function str_(v, max) { return (v === null || v === undefined) ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max); }
function round_(v, dec) { return v === null ? '' : Number(v.toFixed(dec)); }
function truncate_(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function toRad_(d) { return d * Math.PI / 180; }
function bearing_(lat1, lon1, lat2, lon2) {
  var dLon = toRad_(lon2 - lon1);
  var y = Math.sin(dLon) * Math.cos(toRad_(lat2));
  var x = Math.cos(toRad_(lat1)) * Math.sin(toRad_(lat2)) - Math.sin(toRad_(lat1)) * Math.cos(toRad_(lat2)) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function distanceKm_(lat1, lon1, lat2, lon2) {
  var dLat = toRad_(lat2 - lat1), dLon = toRad_(lon2 - lon1);
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad_(lat1)) * Math.cos(toRad_(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function compass_(deg) {
  var n = ['N', 'NNØ', 'NØ', 'ØNØ', 'Ø', 'ØSØ', 'SØ', 'SSØ', 'S', 'SSV', 'SV', 'VSV', 'V', 'VNV', 'NV', 'NNV'];
  return n[Math.round(deg / 22.5) % 16];
}

/** Run this once from the editor to approve permissions and send yourself a test email. */
function testSetup() {
  var fake = {
    postData: { contents: JSON.stringify({
      lat: 55.6655, lon: 12.6305, accuracy: 12, locationSource: 'gps', smells: ['Benzin'],
      description: 'TEST – ignorer', intensity: 3, clientTime: new Date().toISOString(),
    }) },
  };
  // Run as trusted: an editor test has no token, so the spam checks would hold it back.
  // Trusted reports are only mailed to the owner, never to a municipality.
  var out = JSON.stringify(handleReport_(JSON.parse(fake.postData.contents), true));
  console.log(out);
  console.log('Token-test: ' + (checkToken_(makeToken_()) >= 0 ? 'OK' : 'FEJL'));
  console.log('E-mails tilbage i dag: ' + MailApp.getRemainingDailyQuota());
}
