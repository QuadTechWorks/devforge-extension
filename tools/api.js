/* API Tester — a compact Postman-style HTTP client.

   Requests are sent with fetch() straight from the side panel to the URL the
   user typed. Nothing is proxied or logged anywhere else. To avoid CORS the
   tool asks Chrome for access to the target site on first use
   (chrome.permissions.request, declared as optional_host_permissions in
   manifest.json), so there is no install-time "all websites" warning.

   Storage (chrome.storage.local):
     tool_api_state   the request being edited
     api_vars         {{variables}} used in URLs, headers, auth, and bodies
     api_saved        named requests the user saved (cleared by "Clear all stored data")
     history:api      recent requests; auth secrets are not kept (cleared by "Clear all history")

   The pure helpers (buildRequest, toCurl, parseCurl, curlToState, ...) are
   exported for Node tests at the bottom of the file. */
(function () {
  'use strict';

  const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
  const TIMEOUT_MS = 60000;
  const SAVED_LIMIT = 50;
  const HISTORY_LIMIT = 25;
  const VIEW_LIMIT = 1000000;
  const PRETTY_LIMIT = 1000000;
  const HIGHLIGHT_LIMIT = 200000;

  // Names fetch() refuses to set. The browser drops them silently, so warn.
  const FORBIDDEN_HEADERS = [
    'accept-charset', 'accept-encoding', 'access-control-request-headers',
    'access-control-request-method', 'connection', 'content-length', 'cookie',
    'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive', 'origin',
    'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via',
  ];
  // Values we do not keep in request history.
  const SECRET_HEADER_RE = /^(proxy-)?authorization$|cookie|token|secret|password|api-?key|access-?key|credential|signature/i;

  const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  const VAR_RE = /\{\{\s*([A-Za-z0-9_.\-]+)\s*\}\}/g;

  // ── Small helpers ───────────────────────────────────────────────────────

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function str(v, d) { return typeof v === 'string' ? v : d; }
  function row(key, value, on) { return { on: on !== false, key: key || '', value: value || '' }; }
  function cleanRows(rows) {
    if (!Array.isArray(rows)) return [];
    return rows
      .filter(r => r && typeof r === 'object')
      .map(r => ({ on: r.on !== false, key: str(r.key, ''), value: str(r.value, '') }));
  }
  function filledRows(rows) { return rows.filter(r => r.key || r.value); }
  function countRows(rows) { return rows.filter(r => r.on && r.key.trim()).length; }

  function emptyState() {
    return {
      method: 'GET',
      url: '',
      params: [],
      headers: [],
      authType: 'none',
      auth: { token: '', user: '', pass: '', keyName: 'X-API-Key', keyValue: '', keyIn: 'header' },
      bodyType: 'none',
      body: '',
      form: [],
      cookies: false,
    };
  }

  function normalizeState(raw) {
    const s = emptyState();
    if (!raw || typeof raw !== 'object') return s;
    if (METHODS.indexOf(raw.method) >= 0) s.method = raw.method;
    s.url = str(raw.url, '');
    s.params = cleanRows(raw.params);
    s.headers = cleanRows(raw.headers);
    if (['none', 'bearer', 'basic', 'apikey'].indexOf(raw.authType) >= 0) s.authType = raw.authType;
    const a = raw.auth && typeof raw.auth === 'object' ? raw.auth : {};
    s.auth = {
      token: str(a.token, ''),
      user: str(a.user, ''),
      pass: str(a.pass, ''),
      keyName: str(a.keyName, 'X-API-Key'),
      keyValue: str(a.keyValue, ''),
      keyIn: a.keyIn === 'query' ? 'query' : 'header',
    };
    if (['none', 'json', 'text', 'form'].indexOf(raw.bodyType) >= 0) s.bodyType = raw.bodyType;
    s.body = str(raw.body, '');
    s.form = cleanRows(raw.form);
    s.cookies = raw.cookies === true;
    return s;
  }

  // What gets written to storage: no trailing blank rows.
  function snapshotState(state) {
    const s = normalizeState(state);
    s.params = filledRows(s.params);
    s.headers = filledRows(s.headers);
    s.form = filledRows(s.form);
    return s;
  }

  function isVarRef(v) { return /\{\{[^}]*\}\}/.test(v); }

  // History keeps the request but not credentials. {{variable}} references are
  // safe to keep because the secret itself lives in the Vars tab.
  function redactState(state) {
    const s = snapshotState(state);
    s.headers = s.headers.map(h =>
      SECRET_HEADER_RE.test(h.key.trim()) && !isVarRef(h.value)
        ? row(h.key, '', h.on) : h);
    ['token', 'pass', 'keyValue'].forEach(k => {
      if (s.auth[k] && !isVarRef(s.auth[k])) s.auth[k] = '';
    });
    return s;
  }

  // ── {{variables}} ────────────────────────────────────────────────────────

  function makeResolver(vars) {
    const map = {};
    (vars || []).forEach(v => { if (v && v.on !== false && v.key && v.key.trim()) map[v.key.trim()] = v.value; });
    const missing = {};
    function sub(input) {
      return String(input == null ? '' : input).replace(VAR_RE, (m, name) => {
        if (Object.prototype.hasOwnProperty.call(map, name)) return map[name];
        missing[name] = true;
        return m;
      });
    }
    return { sub: sub, missing: () => Object.keys(missing) };
  }

  function withScheme(raw) {
    const u = String(raw).trim();
    if (!u) return '';
    if (/^[a-z][a-z0-9+.\-]*:\/\//i.test(u)) return u;
    const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.)/i.test(u);
    return (local ? 'http://' : 'https://') + u.replace(/^\/\//, '');
  }

  function b64utf8(s) {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  // Turns the editor state into something fetch() can send.
  // Returns { error } or { method, url, headers: [[name, value]], body, warnings, host, pattern }.
  function buildRequest(state, vars) {
    const r = makeResolver(vars);
    const warnings = [];
    const method = METHODS.indexOf(state.method) >= 0 ? state.method : 'GET';

    let base = withScheme(r.sub(state.url));
    if (!base) return { error: 'Enter a URL.' };
    const hash = base.indexOf('#');
    if (hash >= 0) base = base.slice(0, hash);

    const query = [];
    state.params.forEach(p => {
      if (p.on && p.key.trim()) query.push([r.sub(p.key), r.sub(p.value)]);
    });

    const headers = [];
    state.headers.forEach(h => {
      if (h.on && h.key.trim()) headers.push([r.sub(h.key).trim(), r.sub(h.value)]);
    });
    const hasHeader = (name) => headers.some(h => h[0].toLowerCase() === name);

    const a = state.auth;
    if (state.authType === 'bearer' && a.token.trim()) {
      if (!hasHeader('authorization')) headers.push(['Authorization', 'Bearer ' + r.sub(a.token).trim()]);
    } else if (state.authType === 'basic' && (a.user || a.pass)) {
      if (!hasHeader('authorization')) {
        headers.push(['Authorization', 'Basic ' + b64utf8(r.sub(a.user) + ':' + r.sub(a.pass))]);
      }
    } else if (state.authType === 'apikey' && a.keyName.trim() && a.keyValue !== '') {
      if (a.keyIn === 'query') query.push([r.sub(a.keyName), r.sub(a.keyValue)]);
      else if (!hasHeader(a.keyName.trim().toLowerCase())) headers.push([r.sub(a.keyName).trim(), r.sub(a.keyValue)]);
    }

    let body = null;
    let contentType = '';
    const bodyAllowed = method !== 'GET' && method !== 'HEAD';
    if (state.bodyType === 'json' && state.body.trim()) {
      body = r.sub(state.body); contentType = 'application/json';
    } else if (state.bodyType === 'text' && state.body !== '') {
      body = r.sub(state.body); contentType = 'text/plain;charset=UTF-8';
    } else if (state.bodyType === 'form') {
      const pairs = state.form.filter(p => p.on && p.key.trim());
      if (pairs.length) {
        body = pairs.map(p => encodeURIComponent(r.sub(p.key)) + '=' + encodeURIComponent(r.sub(p.value))).join('&');
        contentType = 'application/x-www-form-urlencoded';
      }
    }
    if (body != null && !bodyAllowed) {
      warnings.push('The body was not sent: ' + method + ' requests cannot have one.');
      body = null;
    }
    if (body != null && !hasHeader('content-type')) headers.push(['Content-Type', contentType]);

    let url = base;
    if (query.length) {
      const qs = query.map(kv => encodeURIComponent(kv[0]) + '=' + encodeURIComponent(kv[1])).join('&');
      url += (url.indexOf('?') === -1 ? '?' : (/[?&]$/.test(url) ? '' : '&')) + qs;
    }

    let parsed;
    try { parsed = new URL(url); } catch (e) { return { error: 'That does not look like a valid URL.' }; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { error: 'Only http and https URLs are supported.' };
    }

    for (let i = 0; i < headers.length; i++) {
      const name = headers[i][0];
      const value = headers[i][1];
      if (!TOKEN_RE.test(name)) return { error: 'Invalid header name: ' + name };
      if (/[\r\n\0]/.test(value)) return { error: 'Header "' + name + '" contains a line break.' };
      for (let c = 0; c < value.length; c++) {
        if (value.charCodeAt(c) > 255) return { error: 'Header "' + name + '" has characters that cannot be sent in a header.' };
      }
      if (FORBIDDEN_HEADERS.indexOf(name.toLowerCase()) >= 0 || /^(proxy-|sec-)/i.test(name)) {
        warnings.push('"' + name + '" is set by the browser and will be ignored.');
      }
    }

    const missing = r.missing();
    if (missing.length) warnings.push('Not defined in Vars: ' + missing.map(n => '{{' + n + '}}').join(', ') + '.');

    return {
      method: method,
      url: url,
      headers: headers,
      body: body,
      warnings: warnings,
      host: parsed.hostname,
      pattern: parsed.protocol + '//' + parsed.hostname + '/*',
    };
  }

  // ── cURL export ──────────────────────────────────────────────────────────

  function shq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

  function toCurl(req) {
    const first = ['curl'];
    if (req.method === 'HEAD') first.push('-I');
    else if (req.method !== 'GET') first.push('-X ' + req.method);
    first.push(shq(req.url));
    const lines = [first.join(' ')];
    req.headers.forEach(h => lines.push('-H ' + shq(h[0] + ': ' + h[1])));
    if (req.body != null) lines.push('--data-raw ' + shq(req.body));
    return lines.join(' \\\n  ');
  }

  // ── cURL import ──────────────────────────────────────────────────────────

  // Splits a shell command into words: quotes, $'...', and \ line breaks.
  function shellSplit(input) {
    const s = String(input).replace(/\\\r?\n/g, ' ');
    const out = [];
    let cur = '';
    let has = false;
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === "'") {
        let j = s.indexOf("'", i + 1);
        if (j < 0) j = s.length;
        cur += s.slice(i + 1, j);
        i = j + 1; has = true;
      } else if (c === '"') {
        i++; has = true;
        while (i < s.length && s[i] !== '"') {
          if (s[i] === '\\' && i + 1 < s.length && '"\\$`'.indexOf(s[i + 1]) >= 0) { cur += s[i + 1]; i += 2; }
          else cur += s[i++];
        }
        i++;
      } else if (c === '$' && s[i + 1] === "'") {
        i += 2; has = true;
        while (i < s.length && s[i] !== "'") {
          if (s[i] === '\\' && i + 1 < s.length) {
            const n = s[i + 1];
            if (n === 'n') { cur += '\n'; i += 2; }
            else if (n === 'r') { cur += '\r'; i += 2; }
            else if (n === 't') { cur += '\t'; i += 2; }
            else if (n === 'x' && /^[0-9a-fA-F]{2}/.test(s.slice(i + 2, i + 4))) {
              cur += String.fromCharCode(parseInt(s.slice(i + 2, i + 4), 16)); i += 4;
            } else if (n === 'u' && /^[0-9a-fA-F]{4}/.test(s.slice(i + 2, i + 6))) {
              cur += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16)); i += 6;
            } else { cur += n; i += 2; }
          } else cur += s[i++];
        }
        i++;
      } else if (c === '\\' && i + 1 < s.length) {
        cur += s[i + 1]; i += 2; has = true;
      } else if (/\s/.test(c)) {
        if (has) { out.push(cur); cur = ''; has = false; }
        i++;
      } else { cur += c; i++; has = true; }
    }
    if (has) out.push(cur);
    return out;
  }

  const CURL_SKIP_ARG = [
    '-o', '--output', '-m', '--max-time', '--connect-timeout', '-x', '--proxy', '--retry', '-w',
    '--write-out', '--cacert', '--cert', '-E', '--key', '-K', '--config', '-T', '--upload-file',
    '--limit-rate', '--resolve', '-r', '--range', '-c', '--cookie-jar', '-D', '--dump-header',
  ];

  function parseCurl(text) {
    const toks = shellSplit(String(text).trim());
    if (!toks.length || toks[0] !== 'curl') return null;
    const out = { method: '', url: '', headers: [], data: [], user: null, head: false, get: false, skipped: [] };
    let idx = 1;
    const next = () => { idx++; return idx < toks.length ? toks[idx] : ''; };

    for (; idx < toks.length; idx++) {
      const t = toks[idx];
      let flag = t;
      let attached = null;
      // Clustered short flags such as -sX POST or -sSLd: skip the boolean ones,
      // then read the first flag that takes a value.
      const cluster = /^-([sSLkvifgNOjqn0-9#]*)([XHduAbeFomxwETKrcD])([\s\S]*)$/.exec(t);
      if (cluster) { flag = '-' + cluster[2]; attached = cluster[3] || null; }
      else if (/^--[a-z0-9\-]+=/.test(t)) { const eq = t.indexOf('='); flag = t.slice(0, eq); attached = t.slice(eq + 1); }
      const arg = () => (attached !== null ? attached : next());

      if (flag === '-X' || flag === '--request') out.method = arg().toUpperCase();
      else if (flag === '-H' || flag === '--header') {
        const h = arg();
        const c = h.indexOf(':');
        if (c > 0) out.headers.push({ key: h.slice(0, c).trim(), value: h.slice(c + 1).trim() });
      } else if (flag === '--json') {
        out.data.push(arg());
        if (!out.headers.some(h => h.key.toLowerCase() === 'content-type')) out.headers.push({ key: 'Content-Type', value: 'application/json' });
      } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode'].indexOf(flag) >= 0) {
        const d = arg();
        if (d.charAt(0) === '@' && flag !== '--data-raw') out.skipped.push('a file upload (' + d + ')');
        else out.data.push(d);
      } else if (flag === '-u' || flag === '--user') out.user = arg();
      else if (flag === '--url') out.url = arg();
      else if (flag === '-I' || flag === '--head') out.head = true;
      else if (flag === '-G' || flag === '--get') out.get = true;
      else if (flag === '-A' || flag === '--user-agent') out.headers.push({ key: 'User-Agent', value: arg() });
      else if (flag === '-b' || flag === '--cookie') out.headers.push({ key: 'Cookie', value: arg() });
      else if (flag === '-e' || flag === '--referer') out.headers.push({ key: 'Referer', value: arg() });
      else if (flag === '-F' || flag === '--form' || flag === '--form-string') { arg(); out.skipped.push('multipart form data'); }
      else if (CURL_SKIP_ARG.indexOf(flag) >= 0) { arg(); }
      else if (t.charAt(0) === '-' && t.length > 1) { /* boolean flag such as -s, -L, --compressed */ }
      else if (!out.url) out.url = t;
    }

    if (out.get && out.data.length) {
      out.url += (out.url.indexOf('?') === -1 ? '?' : '&') + out.data.join('&');
      out.data = [];
    }
    return out;
  }

  function looksJson(s) {
    const t = s.trim();
    if (!/^[\[{]/.test(t)) return false;
    try { JSON.parse(t); return true; } catch (e) { return false; }
  }

  function decodeForm(s) {
    return s.split('&').filter(Boolean).map(pair => {
      const eq = pair.indexOf('=');
      const dec = (v) => { try { return decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { return v; } };
      return row(dec(eq < 0 ? pair : pair.slice(0, eq)), eq < 0 ? '' : dec(pair.slice(eq + 1)));
    });
  }

  // Maps a parsed cURL command onto the editor state.
  function curlToState(p) {
    const st = emptyState();
    const notes = p.skipped.slice();
    let method = p.method || (p.head ? 'HEAD' : (p.data.length ? 'POST' : 'GET'));
    if (METHODS.indexOf(method) < 0) { notes.push('the ' + method + ' method (using GET)'); method = 'GET'; }
    st.method = method;
    st.url = p.url;

    let headers = p.headers.slice();
    const find = (name) => headers.find(h => h.key.toLowerCase() === name);

    const authHeader = find('authorization');
    if (authHeader && /^Bearer\s+\S/i.test(authHeader.value)) {
      st.authType = 'bearer';
      st.auth.token = authHeader.value.replace(/^Bearer\s+/i, '');
      headers = headers.filter(h => h !== authHeader);
    } else if (p.user != null) {
      const c = p.user.indexOf(':');
      st.authType = 'basic';
      st.auth.user = c < 0 ? p.user : p.user.slice(0, c);
      st.auth.pass = c < 0 ? '' : p.user.slice(c + 1);
    }

    if (p.data.length) {
      const data = p.data.join('&');
      const ctHeader = find('content-type');
      const ct = ctHeader ? ctHeader.value.toLowerCase() : '';
      let dropCt = false;
      if (ct.indexOf('json') >= 0 || (!ct && looksJson(data))) {
        st.bodyType = 'json'; st.body = data;
        dropCt = ct === 'application/json';
      } else if (ct.indexOf('x-www-form-urlencoded') >= 0 || (!ct && /^[^=&\s]+=/.test(data))) {
        st.bodyType = 'form'; st.form = decodeForm(data);
        dropCt = ct === 'application/x-www-form-urlencoded';
      } else {
        st.bodyType = 'text'; st.body = data;
        dropCt = ct === 'text/plain;charset=utf-8' || ct === 'text/plain';
      }
      if (dropCt && ctHeader) headers = headers.filter(h => h !== ctHeader);
    }
    st.headers = headers.map(h => row(h.key, h.value));
    return { state: st, notes: notes };
  }

  // ── Response helpers ─────────────────────────────────────────────────────

  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }
  function fmtMs(ms) { return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s'; }
  function timeAgo(t) {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return Math.floor(s / 86400) + ' d ago';
  }
  function statusClass(code) {
    if (code >= 200 && code < 300) return 'ok';
    if (code >= 300 && code < 400) return 'warn';
    return 'err';
  }

  // Detects common image formats from their first bytes. Used only when the
  // server sent no Content-Type (or a generic octet-stream), so the response
  // can still be previewed. Returns '' when nothing matches.
  function sniffMime(buf) {
    if (!buf || buf.byteLength < 4) return '';
    const b = new Uint8Array(buf, 0, Math.min(buf.byteLength, 12));
    const at = (i, s) => s.split('').every((c, j) => b[i + j] === c.charCodeAt(0));
    if (b[0] === 0x89 && at(1, 'PNG')) return 'image/png';
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
    if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
    if (at(0, 'RIFF') && b.length >= 12 && at(8, 'WEBP')) return 'image/webp';
    if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
    return '';
  }

  function decodeBody(buf, contentType) {
    const ct = (contentType || '').toLowerCase();
    if (!buf.byteLength) return { kind: 'text', text: '' };
    const textual = !ct || /^text\/|json|xml|javascript|ecmascript|x-www-form-urlencoded|yaml|csv|graphql|html|svg|markdown/.test(ct);
    if (!textual) return { kind: 'binary' };
    const cs = /charset=["']?([\w\-]+)/.exec(ct);
    if (cs && !/^utf-?8$/.test(cs[1])) {
      try { return { kind: 'text', text: new TextDecoder(cs[1]).decode(buf) }; } catch (e) { /* unknown charset */ }
    }
    try {
      return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(buf) };
    } catch (e) {
      return ct ? { kind: 'text', text: new TextDecoder('utf-8').decode(buf) } : { kind: 'binary' };
    }
  }

  function prettyJson(text, contentType) {
    if (text.length > PRETTY_LIMIT) return null;
    if (!/json/i.test(contentType || '') && !/^\s*[\[{]/.test(text)) return null;
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch (e) { return null; }
  }

  function highlightJson(text) {
    const re = /("(?:\\u[0-9a-fA-F]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      out += esc(text.slice(last, m.index));
      if (m[1] !== undefined) {
        out += m[2]
          ? '<span class="api-j-key">' + esc(m[1]) + '</span>' + esc(m[2])
          : '<span class="api-j-str">' + esc(m[0]) + '</span>';
      } else if (/^[tfn]/.test(m[0])) {
        out += '<span class="api-j-lit">' + esc(m[0]) + '</span>';
      } else {
        out += '<span class="api-j-num">' + esc(m[0]) + '</span>';
      }
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  function downloadName(headers, url, contentType) {
    const cd = headers.find(h => h[0] === 'content-disposition');
    if (cd) {
      const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd[1]);
      if (m) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
    }
    const ct = (/\/([a-z0-9.+\-]+)/i.exec(contentType || '') || [])[1];
    const ext = ct && ct !== 'octet-stream'
      ? ct.replace(/^x-/, '').replace(/\+.*$/, '').replace(/^jpeg$/, 'jpg')
      : '';
    try {
      const seg = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
      if (seg) return /\.[A-Za-z0-9]{1,8}$/.test(seg) || !ext ? seg : seg + '.' + ext;
    } catch (e) { /* fall through */ }
    return 'response.' + (ext || 'bin');
  }

  // Asks Chrome for access to the target site. Resolves to
  // { state: 'granted' | 'denied' | 'error' | 'unavailable', message? }.
  // Chrome only shows the prompt when permissions.request() runs during the
  // user's click, so this must be called synchronously from the click handler.
  // Do not await permissions.contains() first: the gesture is gone by the time
  // its callback runs and Chrome refuses the request. If the site is already
  // granted, request() resolves true without showing a prompt.
  function ensureAccess(pattern) {
    if (typeof chrome === 'undefined' || !chrome.permissions || !chrome.permissions.request) {
      return Promise.resolve({ state: 'unavailable' });
    }
    return new Promise(resolve => {
      try {
        chrome.permissions.request({ origins: [pattern] }, (ok) => {
          const err = chrome.runtime.lastError;
          if (err) resolve({ state: 'error', message: err.message });
          else resolve({ state: ok ? 'granted' : 'denied' });
        });
      } catch (e) {
        resolve({ state: 'error', message: e && e.message });
      }
    });
  }

  // ── Editable key / value table ───────────────────────────────────────────

  function makeKV(host, onChange, ph) {
    let rows = [];

    function rowEl(r) {
      const el = document.createElement('div');
      el.className = 'api-kv';

      const on = document.createElement('input');
      on.type = 'checkbox';
      on.checked = r.on;
      on.title = 'Include this row';
      on.setAttribute('aria-label', 'Include this row');

      const k = document.createElement('input');
      k.type = 'text';
      k.value = r.key;
      k.placeholder = ph.key;
      k.spellcheck = false;
      k.autocomplete = 'off';
      k.setAttribute('aria-label', ph.key);

      const v = document.createElement('input');
      v.type = 'text';
      v.value = r.value;
      v.placeholder = ph.value;
      v.spellcheck = false;
      v.autocomplete = 'off';
      v.setAttribute('aria-label', ph.value);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'api-kv-del';
      del.textContent = '×';
      del.title = 'Remove row';
      del.setAttribute('aria-label', 'Remove row');

      function grow() {
        const last = rows[rows.length - 1];
        if (last && (last.key || last.value)) {
          const fresh = row();
          rows.push(fresh);
          host.appendChild(rowEl(fresh));
        }
      }
      on.addEventListener('change', () => { r.on = on.checked; onChange(); });
      k.addEventListener('input', () => { r.key = k.value; grow(); onChange(); });
      v.addEventListener('input', () => { r.value = v.value; grow(); onChange(); });
      del.addEventListener('click', () => { rows.splice(rows.indexOf(r), 1); draw(); onChange(); });

      el.appendChild(on);
      el.appendChild(k);
      el.appendChild(v);
      el.appendChild(del);
      return el;
    }

    function draw() {
      host.innerHTML = '';
      const last = rows[rows.length - 1];
      if (!last || last.key || last.value) rows.push(row());
      rows.forEach(r => host.appendChild(rowEl(r)));
    }

    return { set(next) { rows = next; draw(); return rows; } };
  }

  // ── The tool ─────────────────────────────────────────────────────────────

  const tool = {
    id: 'api',
    label: 'API Tester',
    icon: '📡',
    description: 'Send HTTP requests with headers, auth, and a body, then inspect the response. Variables, saved requests, cURL import/export.',

    render(container) {
      let state = emptyState();
      let vars = [];
      let saved = [];
      let history = [];
      let lastResp = null;
      let respTab = 'body';
      let respFmt = 'pretty';
      let inflight = null;
      let cancelled = false;
      let timedOut = false;
      let blobUrl = '';
      let persistTimer = null;
      let varsTimer = null;

      container.innerHTML = `
        <div class="tool-container api-tool">
          <div class="tool-header">
            <div class="tool-title">API Tester</div>
            <div class="tool-desc">Requests go straight from your browser to the URL you enter.</div>
          </div>

          <div class="toggle-group api-views" id="api-views">
            <button type="button" data-view="request" class="active">Request</button>
            <button type="button" data-view="saved" id="api-saved-tab">Saved</button>
            <button type="button" data-view="history">History</button>
          </div>

          <div class="api-pane" id="api-pane-request">
            <div class="api-urlbar">
              <select id="api-method" class="api-method" aria-label="HTTP method">
                ${METHODS.map(m => `<option value="${m}">${m}</option>`).join('')}
              </select>
              <input type="text" id="api-url" class="api-url" placeholder="https://api.example.com/users — or paste a cURL command" spellcheck="false" autocomplete="off" aria-label="Request URL" />
              <button type="button" id="api-send" class="primary api-send">Send</button>
            </div>

            <div class="toggle-group api-tabs" id="api-tabs">
              <button type="button" data-tab="params" class="active">Params</button>
              <button type="button" data-tab="headers">Headers</button>
              <button type="button" data-tab="auth">Auth</button>
              <button type="button" data-tab="body">Body</button>
              <button type="button" data-tab="vars">Vars</button>
            </div>

            <div class="api-tabpane" data-pane="params">
              <div class="api-hint">Added to the URL as a query string.</div>
              <div class="api-kvlist" id="api-kv-params"></div>
            </div>

            <div class="api-tabpane" data-pane="headers" hidden>
              <div class="api-kvlist" id="api-kv-headers"></div>
            </div>

            <div class="api-tabpane" data-pane="auth" hidden>
              <select id="api-auth-type" aria-label="Authorization type">
                <option value="none">No auth</option>
                <option value="bearer">Bearer token</option>
                <option value="basic">Basic auth</option>
                <option value="apikey">API key</option>
              </select>
              <div class="api-auth" data-auth="bearer" hidden>
                <input type="text" id="api-auth-token" placeholder="Token" spellcheck="false" autocomplete="off" aria-label="Bearer token" />
              </div>
              <div class="api-auth" data-auth="basic" hidden>
                <input type="text" id="api-auth-user" placeholder="Username" spellcheck="false" autocomplete="off" aria-label="Username" />
                <input type="password" id="api-auth-pass" placeholder="Password" autocomplete="off" aria-label="Password" />
              </div>
              <div class="api-auth" data-auth="apikey" hidden>
                <input type="text" id="api-auth-keyname" placeholder="Key name" spellcheck="false" autocomplete="off" aria-label="API key name" />
                <input type="text" id="api-auth-keyvalue" placeholder="Value" spellcheck="false" autocomplete="off" aria-label="API key value" />
                <select id="api-auth-keyin" aria-label="Send API key in">
                  <option value="header">In header</option>
                  <option value="query">In query string</option>
                </select>
              </div>
              <div class="api-hint">Sent as an <code>Authorization</code> header (or the key you name). A header you add yourself wins.</div>
            </div>

            <div class="api-tabpane" data-pane="body" hidden>
              <div class="toggle-group" id="api-body-type">
                <button type="button" data-body="none" class="active">None</button>
                <button type="button" data-body="json">JSON</button>
                <button type="button" data-body="text">Text</button>
                <button type="button" data-body="form">Form</button>
              </div>
              <textarea id="api-body" class="api-body-text" rows="6" spellcheck="false" placeholder='{"name": "Alice"}' hidden></textarea>
              <div class="api-body-tools" id="api-body-tools" hidden>
                <button type="button" id="api-beautify" title="Pretty-print the JSON">Beautify</button>
                <span class="api-body-note" id="api-body-note"></span>
              </div>
              <div class="api-kvlist" id="api-kv-form" hidden></div>
              <div class="api-hint" id="api-body-hint">GET and HEAD requests cannot have a body.</div>
            </div>

            <div class="api-tabpane" data-pane="vars" hidden>
              <div class="api-hint">Use <code>{{name}}</code> in the URL, params, headers, auth, or body. Variables are shared by every request.</div>
              <div class="api-kvlist" id="api-kv-vars"></div>
            </div>

            <div class="action-row">
              <button type="button" id="api-save" title="Save this request">Save</button>
              <button type="button" id="api-curl" title="Copy this request as a cURL command">Copy cURL</button>
              <label class="checkbox-label" title="Send this site's cookies with the request"><input type="checkbox" id="api-cookies" /> Send cookies</label>
              <span class="spacer"></span>
              <button type="button" id="api-clear">Clear</button>
            </div>

            <div class="api-note" id="api-note" aria-live="polite" hidden></div>

            <div class="api-response" id="api-response">
              <div class="api-resp-empty" id="api-resp-empty">Send a request to see the response here.</div>
              <div class="api-resp-main" id="api-resp-main" hidden>
                <div class="api-resp-meta" id="api-resp-meta"></div>
                <div class="api-resp-bar">
                  <div class="toggle-group" id="api-resp-tabs">
                    <button type="button" data-rtab="body" class="active">Body</button>
                    <button type="button" data-rtab="headers" id="api-resp-htab">Headers</button>
                  </div>
                  <div class="toggle-group" id="api-resp-fmt" hidden>
                    <button type="button" data-fmt="pretty" class="active">Pretty</button>
                    <button type="button" data-fmt="raw">Raw</button>
                  </div>
                  <span class="spacer"></span>
                  <button type="button" id="api-copy" title="Copy the response">Copy</button>
                </div>
                <div class="api-resp-view" id="api-resp-view"></div>
              </div>
            </div>
          </div>

          <div class="api-pane" id="api-pane-saved" hidden>
            <div class="api-list" id="api-saved-list"></div>
          </div>

          <div class="api-pane" id="api-pane-history" hidden>
            <div class="action-row">
              <span class="api-hint">Recent requests. Auth values and secret headers are not kept; the URL and body are.</span>
              <span class="spacer"></span>
              <button type="button" id="api-hist-wipe">Clear history</button>
            </div>
            <div class="api-list" id="api-history-list"></div>
          </div>
        </div>`;

      const root = container.querySelector('.api-tool');
      const $ = (sel) => root.querySelector(sel);
      const $$ = (sel) => Array.from(root.querySelectorAll(sel));

      const viewsEl = $('#api-views');
      const methodEl = $('#api-method');
      const urlEl = $('#api-url');
      const sendBtn = $('#api-send');
      const tabsEl = $('#api-tabs');
      const authTypeEl = $('#api-auth-type');
      const tokenEl = $('#api-auth-token');
      const userEl = $('#api-auth-user');
      const passEl = $('#api-auth-pass');
      const keyNameEl = $('#api-auth-keyname');
      const keyValueEl = $('#api-auth-keyvalue');
      const keyInEl = $('#api-auth-keyin');
      const bodyTypeEl = $('#api-body-type');
      const bodyEl = $('#api-body');
      const bodyToolsEl = $('#api-body-tools');
      const bodyNoteEl = $('#api-body-note');
      const bodyHintEl = $('#api-body-hint');
      const formHost = $('#api-kv-form');
      const cookiesEl = $('#api-cookies');
      const noteEl = $('#api-note');
      const respEmpty = $('#api-resp-empty');
      const respMain = $('#api-resp-main');
      const respMeta = $('#api-resp-meta');
      const respTabsEl = $('#api-resp-tabs');
      const respFmtEl = $('#api-resp-fmt');
      const respView = $('#api-resp-view');
      const copyBtn = $('#api-copy');
      const savedList = $('#api-saved-list');
      const historyList = $('#api-history-list');

      // ── Persistence ────────────────────────────────────────────────────

      function persistSoon() {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => {
          chrome.storage.local.set({ tool_api_state: snapshotState(state) });
        }, 250);
      }
      function persistVarsSoon() {
        clearTimeout(varsTimer);
        varsTimer = setTimeout(() => {
          chrome.storage.local.set({ api_vars: filledRows(vars) });
        }, 250);
      }
      function persistSaved() { chrome.storage.local.set({ api_saved: saved }); }
      function persistHistory() { chrome.storage.local.set({ 'history:api': history }); }

      // ── Key/value editors ──────────────────────────────────────────────

      function changed() { updateTabLabels(); persistSoon(); }
      const kvParams = makeKV($('#api-kv-params'), changed, { key: 'Name', value: 'Value' });
      const kvHeaders = makeKV($('#api-kv-headers'), changed, { key: 'Header', value: 'Value' });
      const kvForm = makeKV(formHost, changed, { key: 'Field', value: 'Value' });
      const kvVars = makeKV($('#api-kv-vars'), () => { updateTabLabels(); persistVarsSoon(); }, { key: 'Variable', value: 'Value' });

      // ── Small UI helpers ───────────────────────────────────────────────

      function flash(btn, msg) {
        const orig = btn.dataset.label || btn.textContent;
        btn.dataset.label = orig;
        btn.textContent = msg;
        btn.classList.add('success');
        setTimeout(() => { btn.textContent = orig; btn.classList.remove('success'); }, 1500);
      }

      function setNote(text, kind) {
        noteEl.hidden = !text;
        noteEl.textContent = text || '';
        noteEl.className = 'api-note' + (kind ? ' ' + kind : '');
      }

      function setTabLabel(name, label, suffix) {
        const b = tabsEl.querySelector('[data-tab="' + name + '"]');
        if (b) b.textContent = label + (suffix ? ' ' + suffix : '');
      }
      function updateTabLabels() {
        const p = countRows(state.params);
        const h = countRows(state.headers);
        const v = countRows(vars);
        setTabLabel('params', 'Params', p ? '(' + p + ')' : '');
        setTabLabel('headers', 'Headers', h ? '(' + h + ')' : '');
        setTabLabel('auth', 'Auth', state.authType !== 'none' ? '•' : '');
        setTabLabel('body', 'Body', state.bodyType !== 'none' ? '•' : '');
        setTabLabel('vars', 'Vars', v ? '(' + v + ')' : '');
        const st = $('#api-saved-tab');
        st.textContent = saved.length ? 'Saved (' + saved.length + ')' : 'Saved';
      }

      function setView(name) {
        viewsEl.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
        $('#api-pane-request').hidden = name !== 'request';
        $('#api-pane-saved').hidden = name !== 'saved';
        $('#api-pane-history').hidden = name !== 'history';
        if (name === 'saved') renderSaved();
        if (name === 'history') renderHistory();
      }

      function setTab(name) {
        tabsEl.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
        $$('.api-tabpane').forEach(p => { p.hidden = p.dataset.pane !== name; });
      }

      function showAuthFields() {
        $$('.api-auth').forEach(el => { el.hidden = el.dataset.auth !== state.authType; });
      }

      function setBodyType(type) {
        state.bodyType = type;
        bodyTypeEl.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.body === type));
        bodyEl.hidden = !(type === 'json' || type === 'text');
        bodyToolsEl.hidden = type !== 'json';
        formHost.hidden = type !== 'form';
        bodyHintEl.hidden = state.method !== 'GET' && state.method !== 'HEAD';
        checkJson();
      }

      function checkJson() {
        bodyNoteEl.textContent = '';
        bodyNoteEl.classList.remove('bad');
        if (state.bodyType !== 'json' || !state.body.trim()) return;
        try { JSON.parse(state.body); } catch (e) {
          bodyNoteEl.textContent = 'Not valid JSON. It is sent as written.';
          bodyNoteEl.classList.add('bad');
        }
      }

      function applyState(next) {
        state = next;
        methodEl.value = state.method;
        urlEl.value = state.url;
        state.params = kvParams.set(state.params);
        state.headers = kvHeaders.set(state.headers);
        state.form = kvForm.set(state.form);
        authTypeEl.value = state.authType;
        tokenEl.value = state.auth.token;
        userEl.value = state.auth.user;
        passEl.value = state.auth.pass;
        keyNameEl.value = state.auth.keyName;
        keyValueEl.value = state.auth.keyValue;
        keyInEl.value = state.auth.keyIn;
        showAuthFields();
        bodyEl.value = state.body;
        setBodyType(state.bodyType);
        cookiesEl.checked = state.cookies;
        updateTabLabels();
      }

      // ── Response rendering ─────────────────────────────────────────────

      function setSending(on) {
        sendBtn.textContent = on ? 'Cancel' : 'Send';
        sendBtn.classList.toggle('busy', on);
      }

      function showMessage(text, kind) {
        respMain.hidden = true;
        respEmpty.hidden = false;
        respEmpty.textContent = text;
        respEmpty.className = 'api-resp-empty' + (kind ? ' ' + kind : '');
      }

      function releaseBlob() {
        if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = ''; }
      }

      function renderResp() {
        const r = lastResp;
        if (!r) { showMessage('Send a request to see the response here.'); return; }
        respEmpty.hidden = true;
        respMain.hidden = false;

        let meta = '<span class="api-badge ' + statusClass(r.status) + '">' + r.status + (r.statusText ? ' ' + esc(r.statusText) : '') + '</span>'
          + '<span class="api-meta-item">' + fmtMs(r.ms) + '</span>'
          + '<span class="api-meta-item">' + fmtBytes(r.size) + '</span>';
        if (r.redirected) meta += '<span class="api-meta-item" title="' + esc(r.url) + '">redirected</span>';
        respMeta.innerHTML = meta;

        $('#api-resp-htab').textContent = 'Headers (' + r.headers.length + ')';
        respTabsEl.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.rtab === respTab));
        respFmtEl.hidden = respTab !== 'body' || r.pretty == null;
        respFmtEl.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.fmt === respFmt));

        if (respTab === 'headers') {
          respView.innerHTML = r.headers.length
            ? r.headers.map(h => '<div class="api-hdr"><span class="api-hdr-k">' + esc(h[0]) + '</span><span class="api-hdr-v">' + esc(h[1]) + '</span></div>').join('')
            : '<div class="api-resp-note">No headers were readable.</div>';
          return;
        }

        if (r.kind === 'binary') {
          let html = '<div class="api-resp-note">Binary response, ' + fmtBytes(r.size) + (r.contentType ? ' (' + esc(r.contentType) + ')' : '') + '.'
            + (r.sniffed ? ' The server sent ' + (r.declared ? esc(r.declared) : 'no Content-Type') + ', so the type was detected from the bytes.' : '') + '</div>';
          if (/^image\//i.test(r.contentType) && blobUrl) {
            html += '<div class="api-img-wrap"><img class="api-img" alt="Response image" src="' + esc(blobUrl) + '" /></div>';
          }
          if (blobUrl) html += '<div class="api-resp-note"><a class="api-dl" href="' + esc(blobUrl) + '" download="' + esc(r.filename) + '">Download ' + esc(r.filename) + '</a></div>';
          respView.innerHTML = html;
          return;
        }

        if (!r.text) { respView.innerHTML = '<div class="api-resp-note">The response body is empty.</div>'; return; }
        const usePretty = respFmt === 'pretty' && r.pretty != null;
        const shown = usePretty ? r.pretty : r.text;
        const clipped = shown.length > VIEW_LIMIT ? shown.slice(0, VIEW_LIMIT) : shown;
        const html = usePretty && clipped.length <= HIGHLIGHT_LIMIT ? highlightJson(clipped) : esc(clipped);
        respView.innerHTML = '<pre class="api-pre">' + html + '</pre>'
          + (shown.length > VIEW_LIMIT
            ? '<div class="api-resp-note">Showing the first ' + VIEW_LIMIT.toLocaleString() + ' characters. Copy still copies everything.</div>' : '');
      }

      function buildResponse(res, buf, ms, req) {
        const headers = [];
        res.headers.forEach((v, k) => headers.push([k, v]));
        const declared = res.headers.get('content-type') || '';
        const generic = !declared || /^application\/octet-stream\b/i.test(declared);
        const sniffed = generic ? sniffMime(buf) : '';
        const contentType = sniffed || declared;
        const decoded = decodeBody(buf, contentType);
        const r = {
          status: res.status,
          statusText: res.statusText,
          ms: ms,
          size: buf.byteLength,
          headers: headers,
          url: res.url,
          redirected: res.redirected,
          contentType: contentType,
          sniffed: !!sniffed,
          declared: declared,
          kind: decoded.kind,
          text: decoded.text || '',
          pretty: decoded.kind === 'text' ? prettyJson(decoded.text, contentType) : null,
          filename: downloadName(headers, res.url || req.url, contentType),
        };
        releaseBlob();
        if (decoded.kind === 'binary') {
          blobUrl = URL.createObjectURL(new Blob([buf], { type: contentType || 'application/octet-stream' }));
        }
        return r;
      }

      function explainError(err, req, access) {
        if (cancelled) return 'Request cancelled.';
        if (timedOut) return 'No response after ' + (TIMEOUT_MS / 1000) + ' seconds.';
        let m = 'Could not reach ' + req.host + '.';
        if (access && access.state === 'denied') {
          m += ' DevForge does not have access to this site, so the browser applied CORS and blocked the request. Send again and click Allow in the prompt, or allow it in the extension\'s site access.';
        } else if (access && access.state === 'error') {
          m += ' Chrome could not ask for access to this site (' + (access.message || 'unknown error') + '), so the browser applied CORS.';
        } else {
          m += ' Check the URL, that the server is running, and your connection.';
        }
        return err && err.message ? m + ' (' + err.message + ')' : m;
      }

      // ── Sending ────────────────────────────────────────────────────────

      async function send() {
        if (inflight) { cancelled = true; inflight.abort(); return; }
        const req = buildRequest(state, vars);
        if (req.error) { setNote(req.error, 'error'); return; }
        const sent = redactState(state); // what was sent, even if the form is edited meanwhile
        setNote(req.warnings.join(' '), req.warnings.length ? 'warn' : '');

        const ctrl = new AbortController();
        inflight = ctrl;
        cancelled = false;
        timedOut = false;
        setSending(true);
        lastResp = null;
        showMessage('Sending…');

        const access = await ensureAccess(req.pattern);
        if (!root.isConnected) { inflight = null; return; }
        if (ctrl.signal.aborted) {
          inflight = null;
          setSending(false);
          showMessage('Request cancelled.', 'err');
          return;
        }

        const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, TIMEOUT_MS);
        const t0 = performance.now();
        let status = 0;
        let ms = 0;
        try {
          const res = await fetch(req.url, {
            method: req.method,
            headers: req.headers,
            body: req.body == null ? undefined : req.body,
            credentials: state.cookies ? 'include' : 'omit',
            redirect: 'follow',
            cache: 'no-store',
            signal: ctrl.signal,
          });
          const buf = await res.arrayBuffer();
          ms = performance.now() - t0;
          lastResp = buildResponse(res, buf, ms, req);
          status = res.status;
          respTab = 'body';
          respFmt = 'pretty';
        } catch (err) {
          ms = performance.now() - t0;
          lastResp = null;
          if (root.isConnected) showMessage(explainError(err, req, access), 'err');
        } finally {
          clearTimeout(timer);
          inflight = null;
        }
        if (!root.isConnected) return;
        setSending(false);
        if (lastResp) renderResp();
        if (!cancelled) addHistory(status, ms, sent);
      }

      function addHistory(status, ms, sent) {
        history.unshift({ id: 'h_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: Date.now(), status: status, ms: Math.round(ms), req: sent });
        if (history.length > HISTORY_LIMIT) history.length = HISTORY_LIMIT;
        persistHistory();
      }

      // ── Saved + history lists ──────────────────────────────────────────

      function itemEl(opts) {
        const el = document.createElement('div');
        el.className = 'api-item';
        el.tabIndex = 0;
        el.setAttribute('role', 'button');

        const m = document.createElement('span');
        m.className = 'api-m';
        m.dataset.m = opts.method;
        m.textContent = opts.method;

        const main = document.createElement('span');
        main.className = 'api-item-main';
        const title = document.createElement('span');
        title.className = 'api-item-title';
        title.textContent = opts.title;
        const sub = document.createElement('span');
        sub.className = 'api-item-sub';
        sub.textContent = opts.sub;
        main.appendChild(title);
        main.appendChild(sub);

        el.appendChild(m);
        el.appendChild(main);
        if (opts.badge) el.appendChild(opts.badge);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'api-kv-del';
        del.textContent = '×';
        del.title = opts.delTitle;
        del.setAttribute('aria-label', opts.delTitle);
        del.addEventListener('click', (e) => { e.stopPropagation(); opts.onDelete(); });
        el.appendChild(del);

        el.addEventListener('click', opts.onOpen);
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); opts.onOpen(); }
        });
        return el;
      }

      function openRequest(req) {
        lastResp = null;
        releaseBlob();
        showMessage('Send a request to see the response here.');
        setNote('');
        applyState(normalizeState(req));
        persistSoon();
        setView('request');
      }

      function renderSaved() {
        savedList.innerHTML = '';
        if (!saved.length) {
          savedList.innerHTML = '<div class="api-resp-empty">No saved requests yet. Use Save on the Request tab.</div>';
          return;
        }
        saved.forEach(s => {
          savedList.appendChild(itemEl({
            method: s.req.method,
            title: s.name,
            sub: s.req.url || '(no URL)',
            delTitle: 'Delete saved request',
            onOpen: () => openRequest(s.req),
            onDelete: () => {
              if (!confirm('Delete saved request "' + s.name + '"?')) return;
              saved = saved.filter(x => x.id !== s.id);
              persistSaved();
              updateTabLabels();
              renderSaved();
            },
          }));
        });
      }

      function renderHistory() {
        historyList.innerHTML = '';
        if (!history.length) {
          historyList.innerHTML = '<div class="api-resp-empty">No requests yet.</div>';
          return;
        }
        history.forEach(h => {
          const badge = document.createElement('span');
          badge.className = 'api-badge ' + (h.status ? statusClass(h.status) : 'err');
          badge.textContent = h.status ? String(h.status) : 'Failed';
          historyList.appendChild(itemEl({
            method: h.req.method,
            title: h.req.url || '(no URL)',
            sub: timeAgo(h.t) + (h.ms ? ' · ' + fmtMs(h.ms) : ''),
            badge: badge,
            delTitle: 'Remove from history',
            onOpen: () => openRequest(h.req),
            onDelete: () => {
              history = history.filter(x => x.id !== h.id);
              persistHistory();
              renderHistory();
            },
          }));
        });
      }

      // ── Import a pasted cURL command ───────────────────────────────────

      function importCurl(text) {
        const parsed = parseCurl(text);
        if (!parsed || !parsed.url) { setNote('Could not read that cURL command.', 'error'); return; }
        const result = curlToState(parsed);
        applyState(normalizeState(result.state));
        persistSoon();
        setNote('Imported from cURL.' + (result.notes.length ? ' Skipped: ' + result.notes.join(', ') + '.' : ''), result.notes.length ? 'warn' : 'info');
      }

      // ── Events ─────────────────────────────────────────────────────────

      viewsEl.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-view]');
        if (b) setView(b.dataset.view);
      });
      tabsEl.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-tab]');
        if (b) setTab(b.dataset.tab);
      });

      methodEl.addEventListener('change', () => { state.method = methodEl.value; setBodyType(state.bodyType); persistSoon(); });
      urlEl.addEventListener('input', () => {
        if (/^\s*curl\s/i.test(urlEl.value)) { importCurl(urlEl.value); return; }
        state.url = urlEl.value;
        persistSoon();
      });
      urlEl.addEventListener('paste', (e) => {
        const text = (e.clipboardData || window.clipboardData).getData('text');
        if (/^\s*curl\s/i.test(text)) { e.preventDefault(); importCurl(text); }
      });
      urlEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); send(); }
      });
      sendBtn.addEventListener('click', send);

      authTypeEl.addEventListener('change', () => { state.authType = authTypeEl.value; showAuthFields(); changed(); });
      tokenEl.addEventListener('input', () => { state.auth.token = tokenEl.value; persistSoon(); });
      userEl.addEventListener('input', () => { state.auth.user = userEl.value; persistSoon(); });
      passEl.addEventListener('input', () => { state.auth.pass = passEl.value; persistSoon(); });
      keyNameEl.addEventListener('input', () => { state.auth.keyName = keyNameEl.value; persistSoon(); });
      keyValueEl.addEventListener('input', () => { state.auth.keyValue = keyValueEl.value; persistSoon(); });
      keyInEl.addEventListener('change', () => { state.auth.keyIn = keyInEl.value; persistSoon(); });

      bodyTypeEl.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-body]');
        if (!b) return;
        setBodyType(b.dataset.body);
        changed();
      });
      bodyEl.addEventListener('input', () => { state.body = bodyEl.value; checkJson(); persistSoon(); });
      $('#api-beautify').addEventListener('click', () => {
        try {
          bodyEl.value = JSON.stringify(JSON.parse(bodyEl.value), null, 2);
          state.body = bodyEl.value;
          checkJson();
          persistSoon();
        } catch (e) {
          bodyNoteEl.textContent = 'Not valid JSON: ' + e.message;
          bodyNoteEl.classList.add('bad');
        }
      });
      cookiesEl.addEventListener('change', () => { state.cookies = cookiesEl.checked; persistSoon(); });

      $('#api-save').addEventListener('click', () => {
        if (!state.url.trim()) { setNote('Enter a URL before saving.', 'error'); return; }
        let defName = state.method + ' ' + state.url.trim();
        try { const u = new URL(withScheme(state.url)); defName = state.method + ' ' + u.pathname; } catch (e) { /* keep default */ }
        const name = prompt('Name this request', defName);
        if (name == null || !name.trim()) return;
        const clean = name.trim().slice(0, 80);
        const existing = saved.find(s => s.name === clean);
        if (existing && !confirm('Replace the saved request "' + clean + '"?')) return;
        if (!existing && saved.length >= SAVED_LIMIT) {
          setNote('The saved list is full (' + SAVED_LIMIT + '). Delete one first.', 'error');
          return;
        }
        const entry = { id: existing ? existing.id : 's_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: clean, req: snapshotState(state) };
        saved = existing ? saved.map(s => (s === existing ? entry : s)) : [entry].concat(saved);
        persistSaved();
        updateTabLabels();
        flash($('#api-save'), 'Saved ✓');
      });

      $('#api-curl').addEventListener('click', () => {
        const btn = $('#api-curl');
        const req = buildRequest(state, vars);
        if (req.error) { setNote(req.error, 'error'); return; }
        navigator.clipboard.writeText(toCurl(req)).then(() => flash(btn, 'Copied ✓'));
      });

      $('#api-clear').addEventListener('click', () => {
        if (inflight) { cancelled = true; inflight.abort(); }
        lastResp = null;
        releaseBlob();
        showMessage('Send a request to see the response here.');
        setNote('');
        applyState(emptyState());
        chrome.storage.local.remove('tool_api_state');
      });

      respTabsEl.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-rtab]');
        if (!b) return;
        respTab = b.dataset.rtab;
        renderResp();
      });
      respFmtEl.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-fmt]');
        if (!b) return;
        respFmt = b.dataset.fmt;
        renderResp();
      });
      copyBtn.addEventListener('click', () => {
        if (!lastResp) { flash(copyBtn, 'Nothing to copy'); return; }
        let text;
        if (respTab === 'headers') text = lastResp.headers.map(h => h[0] + ': ' + h[1]).join('\n');
        else if (lastResp.kind === 'binary') { flash(copyBtn, 'Binary response'); return; }
        else text = respFmt === 'pretty' && lastResp.pretty != null ? lastResp.pretty : lastResp.text;
        navigator.clipboard.writeText(text).then(() => flash(copyBtn, 'Copied ✓'));
      });

      $('#api-hist-wipe').addEventListener('click', () => {
        if (!history.length) return;
        if (!confirm('Clear the request history?')) return;
        history = [];
        chrome.storage.local.remove('history:api');
        renderHistory();
      });

      // Settings → "Clear all history" removes the key from outside this tool.
      // Drop the in-memory list too, or it would show stale entries and write them back on the next request.
      if (chrome.storage.onChanged) {
        const onStoreChange = (changes, area) => {
          if (!root.isConnected) { chrome.storage.onChanged.removeListener(onStoreChange); return; }
          if (area !== 'local' || !changes['history:api'] || changes['history:api'].newValue !== undefined) return;
          history = [];
          renderHistory();
        };
        chrome.storage.onChanged.addListener(onStoreChange);
      }

      // ── Boot ───────────────────────────────────────────────────────────

      applyState(emptyState());
      vars = kvVars.set([]);
      chrome.storage.local.get(['tool_api_state', 'api_vars', 'api_saved', 'history:api'], (d) => {
        if (!root.isConnected) return;
        vars = kvVars.set(cleanRows(d.api_vars));
        if (Array.isArray(d.api_saved)) {
          saved = d.api_saved
            .filter(s => s && typeof s === 'object' && typeof s.name === 'string' && s.req)
            .map(s => ({ id: str(s.id, 's_' + Math.random().toString(36).slice(2, 8)), name: s.name, req: normalizeState(s.req) }));
        }
        if (Array.isArray(d['history:api'])) {
          history = d['history:api']
            .filter(h => h && typeof h === 'object' && h.req)
            .map(h => ({ id: str(h.id, 'h_' + Math.random().toString(36).slice(2, 8)), t: Number(h.t) || Date.now(), status: Number(h.status) || 0, ms: Number(h.ms) || 0, req: normalizeState(h.req) }))
            .slice(0, HISTORY_LIMIT);
        }
        if (d.tool_api_state) applyState(normalizeState(d.tool_api_state));
        updateTabLabels();
      });
    },
  };

  if (typeof window !== 'undefined') window.ToolApi = tool;

  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = {
      buildRequest: buildRequest,
      toCurl: toCurl,
      shellSplit: shellSplit,
      parseCurl: parseCurl,
      curlToState: curlToState,
      normalizeState: normalizeState,
      emptyState: emptyState,
      redactState: redactState,
      snapshotState: snapshotState,
      highlightJson: highlightJson,
      prettyJson: prettyJson,
      decodeBody: decodeBody,
      withScheme: withScheme,
      downloadName: downloadName,
      sniffMime: sniffMime,
    };
  }
})();
