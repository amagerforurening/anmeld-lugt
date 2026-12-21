// Small QR code generator: byte mode, error correction level M, versions 1–10 (up to 213 bytes).
// Used to show the app's own address on a computer screen, so it can be opened on a phone,
// without sending the address to any outside service.
//   QR.svg(text, {label})  -> SVG markup
//   QR.matrix(text)        -> rows of booleans (true = dark module)
var QR = (function () {
  "use strict";

  // Level M per version: [EC codewords per block, [number of blocks, data codewords per block], ...]
  var BLOCKS = [null,
    [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
    [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
  var ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  // ---- GF(256) arithmetic and Reed–Solomon error correction ----
  var EXP = [], LOG = [];
  (function () {
    for (var i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
    for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  function mul(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }
  function rsRemainder(data, ecLen) {
    // generator polynomial (x - a^0)(x - a^1)...(x - a^(ecLen-1)), highest power first
    var g = [1];
    for (var i = 0; i < ecLen; i++) {
      var next = [];
      for (var j = 0; j <= g.length; j++) next[j] = (j < g.length ? g[j] : 0) ^ (j > 0 ? mul(g[j - 1], EXP[i]) : 0);
      g = next;
    }
    var r = data.concat([]);
    for (i = 0; i < ecLen; i++) r.push(0);
    for (i = 0; i < data.length; i++) {
      var f = r[i];
      if (f) for (j = 0; j < g.length; j++) r[i + j] ^= mul(g[j], f);
    }
    return r.slice(data.length);
  }

  function utf8(text) {
    var s = unescape(encodeURIComponent(text)), out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }
  function dataCodewords(v) {
    var b = BLOCKS[v], n = 0;
    for (var i = 1; i < b.length; i++) n += b[i][0] * b[i][1];
    return n;
  }

  // ---- Text -> final codeword sequence (data + error correction, interleaved) ----
  function codewords(bytes, v) {
    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4);                                   // mode: byte
    put(bytes.length, v < 10 ? 8 : 16);          // character count
    for (var i = 0; i < bytes.length; i++) put(bytes[i], 8);
    var capBits = dataCodewords(v) * 8;
    put(0, Math.min(4, capBits - bits.length));  // terminator
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (i = 0; i < bits.length; i += 8) {
      var byte = 0;
      for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[i + k];
      data.push(byte);
    }
    for (var p = 0; data.length < capBits / 8; p++) data.push(p % 2 ? 0x11 : 0xec); // pad bytes

    var b = BLOCKS[v], ecLen = b[0], blocks = [], pos = 0;
    for (i = 1; i < b.length; i++) for (k = 0; k < b[i][0]; k++) {
      var d = data.slice(pos, pos + b[i][1]);
      pos += b[i][1];
      blocks.push({ d: d, e: rsRemainder(d, ecLen) });
    }
    var out = [], maxD = 0;
    blocks.forEach(function (x) { maxD = Math.max(maxD, x.d.length); });
    for (i = 0; i < maxD; i++) blocks.forEach(function (x) { if (i < x.d.length) out.push(x.d[i]); });
    for (i = 0; i < ecLen; i++) blocks.forEach(function (x) { out.push(x.e[i]); });
    return out;
  }

  // ---- Format (level + mask) and version information, with their BCH check bits ----
  function formatBits(mask) {
    var data = (0 << 3) | mask; // level M = 00
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
  }
  function versionBits(v) {
    var rem = v;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return (v << 12) | (rem & 0xfff);
  }

  var MASKS = [
    function (r, c) { return (r + c) % 2 === 0; },
    function (r) { return r % 2 === 0; },
    function (r, c) { return c % 3 === 0; },
    function (r, c) { return (r + c) % 3 === 0; },
    function (r, c) { return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; },
    function (r, c) { return (r * c) % 2 + (r * c) % 3 === 0; },
    function (r, c) { return ((r * c) % 2 + (r * c) % 3) % 2 === 0; },
    function (r, c) { return ((r + c) % 2 + (r * c) % 3) % 2 === 0; },
  ];

  // ---- Build the module grid for one mask. m[row][col] ----
  function build(v, cw, mask) {
    var n = v * 4 + 17, m = [], fixed = [], r, c, i;
    for (r = 0; r < n; r++) { m.push([]); fixed.push([]); for (c = 0; c < n; c++) { m[r].push(false); fixed[r].push(false); } }
    function set(row, col, dark) {
      if (row < 0 || col < 0 || row >= n || col >= n) return;
      m[row][col] = dark; fixed[row][col] = true;
    }

    // Finder patterns (with their light separators)
    [[0, 0], [0, n - 7], [n - 7, 0]].forEach(function (p) {
      for (var dr = -1; dr <= 7; dr++) for (var dc = -1; dc <= 7; dc++) {
        var d = Math.max(Math.abs(dr - 3), Math.abs(dc - 3)); // distance from the centre
        set(p[0] + dr, p[1] + dc, d !== 2 && d !== 4);
      }
    });
    // Timing patterns
    for (i = 0; i < n; i++) {
      if (!fixed[6][i]) set(6, i, i % 2 === 0);
      if (!fixed[i][6]) set(i, 6, i % 2 === 0);
    }
    // Alignment patterns (not on top of the finders)
    var a = ALIGN[v];
    for (var ai = 0; ai < a.length; ai++) for (var aj = 0; aj < a.length; aj++) {
      if ((ai === 0 && aj === 0) || (ai === 0 && aj === a.length - 1) || (ai === a.length - 1 && aj === 0)) continue;
      for (var dr = -2; dr <= 2; dr++) for (var dc = -2; dc <= 2; dc++)
        set(a[ai] + dr, a[aj] + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
    // Format information (two copies) and the dark module
    var fb = formatBits(mask);
    function fbit(k) { return ((fb >>> k) & 1) === 1; }
    for (i = 0; i <= 5; i++) set(i, 8, fbit(i));
    set(7, 8, fbit(6)); set(8, 8, fbit(7)); set(8, 7, fbit(8));
    for (i = 9; i < 15; i++) set(8, 14 - i, fbit(i));
    for (i = 0; i < 8; i++) set(8, n - 1 - i, fbit(i));
    for (i = 8; i < 15; i++) set(n - 15 + i, 8, fbit(i));
    set(n - 8, 8, true);
    // Version information (versions 7 and up)
    if (v >= 7) {
      var vb = versionBits(v);
      for (i = 0; i < 18; i++) {
        var bit = ((vb >>> i) & 1) === 1, x = n - 11 + (i % 3), y = Math.floor(i / 3);
        set(y, x, bit); set(x, y, bit);
      }
    }

    // Data bits in the zig-zag order, two columns at a time from the bottom right
    var bitIdx = 0, total = cw.length * 8;
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < n; vert++) for (var j = 0; j < 2; j++) {
        c = right - j;
        var upward = ((right + 1) & 2) === 0;
        r = upward ? n - 1 - vert : vert;
        if (fixed[r][c]) continue;
        var dark = false;
        if (bitIdx < total) dark = ((cw[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
        bitIdx++;
        m[r][c] = MASKS[mask](r, c) ? !dark : dark;
      }
    }
    return m;
  }

  // Penalty (ISO 18004 rules 1–4): the mask with the lowest score is easiest to scan
  function penalty(m) {
    var n = m.length, s = 0, r, c, k;
    function line(get) {
      var run = 1;
      for (k = 1; k <= n; k++) {
        if (k < n && get(k) === get(k - 1)) run++;
        else { if (run >= 5) s += run - 2; run = 1; }
      }
      // finder-like 1:1:3:1:1 with 4 light modules on one side (outside the grid counts as light)
      var P = [1, 0, 1, 1, 1, 0, 1];
      function at(q) { return q < 0 || q >= n ? false : get(q); }
      for (k = -4; k < n; k++) {
        var hit = true;
        for (var t = 0; t < 7; t++) if (at(k + t) !== !!P[t]) { hit = false; break; }
        if (!hit) continue;
        var before = !at(k - 1) && !at(k - 2) && !at(k - 3) && !at(k - 4);
        var after = !at(k + 7) && !at(k + 8) && !at(k + 9) && !at(k + 10);
        if (before || after) s += 40;
      }
    }
    for (r = 0; r < n; r++) { line(function (q) { return m[r][q]; }); line(function (q) { return m[q][r]; }); }
    for (r = 0; r < n - 1; r++) for (c = 0; c < n - 1; c++)
      if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) s += 3;
    var dark = 0;
    for (r = 0; r < n; r++) for (c = 0; c < n; c++) if (m[r][c]) dark++;
    s += Math.max(0, Math.ceil(Math.abs(dark * 20 - n * n * 10) / (n * n)) - 1) * 10;
    return s;
  }

  function pickVersion(len) {
    for (var v = 1; v <= 10; v++) {
      var capBytes = Math.floor((dataCodewords(v) * 8 - 4 - (v < 10 ? 8 : 16)) / 8);
      if (len <= capBytes) return v;
    }
    throw new Error("QR: teksten er for lang");
  }

  function matrix(text, forceMask) {
    var bytes = utf8(text), v = pickVersion(bytes.length), cw = codewords(bytes, v);
    if (forceMask !== undefined) return build(v, cw, forceMask);
    var best = null, bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      var mm = build(v, cw, mask), sc = penalty(mm);
      if (sc < bestScore) { best = mm; bestScore = sc; }
    }
    return best;
  }

  function svg(text, opts) {
    opts = opts || {};
    var m = matrix(text), n = m.length, q = 4, size = n + 2 * q, d = "";
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (m[r][c]) d += "M" + (c + q) + " " + (r + q) + "h1v1h-1z";
    var a11y = opts.label ? ' role="img" aria-label="' + String(opts.label).replace(/[&"<]/g, "") + '"' : ' aria-hidden="true"';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + " " + size + '" shape-rendering="crispEdges"' + a11y + ">" +
      '<rect width="' + size + '" height="' + size + '" fill="#fff"/><path fill="#000" d="' + d + '"/></svg>';
  }

  return { svg: svg, matrix: matrix, _test: { rsRemainder: rsRemainder, formatBits: formatBits, versionBits: versionBits, codewords: codewords, pickVersion: pickVersion } };
})();
