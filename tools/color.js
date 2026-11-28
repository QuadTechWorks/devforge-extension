/* Color Picker & Converter.

   Pick a color (native picker, eyedropper, sliders) or paste one in any common
   format, and read it back as HEX, RGB, HSL, HSV, HWB, CMYK, LAB, LCH, OKLAB,
   OKLCH, a CSS name, a decimal number, or a few code snippets. Also shows WCAG
   contrast and color harmonies. Everything runs locally; nothing is sent anywhere.

   Storage (chrome.storage.local):
     tool_color_state   the color being edited, the slider mode, hex case
     history:color      recent colors (cleared by "Clear all history")

   The pure helpers (parseColor, formatAll, conversions, ...) are exported for
   Node tests at the bottom of the file. */
(function () {
  'use strict';

  const STORE_KEY = 'tool_color_state';
  const RECENT_KEY = 'history:color';
  const RECENT_LIMIT = 16;
  const DEFAULT_HEX = '#7c5cff';

  // CSS named colors: "name hex" pairs.
  const NAMED_SRC =
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 ' +
    'black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 ' +
    'chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff ' +
    'darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 ' +
    'darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 ' +
    'darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f ' +
    'darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 ' +
    'dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' +
    'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 grey 808080 green 008000 greenyellow adff2f ' +
    'honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa ' +
    'lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff ' +
    'lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 ' +
    'lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 ' +
    'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 ' +
    'mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 ' +
    'mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 ' +
    'midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 ' +
    'oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa ' +
    'palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f ' +
    'pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f ' +
    'royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee ' +
    'sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa ' +
    'springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 ' +
    'violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32';

  // Same color, several names. We never suggest these, but still parse them.
  const ALIAS_NAMES = {
    aqua: 1, fuchsia: 1, grey: 1, darkgrey: 1, dimgrey: 1, darkslategrey: 1,
    lightgrey: 1, lightslategrey: 1, slategrey: 1,
  };

  const NAMED = {};
  (function () {
    const p = NAMED_SRC.split(' ');
    for (let i = 0; i + 1 < p.length; i += 2) NAMED[p[i]] = p[i + 1];
  })();

  // ── Small helpers ───────────────────────────────────────────────────────

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const mod = (x, n) => ((x % n) + n) % n;
  function round(x, dp) { const f = Math.pow(10, dp); return Math.round(x * f) / f; }
  function fmt(x, dp) {
    const v = round(x, dp);
    return String(Object.is(v, -0) ? 0 : v);
  }
  function byte(x) { return Math.round(clamp(x, 0, 255)); }
  function hex2(n) { return (n < 16 ? '0' : '') + n.toString(16); }
  function hexToRgb(h) {
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }

  // ── Color math ──────────────────────────────────────────────────────────
  // Colors are { r, g, b } in 0..255 (floats allowed) plus alpha a in 0..1.

  function toLin(c) {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function fromLin(v) {
    const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return c * 255;
  }

  function mul(M, v) {
    return [
      M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
      M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
      M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
    ];
  }

  // Linear sRGB <-> XYZ (D65), and D65 <-> D50 (Bradford). Matrices are the
  // ones in the CSS Color 4 specification.
  const RGB_TO_XYZ = [
    [0.4123907992659595, 0.357584339383878, 0.1804807884018343],
    [0.21263900587151036, 0.715168678767756, 0.07219231536073371],
    [0.01933081871559185, 0.11919477979462598, 0.9505321522496606],
  ];
  const XYZ_TO_RGB = [
    [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
    [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
    [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
  ];
  const D65_TO_D50 = [
    [1.0479297925449969, 0.022946870601609652, -0.05019226628920524],
    [0.02962780877005599, 0.9904344267538799, -0.017073799063418826],
    [-0.009243040646204504, 0.015055191490298152, 0.7518742814281371],
  ];
  const D50_TO_D65 = [
    [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
    [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
    [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
  ];
  const WHITE_D50 = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];
  const EPS = 216 / 24389;
  const KAPPA = 24389 / 27;

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = mod(h * 60, 360);
    }
    return { h: h, s: s * 100, l: l * 100 };
  }

  function hslToRgb(h, s, l) {
    h = mod(h, 360); s = clamp(s, 0, 100) / 100; l = clamp(l, 0, 100) / 100;
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 };
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = mod(h * 60, 360);
    }
    return { h: h, s: max ? (d / max) * 100 : 0, v: max * 100 };
  }

  function hsvToRgb(h, s, v) {
    h = mod(h, 360); s = clamp(s, 0, 100) / 100; v = clamp(v, 0, 100) / 100;
    const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return { r: f(5) * 255, g: f(3) * 255, b: f(1) * 255 };
  }

  function rgbToHwb(r, g, b) {
    return { h: rgbToHsl(r, g, b).h, w: (Math.min(r, g, b) / 255) * 100, b: (1 - Math.max(r, g, b) / 255) * 100 };
  }

  function hwbToRgb(h, w, bl) {
    w = clamp(w, 0, 100) / 100; bl = clamp(bl, 0, 100) / 100;
    if (w + bl >= 1) { const g = (w / (w + bl)) * 255; return { r: g, g: g, b: g }; }
    const c = hslToRgb(h, 100, 50);
    const f = x => (x / 255 * (1 - w - bl) + w) * 255;
    return { r: f(c.r), g: f(c.g), b: f(c.b) };
  }

  function rgbToCmyk(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const k = 1 - Math.max(r, g, b);
    if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
    return { c: ((1 - r - k) / (1 - k)) * 100, m: ((1 - g - k) / (1 - k)) * 100, y: ((1 - b - k) / (1 - k)) * 100, k: k * 100 };
  }

  function cmykToRgb(c, m, y, k) {
    c = clamp(c, 0, 100) / 100; m = clamp(m, 0, 100) / 100; y = clamp(y, 0, 100) / 100; k = clamp(k, 0, 100) / 100;
    return { r: 255 * (1 - c) * (1 - k), g: 255 * (1 - m) * (1 - k), b: 255 * (1 - y) * (1 - k) };
  }

  // CSS lab() / lch() use the D50 white point.
  function rgbToLab(r, g, b) {
    const xyz = mul(D65_TO_D50, mul(RGB_TO_XYZ, [toLin(r), toLin(g), toLin(b)]));
    const f = t => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
    const fx = f(xyz[0] / WHITE_D50[0]), fy = f(xyz[1] / WHITE_D50[1]), fz = f(xyz[2] / WHITE_D50[2]);
    return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
  }

  function labToLin(L, a, b) {
    const fy = (L + 16) / 116, fx = a / 500 + fy, fz = fy - b / 200;
    const fx3 = fx * fx * fx, fz3 = fz * fz * fz;
    const xr = fx3 > EPS ? fx3 : (116 * fx - 16) / KAPPA;
    const yr = L > KAPPA * EPS ? fy * fy * fy : L / KAPPA;
    const zr = fz3 > EPS ? fz3 : (116 * fz - 16) / KAPPA;
    const xyz50 = [xr * WHITE_D50[0], yr * WHITE_D50[1], zr * WHITE_D50[2]];
    return mul(XYZ_TO_RGB, mul(D50_TO_D65, xyz50));
  }

  function labToLch(l, a, b) {
    const c = Math.hypot(a, b);
    return { l: l, c: c, h: c < 1e-4 ? 0 : mod((Math.atan2(b, a) * 180) / Math.PI, 360) };
  }

  function rgbToOklab(r, g, b) {
    const lr = toLin(r), lg = toLin(g), lb = toLin(b);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return {
      l: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    };
  }

  function oklabToLin(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
  }

  function oklabToOklch(l, a, b) {
    const c = Math.hypot(a, b);
    return { l: l, c: c, h: c < 1e-4 ? 0 : mod((Math.atan2(b, a) * 180) / Math.PI, 360) };
  }

  // Linear light -> displayable color. Values outside sRGB are clamped and
  // reported. Anything within about one 8-bit step of the edge is rounding in
  // the printed numbers (3 decimals), not a real out-of-gamut color.
  function finishLin(lin, alpha, format) {
    let clipped = false;
    const out = lin.map(v => {
      const raw = fromLin(v);
      if (raw < -1.5 || raw > 256.5) clipped = true;
      return clamp(raw, 0, 255);
    });
    return { color: { r: out[0], g: out[1], b: out[2], a: alpha }, format: format, clipped: clipped };
  }

  // ── Parsing ─────────────────────────────────────────────────────────────

  function parseNum(tok) {
    if (/^none$/i.test(tok)) return { n: 0, unit: '' };
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/i.exec(tok);
    if (!m) return null;
    return { n: parseFloat(m[1]), unit: (m[2] || '').toLowerCase() };
  }
  // 0..255, or a percentage of it.
  function chan255(t) {
    const p = parseNum(t);
    if (!p || (p.unit && p.unit !== '%')) return NaN;
    return p.unit === '%' ? p.n * 2.55 : p.n;
  }
  // A plain number that may carry a %, e.g. HSL saturation.
  function chanPct(t) {
    const p = parseNum(t);
    if (!p || (p.unit && p.unit !== '%')) return NaN;
    return p.n;
  }
  // A number, or a % of `full` (CSS lab/oklab style).
  function scaled(t, full) {
    const p = parseNum(t);
    if (!p || (p.unit && p.unit !== '%')) return NaN;
    return p.unit === '%' ? (p.n / 100) * full : p.n;
  }
  function hueDeg(t) {
    const p = parseNum(t);
    if (!p) return NaN;
    switch (p.unit) {
      case '': case 'deg': return p.n;
      case 'grad': return p.n * 0.9;
      case 'rad': return (p.n * 180) / Math.PI;
      case 'turn': return p.n * 360;
      default: return NaN;
    }
  }
  function alphaVal(t) {
    const p = parseNum(t);
    if (!p || (p.unit && p.unit !== '%')) return NaN;
    return clamp(p.unit === '%' ? p.n / 100 : p.n, 0, 1);
  }

  function splitArgs(str) {
    const halves = str.split('/');
    if (halves.length > 2) return null;
    const toks = x => x.trim().split(/[\s,]+/).filter(Boolean);
    const main = toks(halves[0]);
    let alpha = null;
    if (halves.length === 2) {
      const a = toks(halves[1]);
      if (a.length !== 1) return null;
      alpha = a[0];
    }
    return { main: main, alpha: alpha };
  }

  function done(color, format, clipped) {
    return { color: color, format: format, clipped: !!clipped };
  }

  function parseFunction(name, argStr) {
    const parts = splitArgs(argStr);
    if (!parts) return null;
    let main = parts.main;
    let alphaTok = parts.alpha;

    if (name === 'color') {
      if (main.length !== 4 || main[0].toLowerCase() !== 'srgb') return null;
      const v = main.slice(1).map(t => scaled(t, 1) * 255);
      if (v.some(isNaN)) return null;
      const a = alphaTok == null ? 1 : alphaVal(alphaTok);
      if (isNaN(a)) return null;
      return done({ r: clamp(v[0], 0, 255), g: clamp(v[1], 0, 255), b: clamp(v[2], 0, 255), a: a }, 'sRGB', v.some(x => x < -0.1 || x > 255.1));
    }

    if (alphaTok == null && main.length === 4 && name !== 'cmyk') {
      alphaTok = main[3];
      main = main.slice(0, 3);
    }
    let alpha = 1;
    if (alphaTok != null) {
      alpha = alphaVal(alphaTok);
      if (isNaN(alpha)) return null;
    }

    if (name === 'cmyk') {
      if (main.length !== 4) return null;
      const p = main.map(parseNum);
      if (p.some(x => !x || (x.unit && x.unit !== '%'))) return null;
      const fractions = !p.some(x => x.unit === '%') && p.every(x => x.n <= 1);
      const v = p.map(x => (fractions ? x.n * 100 : x.n));
      return done(Object.assign(cmykToRgb(v[0], v[1], v[2], v[3]), { a: alpha }), 'CMYK');
    }

    if (main.length !== 3) return null;

    switch (name) {
      case 'rgb': case 'rgba': {
        const v = main.map(chan255);
        if (v.some(isNaN)) return null;
        return done({ r: clamp(v[0], 0, 255), g: clamp(v[1], 0, 255), b: clamp(v[2], 0, 255), a: alpha }, 'RGB', v.some(x => x < -0.5 || x > 255.5));
      }
      case 'hsl': case 'hsla': {
        const h = hueDeg(main[0]), s = chanPct(main[1]), l = chanPct(main[2]);
        if ([h, s, l].some(isNaN)) return null;
        return done(Object.assign(hslToRgb(h, s, l), { a: alpha }), 'HSL');
      }
      case 'hsv': case 'hsva': case 'hsb': case 'hsba': {
        const h = hueDeg(main[0]), s = chanPct(main[1]), v = chanPct(main[2]);
        if ([h, s, v].some(isNaN)) return null;
        return done(Object.assign(hsvToRgb(h, s, v), { a: alpha }), 'HSV');
      }
      case 'hwb': {
        const h = hueDeg(main[0]), w = chanPct(main[1]), b = chanPct(main[2]);
        if ([h, w, b].some(isNaN)) return null;
        return done(Object.assign(hwbToRgb(h, w, b), { a: alpha }), 'HWB');
      }
      case 'lab': {
        const L = scaled(main[0], 100), a = scaled(main[1], 125), b = scaled(main[2], 125);
        if ([L, a, b].some(isNaN)) return null;
        return finishLin(labToLin(clamp(L, 0, 100), a, b), alpha, 'LAB');
      }
      case 'lch': {
        const L = scaled(main[0], 100), C = scaled(main[1], 150), h = hueDeg(main[2]);
        if ([L, C, h].some(isNaN)) return null;
        const rad = (h * Math.PI) / 180;
        return finishLin(labToLin(clamp(L, 0, 100), Math.max(0, C) * Math.cos(rad), Math.max(0, C) * Math.sin(rad)), alpha, 'LCH');
      }
      case 'oklab': {
        const L = scaled(main[0], 1), a = scaled(main[1], 0.4), b = scaled(main[2], 0.4);
        if ([L, a, b].some(isNaN)) return null;
        return finishLin(oklabToLin(clamp(L, 0, 1), a, b), alpha, 'OKLAB');
      }
      case 'oklch': {
        const L = scaled(main[0], 1), C = scaled(main[1], 0.4), h = hueDeg(main[2]);
        if ([L, C, h].some(isNaN)) return null;
        const rad = (h * Math.PI) / 180;
        return finishLin(oklabToLin(clamp(L, 0, 1), Math.max(0, C) * Math.cos(rad), Math.max(0, C) * Math.sin(rad)), alpha, 'OKLCH');
      }
      default:
        return null;
    }
  }

  // "255, 87, 51", "255 87 51 0.5", "[255, 87, 51]", or 0..1 floats "0.2 0.4 0.6".
  function parseBare(s) {
    const stripped = s.replace(/^[\[({]\s*/, '').replace(/\s*[\])}]$/, '');
    const toks = stripped.split(/[\s,]+/).filter(Boolean);
    if (toks.length < 3 || toks.length > 4) return null;
    const nums = toks.map(parseNum);
    if (nums.some(p => !p || (p.unit && p.unit !== '%'))) return null;
    const first = nums.slice(0, 3);
    const fractions = first.every(p => !p.unit && p.n >= 0 && p.n <= 1) && toks.slice(0, 3).some(t => t.indexOf('.') >= 0);
    const ch = first.map(p => (p.unit === '%' ? p.n * 2.55 : fractions ? p.n * 255 : p.n));
    let alpha = 1;
    if (toks.length === 4) {
      alpha = alphaVal(toks[3]);
      if (isNaN(alpha)) return null;
    }
    return done({ r: clamp(ch[0], 0, 255), g: clamp(ch[1], 0, 255), b: clamp(ch[2], 0, 255), a: alpha }, fractions ? 'sRGB (0-1)' : 'RGB', ch.some(x => x < -0.5 || x > 255.5));
  }

  // Returns { color: {r,g,b,a}, format, clipped } or null when unrecognised.
  function parseColor(input) {
    let s = String(input == null ? '' : input).trim();
    if (!s) return null;
    // Allow a pasted CSS declaration: "color: #fff;" or "--brand: rgb(1 2 3) !important;"
    s = s.replace(/^[A-Za-z-]+\s*:\s*(?=\S)/, '').replace(/\s*!important\s*;?\s*$/i, '').replace(/;+\s*$/, '').trim();
    if (!s) return null;
    const lower = s.toLowerCase();

    if (lower === 'transparent') return done({ r: 0, g: 0, b: 0, a: 0 }, 'Name');
    if (Object.prototype.hasOwnProperty.call(NAMED, lower)) {
      return done(Object.assign(hexToRgb(NAMED[lower]), { a: 1 }), 'Name');
    }

    // 0xAARRGGBB (Android / Flutter) or 0xRRGGBB.
    let m = /0x([0-9a-f]{8}|[0-9a-f]{6})(?![0-9a-f])/i.exec(s);
    if (m) {
      const h = m[1];
      if (h.length === 8) {
        const c = hexToRgb(h.slice(2));
        return done(Object.assign(c, { a: parseInt(h.slice(0, 2), 16) / 255 }), 'ARGB');
      }
      return done(Object.assign(hexToRgb(h), { a: 1 }), 'HEX');
    }

    m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
    if (m) {
      let h = m[1];
      if (h.length <= 4) h = h.split('').map(ch => ch + ch).join('');
      const c = hexToRgb(h);
      c.a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return done(c, 'HEX');
    }

    m = /^([a-z][a-z0-9-]*)\(\s*([\s\S]*?)\s*\)$/i.exec(s);
    if (m) return parseFunction(m[1].toLowerCase(), m[2]);

    return parseBare(s);
  }

  // ── Formatting ──────────────────────────────────────────────────────────

  let namedList = null;
  function getNamed() {
    if (!namedList) {
      namedList = [];
      Object.keys(NAMED).forEach(name => {
        if (ALIAS_NAMES[name]) return;
        const rgb = hexToRgb(NAMED[name]);
        namedList.push({ name: name, rgb: rgb, lab: rgbToOklab(rgb.r, rgb.g, rgb.b) });
      });
    }
    return namedList;
  }

  // The CSS name for a color, or the closest one (by OKLab distance).
  function nameOf(c) {
    const R = byte(c.r), G = byte(c.g), B = byte(c.b);
    const lab = rgbToOklab(R, G, B);
    let best = null, bestD = Infinity;
    getNamed().forEach(n => {
      const d = (n.lab.l - lab.l) ** 2 + (n.lab.a - lab.a) ** 2 + (n.lab.b - lab.b) ** 2;
      if (d < bestD) { bestD = d; best = n; }
    });
    return { name: best.name, exact: best.rgb.r === R && best.rgb.g === G && best.rgb.b === B };
  }

  // Every output format as { label, value, copy? }. `main` are the everyday
  // formats; `code` are snippets for source files.
  function formatAll(c, upper) {
    const R = byte(c.r), G = byte(c.g), B = byte(c.b);
    const a = clamp(c.a == null ? 1 : c.a, 0, 1);
    const A8 = Math.round(a * 255);
    const hasAlpha = A8 < 255;
    const aS = fmt(a, 2);
    const cs = s => (upper ? s.toUpperCase() : s.toLowerCase());
    const rgbHex = hex2(R) + hex2(G) + hex2(B);
    const hex6 = cs('#' + rgbHex);
    const hex8 = cs('#' + rgbHex + hex2(A8));

    const hsl = rgbToHsl(R, G, B);
    const hsv = rgbToHsv(R, G, B);
    const hwb = rgbToHwb(R, G, B);
    const cmyk = rgbToCmyk(R, G, B);
    const lab = rgbToLab(R, G, B);
    const lch = labToLch(lab.l, lab.a, lab.b);
    const ok = rgbToOklab(R, G, B);
    const okc = oklabToOklch(ok.l, ok.a, ok.b);
    const slash = hasAlpha ? ' / ' + aS : '';
    const p = x => Math.round(x);
    const hue = x => Math.round(x) % 360;
    const named = hasAlpha && A8 === 0 ? { name: 'transparent', exact: true } : nameOf(c);
    const f3 = x => x.toFixed(3);
    const rgbPct = `${fmt((R / 255) * 100, 1)}%, ${fmt((G / 255) * 100, 1)}%, ${fmt((B / 255) * 100, 1)}%`;

    const main = [
      { label: 'HEX', value: hex6 },
      { label: 'HEX + alpha', value: hex8 },
      { label: 'RGB', value: hasAlpha ? `rgba(${R}, ${G}, ${B}, ${aS})` : `rgb(${R}, ${G}, ${B})` },
      { label: 'RGB %', value: hasAlpha ? `rgba(${rgbPct}, ${aS})` : `rgb(${rgbPct})` },
      { label: 'HSL', value: hasAlpha ? `hsla(${hue(hsl.h)}, ${p(hsl.s)}%, ${p(hsl.l)}%, ${aS})` : `hsl(${hue(hsl.h)}, ${p(hsl.s)}%, ${p(hsl.l)}%)` },
      { label: 'HSV / HSB', value: hasAlpha ? `hsva(${hue(hsv.h)}, ${p(hsv.s)}%, ${p(hsv.v)}%, ${aS})` : `hsv(${hue(hsv.h)}, ${p(hsv.s)}%, ${p(hsv.v)}%)` },
      { label: 'HWB', value: `hwb(${hue(hwb.h)} ${p(hwb.w)}% ${p(hwb.b)}%${slash})` },
      { label: 'CMYK', value: `cmyk(${p(cmyk.c)}%, ${p(cmyk.m)}%, ${p(cmyk.y)}%, ${p(cmyk.k)}%)` },
      { label: 'LAB', value: `lab(${fmt(lab.l, 2)} ${fmt(lab.a, 2)} ${fmt(lab.b, 2)}${slash})` },
      { label: 'LCH', value: `lch(${fmt(lch.l, 2)} ${fmt(lch.c, 2)} ${fmt(lch.h, 2)}${slash})` },
      { label: 'OKLAB', value: `oklab(${fmt(ok.l, 4)} ${fmt(ok.a, 4)} ${fmt(ok.b, 4)}${slash})` },
      { label: 'OKLCH', value: `oklch(${fmt(okc.l, 4)} ${fmt(okc.c, 4)} ${fmt(okc.h, 2)}${slash})` },
      { label: 'Decimal', value: String(R * 65536 + G * 256 + B) },
      { label: 'CSS name', value: named.exact ? named.name : '\u2248 ' + named.name, copy: named.name },
    ];

    const argbDigits = hex2(A8) + rgbHex;
    const code = [
      { label: 'CSS variable', value: `--color: ${hasAlpha ? hex8 : hex6};` },
      { label: 'Android ARGB', value: cs('#' + argbDigits) },
      { label: 'Flutter', value: `Color(0x${cs(argbDigits)})` },
      { label: 'Swift UIColor', value: `UIColor(red: ${f3(R / 255)}, green: ${f3(G / 255)}, blue: ${f3(B / 255)}, alpha: ${f3(a)})` },
    ];

    return { main: main, code: code };
  }

  // ── Contrast and harmonies ──────────────────────────────────────────────

  function luminance(c) {
    return 0.2126 * toLin(byte(c.r)) + 0.7152 * toLin(byte(c.g)) + 0.0722 * toLin(byte(c.b));
  }
  function contrastRatio(l1, l2) {
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }
  // Contrast of text in `text` ('white' | 'black') on the color, with WCAG verdicts.
  function contrastOn(c, text) {
    const lum = luminance(c);
    const ratio = text === 'white' ? contrastRatio(1, lum) : contrastRatio(lum, 0);
    return {
      ratio: ratio,
      aa: ratio >= 4.5,
      aaa: ratio >= 7,
      aaLarge: ratio >= 3,
      aaaLarge: ratio >= 4.5,
    };
  }

  function rotate(c, deg) {
    const h = rgbToHsl(byte(c.r), byte(c.g), byte(c.b));
    return Object.assign(hslToRgb(h.h + deg, h.s, h.l), { a: c.a });
  }
  function mixWith(c, target, t) {
    return { r: c.r + (target - c.r) * t, g: c.g + (target - c.g) * t, b: c.b + (target - c.b) * t, a: c.a };
  }
  function harmonies(c) {
    return [
      { name: 'Complementary', colors: [c, rotate(c, 180)] },
      { name: 'Analogous', colors: [rotate(c, -30), c, rotate(c, 30)] },
      { name: 'Triadic', colors: [c, rotate(c, 120), rotate(c, 240)] },
      { name: 'Split complementary', colors: [c, rotate(c, 150), rotate(c, 210)] },
      { name: 'Tetradic', colors: [c, rotate(c, 90), rotate(c, 180), rotate(c, 270)] },
      {
        name: 'Tints & shades',
        colors: [0.8, 0.6, 0.4, 0.2].map(t => mixWith(c, 255, t)).concat([c], [0.2, 0.4, 0.6, 0.8].map(t => mixWith(c, 0, t))),
      },
    ];
  }

  // ── Slider modes ────────────────────────────────────────────────────────

  const MODES = {
    rgb: { label: 'RGB', ch: [{ k: 'r', label: 'R', max: 255 }, { k: 'g', label: 'G', max: 255 }, { k: 'b', label: 'B', max: 255 }] },
    hsl: { label: 'HSL', ch: [{ k: 'h', label: 'H', max: 360 }, { k: 's', label: 'S', max: 100 }, { k: 'l', label: 'L', max: 100 }] },
    hsv: { label: 'HSV', ch: [{ k: 'h', label: 'H', max: 360 }, { k: 's', label: 'S', max: 100 }, { k: 'v', label: 'V', max: 100 }] },
  };

  function valsFromColor(mode, c) {
    const R = byte(c.r), G = byte(c.g), B = byte(c.b);
    if (mode === 'rgb') return { r: R, g: G, b: B };
    if (mode === 'hsl') { const h = rgbToHsl(R, G, B); return { h: h.h, s: h.s, l: h.l }; }
    const h = rgbToHsv(R, G, B);
    return { h: h.h, s: h.s, v: h.v };
  }

  function colorFromVals(mode, v, a) {
    const rgb = mode === 'rgb' ? { r: v.r, g: v.g, b: v.b }
      : mode === 'hsl' ? hslToRgb(v.h, v.s, v.l)
        : hsvToRgb(v.h, v.s, v.v);
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: a };
  }

  const RAINBOW = 'linear-gradient(90deg, hsl(0,100%,50%), hsl(60,100%,50%), hsl(120,100%,50%), hsl(180,100%,50%), hsl(240,100%,50%), hsl(300,100%,50%), hsl(360,100%,50%))';
  const CHECKER = 'repeating-conic-gradient(#b9b9c4 0% 25%, #ffffff 0% 50%) 50% / 10px 10px';

  function rgbCss(c) { return `rgb(${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)})`; }

  function trackGradient(mode, k, v) {
    const g = (from, to, mid) => `linear-gradient(90deg, ${rgbCss(from)}, ${mid ? rgbCss(mid) + ', ' : ''}${rgbCss(to)})`;
    if (mode === 'rgb') return g(Object.assign({}, v, { [k]: 0 }), Object.assign({}, v, { [k]: 255 }));
    if (k === 'h') return RAINBOW;
    if (mode === 'hsl') {
      if (k === 's') return g(hslToRgb(v.h, 0, v.l), hslToRgb(v.h, 100, v.l));
      return g(hslToRgb(v.h, v.s, 0), hslToRgb(v.h, v.s, 100), hslToRgb(v.h, v.s, 50));
    }
    if (k === 's') return g(hsvToRgb(v.h, 0, v.v), hsvToRgb(v.h, 100, v.v));
    return g(hsvToRgb(v.h, v.s, 0), hsvToRgb(v.h, v.s, 100));
  }

  // ── The tool ────────────────────────────────────────────────────────────

  const tool = {
    id: 'color',
    label: 'Color',
    icon: '🎨',
    description: 'Pick a color and convert it between HEX, RGB, HSL, HSV, HWB, CMYK, LAB, LCH, OKLAB, OKLCH, names, and more. Contrast and harmonies included.',

    render(container) {
      let color = parseColor(DEFAULT_HEX).color;
      let mode = 'rgb';
      let upper = true;
      let vals = valsFromColor(mode, color);
      let recent = [];
      let sliderEls = {};
      let touched = false;
      let persistTimer = null;
      let badTimer = null;

      container.innerHTML = `
        <div class="tool-container color-tool">
          <div class="tool-header">
            <div class="tool-title">Color Picker &amp; Converter</div>
            <div class="tool-desc">Pick a color, or paste one in any format. Everything converts as you go.</div>
          </div>

          <div class="color-top">
            <div class="color-swatch" id="color-swatch" title="Click to open the color picker">
              <span class="color-swatch-fill" id="color-swatch-fill"></span>
              <input type="color" id="color-picker" aria-label="Open the color picker" />
            </div>
            <div class="color-top-main">
              <input type="text" id="color-value" placeholder="#7c5cff · rgb(124 92 255) · hsl(250 100% 68%) · oklch(…) · tomato" spellcheck="false" autocomplete="off" aria-label="Color value" />
              <div class="color-actions">
                <button type="button" id="color-eyedrop" hidden title="Pick a color from anywhere on your screen">Eyedropper</button>
                <button type="button" id="color-random" title="A random pleasant color">Random</button>
              </div>
            </div>
          </div>
          <div class="color-note" id="color-note" hidden></div>

          <div class="color-section">
            <div class="color-section-head">
              <span>Adjust</span>
              <div class="toggle-group" id="color-modes">
                ${Object.keys(MODES).map(k => `<button type="button" data-mode="${k}">${MODES[k].label}</button>`).join('')}
              </div>
            </div>
            <div class="color-sliders" id="color-sliders"></div>
          </div>

          <div class="color-section">
            <div class="color-section-head">
              <span>Formats</span>
              <label class="checkbox-label"><input type="checkbox" id="color-upper" checked /> Uppercase HEX</label>
            </div>
            <div class="color-rows" id="color-rows"></div>
            <details class="color-details">
              <summary>Code formats</summary>
              <div class="color-rows" id="color-code-rows"></div>
            </details>
          </div>

          <div class="color-section">
            <div class="color-section-head"><span>Contrast</span><span class="color-hint" id="color-contrast-hint"></span></div>
            <div class="color-cards" id="color-contrast"></div>
          </div>

          <div class="color-section">
            <div class="color-section-head"><span>Harmonies</span></div>
            <div class="color-harms" id="color-harmonies"></div>
          </div>

          <div class="color-section">
            <div class="color-section-head">
              <span>Recent</span>
              <button type="button" id="color-recents-wipe" class="color-small">Clear</button>
            </div>
            <div class="color-chips" id="color-recent"></div>
          </div>
        </div>`;

      const root = container.querySelector('.color-tool');
      const $ = s => container.querySelector(s);
      const swatchFill = $('#color-swatch-fill');
      const pickerEl = $('#color-picker');
      const textEl = $('#color-value');
      const noteEl = $('#color-note');
      const eyeBtn = $('#color-eyedrop');
      const modesEl = $('#color-modes');
      const slidersEl = $('#color-sliders');
      const upperEl = $('#color-upper');
      const rowsEl = $('#color-rows');
      const codeRowsEl = $('#color-code-rows');
      const contrastEl = $('#color-contrast');
      const contrastHint = $('#color-contrast-hint');
      const harmEl = $('#color-harmonies');
      const recentEl = $('#color-recent');

      const hasStore = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

      // ── Helpers ───────────────────────────────────────────────────────

      function hexOf(c, withAlpha) {
        const R = byte(c.r), G = byte(c.g), B = byte(c.b);
        const A = Math.round(clamp(c.a, 0, 1) * 255);
        return '#' + hex2(R) + hex2(G) + hex2(B) + (withAlpha && A < 255 ? hex2(A) : '');
      }
      function displayHex(c) {
        const s = hexOf(c, true);
        return upper ? s.toUpperCase() : s;
      }

      function flash(btn, label) {
        if (!btn) return;
        clearTimeout(btn._t);
        btn.textContent = 'Copied ✓';
        btn.classList.add('success');
        btn._t = setTimeout(() => { btn.textContent = label; btn.classList.remove('success'); }, 1200);
      }
      function copyText(text, btn, label) {
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(text).then(() => flash(btn, label));
      }

      function setNote(text, kind) {
        noteEl.textContent = text || '';
        noteEl.className = 'color-note' + (kind ? ' ' + kind : '');
        noteEl.hidden = !text;
      }

      // ── Persistence ───────────────────────────────────────────────────

      function persistSoon() {
        if (!hasStore) return;
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => {
          chrome.storage.local.set({ [STORE_KEY]: { hex: hexOf(color, true), mode: mode, upper: upper } });
        }, 300);
      }
      function persistRecent() {
        if (hasStore) chrome.storage.local.set({ [RECENT_KEY]: recent });
      }
      function pushRecent() {
        const h = hexOf(color, true).toLowerCase();
        recent = [h].concat(recent.filter(x => x !== h)).slice(0, RECENT_LIMIT);
        persistRecent();
        renderRecent();
      }

      // ── Rendering ─────────────────────────────────────────────────────

      function buildSliders() {
        slidersEl.innerHTML = '';
        sliderEls = {};
        const defs = MODES[mode].ch.concat([{ k: 'a', label: 'A', max: 100 }]);
        defs.forEach(ch => {
          const row = document.createElement('div');
          row.className = 'color-slider';
          const l = document.createElement('span');
          l.className = 'color-slider-l';
          l.textContent = ch.label;
          const range = document.createElement('input');
          range.type = 'range';
          range.min = '0'; range.max = String(ch.max); range.step = '1';
          range.dataset.k = ch.k;
          range.setAttribute('aria-label', ch.k === 'a' ? 'Alpha' : MODES[mode].label + ' ' + ch.label);
          const num = document.createElement('input');
          num.type = 'number';
          num.min = '0'; num.max = String(ch.max); num.step = '1';
          num.dataset.k = ch.k;
          num.setAttribute('aria-label', range.getAttribute('aria-label') + ' value');
          row.appendChild(l); row.appendChild(range); row.appendChild(num);
          slidersEl.appendChild(row);
          sliderEls[ch.k] = { range: range, num: num, max: ch.max };
        });
      }

      function paintSliders() {
        MODES[mode].ch.forEach(ch => {
          const els = sliderEls[ch.k];
          if (!els) return;
          const v = vals[ch.k];
          if (document.activeElement !== els.range) els.range.value = String(v);
          if (document.activeElement !== els.num) els.num.value = String(Math.round(v));
          els.range.style.background = trackGradient(mode, ch.k, vals);
        });
        const a = sliderEls.a;
        const pct = Math.round(clamp(color.a, 0, 1) * 100);
        if (document.activeElement !== a.range) a.range.value = String(pct);
        if (document.activeElement !== a.num) a.num.value = String(pct);
        a.range.style.background = `linear-gradient(90deg, rgba(${byte(color.r)}, ${byte(color.g)}, ${byte(color.b)}, 0), ${rgbCss(color)}), ${CHECKER}`;
      }

      function rowEl(r, primary) {
        const el = document.createElement('div');
        el.className = 'color-row';
        const l = document.createElement('span');
        l.className = 'color-row-l';
        l.textContent = r.label;
        const v = document.createElement('span');
        v.className = 'color-row-v';
        v.textContent = r.value;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'color-row-btn';
        b.textContent = 'Copy';
        b.setAttribute('aria-label', 'Copy ' + r.label);
        if (primary) b.id = 'color-copy'; // Ctrl/Cmd+Enter copies the HEX
        el.appendChild(l); el.appendChild(v); el.appendChild(b);
        el.addEventListener('click', () => copyText(r.copy || r.value, b, 'Copy'));
        return el;
      }

      function renderRows() {
        const f = formatAll(color, upper);
        rowsEl.innerHTML = '';
        f.main.forEach((r, i) => rowsEl.appendChild(rowEl(r, i === 0)));
        codeRowsEl.innerHTML = '';
        f.code.forEach(r => codeRowsEl.appendChild(rowEl(r, false)));
      }

      function pill(label, pass) {
        const s = document.createElement('span');
        s.className = 'color-pill ' + (pass ? 'ok' : 'bad');
        s.textContent = label + (pass ? ' ✓' : ' ✕');
        return s;
      }

      function renderContrast() {
        contrastEl.innerHTML = '';
        contrastHint.textContent = color.a < 1 ? 'Transparency is ignored.' : '';
        [['white', '#ffffff'], ['black', '#000000']].forEach(pair => {
          const r = contrastOn(color, pair[0]);
          const card = document.createElement('div');
          card.className = 'color-card';
          const sample = document.createElement('div');
          sample.className = 'color-card-sample';
          sample.style.background = rgbCss(color);
          sample.style.color = pair[1];
          const big = document.createElement('span');
          big.className = 'color-card-big';
          big.textContent = 'Aa';
          const small = document.createElement('span');
          small.className = 'color-card-small';
          small.textContent = pair[0] === 'white' ? 'White text' : 'Black text';
          sample.appendChild(big); sample.appendChild(small);
          const info = document.createElement('div');
          info.className = 'color-card-info';
          const ratio = document.createElement('span');
          ratio.className = 'color-ratio';
          ratio.textContent = fmt(r.ratio, 2) + ':1';
          info.appendChild(ratio);
          info.appendChild(pill('AA', r.aa));
          info.appendChild(pill('AAA', r.aaa));
          info.appendChild(pill('AA large', r.aaLarge));
          info.appendChild(pill('AAA large', r.aaaLarge));
          card.appendChild(sample); card.appendChild(info);
          contrastEl.appendChild(card);
        });
      }

      function swatchBtn(c, isBase) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'color-sw' + (isBase ? ' base' : '');
        const hex = displayHex(Object.assign({}, c, { a: 1 }));
        b.title = hex;
        b.setAttribute('aria-label', 'Use ' + hex);
        const fill = document.createElement('span');
        fill.className = 'color-sw-fill';
        fill.style.background = rgbCss(c);
        const label = document.createElement('span');
        label.className = 'color-sw-hex';
        label.textContent = hex;
        b.appendChild(fill); b.appendChild(label);
        b.addEventListener('click', () => {
          setColor({ r: c.r, g: c.g, b: c.b, a: color.a }, 'swatch', true);
        });
        return b;
      }

      function renderHarmonies() {
        harmEl.innerHTML = '';
        harmonies(color).forEach(h => {
          const wrap = document.createElement('div');
          wrap.className = 'color-harm';
          const name = document.createElement('div');
          name.className = 'color-harm-name';
          name.textContent = h.name;
          const sws = document.createElement('div');
          sws.className = 'color-sws';
          h.colors.forEach(c => sws.appendChild(swatchBtn(c, c === color)));
          wrap.appendChild(name); wrap.appendChild(sws);
          harmEl.appendChild(wrap);
        });
      }

      function renderRecent() {
        recentEl.innerHTML = '';
        $('#color-recents-wipe').hidden = !recent.length;
        if (!recent.length) {
          const e = document.createElement('div');
          e.className = 'color-hint';
          e.textContent = 'Colors you pick will show up here.';
          recentEl.appendChild(e);
          return;
        }
        recent.forEach(h => {
          const parsed = parseColor(h);
          if (!parsed) return;
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'color-chip';
          b.title = upper ? h.toUpperCase() : h;
          b.setAttribute('aria-label', 'Use ' + h);
          const i = document.createElement('i');
          i.style.background = `rgba(${byte(parsed.color.r)}, ${byte(parsed.color.g)}, ${byte(parsed.color.b)}, ${fmt(parsed.color.a, 3)})`;
          b.appendChild(i);
          b.addEventListener('click', () => setColor(parsed.color, 'recent', true));
          recentEl.appendChild(b);
        });
      }

      function update(source) {
        if (source !== 'text') {
          textEl.value = displayHex(color);
          textEl.classList.remove('bad');
          clearTimeout(badTimer);
          setNote('');
        }
        pickerEl.value = hexOf(color, false);
        swatchFill.style.background = `rgba(${byte(color.r)}, ${byte(color.g)}, ${byte(color.b)}, ${fmt(color.a, 3)})`;
        if (source !== 'slider') vals = valsFromColor(mode, color);
        paintSliders();
        renderRows();
        renderContrast();
        renderHarmonies();
        persistSoon();
      }

      function setColor(c, source, commit) {
        touched = true;
        color = { r: clamp(c.r, 0, 255), g: clamp(c.g, 0, 255), b: clamp(c.b, 0, 255), a: clamp(c.a == null ? 1 : c.a, 0, 1) };
        update(source);
        if (commit) pushRecent();
      }

      function setMode(next) {
        mode = next;
        Array.from(modesEl.querySelectorAll('button')).forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
        vals = valsFromColor(mode, color);
        buildSliders();
        paintSliders();
        persistSoon();
      }

      // ── Events ────────────────────────────────────────────────────────

      function onText(commit) {
        const raw = textEl.value;
        if (!raw.trim()) { textEl.classList.remove('bad'); clearTimeout(badTimer); setNote(''); return; }
        const res = parseColor(raw);
        if (!res) {
          textEl.classList.add('bad');
          clearTimeout(badTimer);
          const show = () => setNote('Not a color I recognise. Try #ff5733, rgb(255 87 51), hsl(11 100% 60%), oklch(0.69 0.23 37), or a name like tomato.', 'error');
          if (commit) show();
          else { setNote(''); badTimer = setTimeout(() => { if (root.isConnected) show(); }, 500); }
          return;
        }
        textEl.classList.remove('bad');
        clearTimeout(badTimer);
        setColor(res.color, 'text', commit);
        if (res.clipped) setNote('That color is outside the sRGB range, so it was clamped to the nearest color a screen can show.', 'warn');
        else setNote(res.format === 'HEX' ? '' : 'Detected ' + res.format + '.', '');
      }

      textEl.addEventListener('input', () => onText(false));
      textEl.addEventListener('change', () => onText(true));
      textEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); onText(true); } });

      pickerEl.addEventListener('input', () => {
        const p = parseColor(pickerEl.value);
        if (p) setColor({ r: p.color.r, g: p.color.g, b: p.color.b, a: color.a }, 'picker', false);
      });
      pickerEl.addEventListener('change', () => pushRecent());

      if (typeof window.EyeDropper === 'function') {
        eyeBtn.hidden = false;
        eyeBtn.addEventListener('click', () => {
          new window.EyeDropper().open().then(res => {
            if (!root.isConnected) return;
            const p = parseColor(res.sRGBHex);
            if (p) setColor({ r: p.color.r, g: p.color.g, b: p.color.b, a: color.a }, 'eyedropper', true);
          }).catch(() => { /* cancelled with Esc */ });
        });
      }

      $('#color-random').addEventListener('click', () => {
        const rgb = hslToRgb(Math.random() * 360, 55 + Math.random() * 35, 40 + Math.random() * 30);
        setColor({ r: rgb.r, g: rgb.g, b: rgb.b, a: color.a }, 'random', true);
      });

      modesEl.addEventListener('click', e => {
        const b = e.target.closest('button[data-mode]');
        if (b && b.dataset.mode !== mode) setMode(b.dataset.mode);
      });

      slidersEl.addEventListener('input', e => {
        const el = e.target;
        const k = el.dataset && el.dataset.k;
        if (!k || el.value === '') return;
        const max = sliderEls[k].max;
        const v = clamp(parseFloat(el.value), 0, max);
        if (isNaN(v)) return;
        if (k === 'a') {
          setColor({ r: color.r, g: color.g, b: color.b, a: v / 100 }, 'slider', false);
          return;
        }
        vals[k] = v;
        setColor(colorFromVals(mode, vals, color.a), 'slider', false);
      });
      slidersEl.addEventListener('change', () => pushRecent());

      upperEl.addEventListener('change', () => {
        upper = upperEl.checked;
        if (document.activeElement !== textEl) textEl.value = displayHex(color);
        renderRows();
        renderHarmonies();
        renderRecent();
        persistSoon();
      });

      $('#color-recents-wipe').addEventListener('click', () => {
        recent = [];
        persistRecent();
        renderRecent();
      });

      // Settings → "Clear all history" removes the key from outside this tool.
      // Drop the in-memory list too, or it would show stale chips and write them back on the next change.
      if (hasStore && chrome.storage.onChanged) {
        const onStoreChange = (changes, area) => {
          if (!root.isConnected) { chrome.storage.onChanged.removeListener(onStoreChange); return; }
          if (area !== 'local' || !changes[RECENT_KEY] || changes[RECENT_KEY].newValue !== undefined) return;
          recent = [];
          renderRecent();
        };
        chrome.storage.onChanged.addListener(onStoreChange);
      }

      // ── Start ─────────────────────────────────────────────────────────

      setMode('rgb');
      update('init');
      renderRecent();

      if (hasStore) {
        chrome.storage.local.get([STORE_KEY, RECENT_KEY], d => {
          if (!root.isConnected) return;
          d = d || {};
          if (Array.isArray(d[RECENT_KEY])) {
            recent = d[RECENT_KEY].filter(h => typeof h === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)).map(h => h.toLowerCase()).slice(0, RECENT_LIMIT);
          }
          renderRecent();
          const st = d[STORE_KEY];
          // If the user already started changing things, keep what they did.
          if (touched || !st || typeof st !== 'object') return;
          if (typeof st.upper === 'boolean') { upper = st.upper; upperEl.checked = upper; }
          if (MODES[st.mode] && st.mode !== mode) setMode(st.mode);
          const p = typeof st.hex === 'string' ? parseColor(st.hex) : null;
          if (p) color = { r: p.color.r, g: p.color.g, b: p.color.b, a: p.color.a };
          update('init');
        });
      }
    },
  };

  if (typeof window !== 'undefined') window.ToolColor = tool;

  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = {
      parseColor: parseColor,
      formatAll: formatAll,
      nameOf: nameOf,
      rgbToHsl: rgbToHsl,
      hslToRgb: hslToRgb,
      rgbToHsv: rgbToHsv,
      hsvToRgb: hsvToRgb,
      rgbToHwb: rgbToHwb,
      hwbToRgb: hwbToRgb,
      rgbToCmyk: rgbToCmyk,
      cmykToRgb: cmykToRgb,
      rgbToLab: rgbToLab,
      rgbToOklab: rgbToOklab,
      contrastOn: contrastOn,
      harmonies: harmonies,
      rotate: rotate,
      NAMED: NAMED,
    };
  }
})();
