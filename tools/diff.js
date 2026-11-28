/* Diff Checker — line diff (Myers) with inline word highlights.
   Both sides persist locally. Drop a text file on either pane. */
(function () {
  var MAX_LINES = 15000;
  // Myers keeps one snapshot per edit step, so memory grows with the square of
  // this number (about 80 MB at 5000). Measured: 15k lines with 5000 changes ≈ 140 ms.
  var MAX_DISTANCE = 5000;
  var MAX_FILE = 5 * 1024 * 1024;
  var PERSIST_LIMIT = 1000000; // characters (about 1 MB of ASCII text)

  function splitLines(text) {
    var norm = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (norm === '') return [];
    var lines = norm.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  function cmpKey(s, opts) {
    var v = s;
    if (opts.ignoreWs) v = v.replace(/\s+/g, ' ').trim();
    if (opts.ignoreCase) v = v.toLowerCase();
    return v;
  }

  // Myers O(ND). Returns edit ops, or null when the edit distance is too large.
  function myersRaw(a, b) {
    var N = a.length;
    var M = b.length;
    if (N === 0 && M === 0) return [];
    var max = N + M;
    var offset = max;
    var v = new Int32Array(2 * max + 1);
    v.fill(-1);
    v[offset + 1] = 0;
    var trace = [];

    for (var d = 0; d <= max; d++) {
      if (d > MAX_DISTANCE) return null;
      var span = Math.max(d, 1);
      var snap = new Int32Array(2 * span + 1);
      for (var sk = -span; sk <= span; sk++) snap[sk + span] = v[offset + sk];
      trace.push(snap);

      for (var k = -d; k <= d; k += 2) {
        var x;
        if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
          x = v[offset + k + 1];
        } else {
          x = v[offset + k - 1] + 1;
        }
        var y = x - k;
        while (x < N && y < M && a[x] === b[y]) { x++; y++; }
        v[offset + k] = x;
        if (x >= N && y >= M) return backtrack(trace, d, N, M);
      }
    }
    return null;
  }

  function backtrack(trace, D, N, M) {
    var result = [];
    var x = N;
    var y = M;
    for (var d = D; d >= 0; d--) {
      var span = Math.max(d, 1);
      var snap = trace[d];
      function at(k) {
        var i = k + span;
        if (i < 0 || i >= snap.length) return -1;
        return snap[i];
      }
      var k = x - y;
      var prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
      var prevX = at(prevK);
      var prevY = prevX - prevK;
      while (x > prevX && y > prevY) {
        x--; y--;
        result.push({ type: 'equal', aIndex: x, bIndex: y });
      }
      if (d > 0) {
        if (x === prevX) {
          y--;
          result.push({ type: 'insert', bIndex: y });
        } else {
          x--;
          result.push({ type: 'delete', aIndex: x });
        }
      }
    }
    return result.reverse();
  }

  function myers(a, b) {
    var prefix = 0;
    var minLen = a.length < b.length ? a.length : b.length;
    while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
    var aLen = a.length;
    var bLen = b.length;
    while (aLen > prefix && bLen > prefix && a[aLen - 1] === b[bLen - 1]) { aLen--; bLen--; }

    var mid = myersRaw(a.slice(prefix, aLen), b.slice(prefix, bLen));
    if (mid == null) return null;

    var ops = [];
    var i;
    for (i = 0; i < prefix; i++) ops.push({ type: 'equal', aIndex: i, bIndex: i });
    for (i = 0; i < mid.length; i++) {
      var op = mid[i];
      ops.push({
        type: op.type,
        aIndex: op.aIndex == null ? null : op.aIndex + prefix,
        bIndex: op.bIndex == null ? null : op.bIndex + prefix,
      });
    }
    var suffix = a.length - aLen;
    for (i = 0; i < suffix; i++) ops.push({ type: 'equal', aIndex: aLen + i, bIndex: bLen + i });
    return ops;
  }

  function diffLines(leftText, rightText, opts) {
    var left = splitLines(leftText);
    var right = splitLines(rightText);
    if (left.length > MAX_LINES || right.length > MAX_LINES) {
      return { left: left, right: right, edits: null, reason: 'lines' };
    }
    var a = left.map(function (l) { return cmpKey(l, opts); });
    var b = right.map(function (l) { return cmpKey(l, opts); });
    var ops = myers(a, b);
    if (ops == null) return { left: left, right: right, edits: null, reason: 'distance' };
    var edits = ops.map(function (op) {
      if (op.type === 'equal') {
        return { type: 'equal', leftText: left[op.aIndex], rightText: right[op.bIndex], aIndex: op.aIndex, bIndex: op.bIndex };
      }
      if (op.type === 'delete') {
        return { type: 'delete', leftText: left[op.aIndex], rightText: null, aIndex: op.aIndex, bIndex: null };
      }
      return { type: 'insert', leftText: null, rightText: right[op.bIndex], aIndex: null, bIndex: op.bIndex };
    });
    return { left: left, right: right, edits: edits, reason: null };
  }

  function wordOps(leftText, rightText, opts) {
    var at = leftText.match(/\s+|\S+/g) || [];
    var bt = rightText.match(/\s+|\S+/g) || [];
    if (at.length > 2000 || bt.length > 2000) return null;
    var ops = myers(at.map(function (t) { return cmpKey(t, opts); }), bt.map(function (t) { return cmpKey(t, opts); }));
    if (!ops) return null;
    return { at: at, bt: bt, ops: ops };
  }

  function unifiedText(edits) {
    var lines = [];
    edits.forEach(function (e) {
      if (e.type === 'equal') lines.push({ t: ' ', text: e.leftText, oldNo: e.aIndex + 1, newNo: e.bIndex + 1 });
      else if (e.type === 'delete') lines.push({ t: '-', text: e.leftText, oldNo: e.aIndex + 1, newNo: null });
      else lines.push({ t: '+', text: e.rightText, oldNo: null, newNo: e.bIndex + 1 });
    });
    var changed = [];
    lines.forEach(function (l, i) { if (l.t !== ' ') changed.push(i); });
    if (!changed.length) return '';

    var context = 3;
    var ranges = [];
    var start = Math.max(0, changed[0] - context);
    var end = Math.min(lines.length - 1, changed[0] + context);
    for (var i = 1; i < changed.length; i++) {
      var s = Math.max(0, changed[i] - context);
      var e2 = Math.min(lines.length - 1, changed[i] + context);
      if (s <= end + 1) end = Math.max(end, e2);
      else { ranges.push([start, end]); start = s; end = e2; }
    }
    ranges.push([start, end]);

    var out = ['--- original', '+++ changed'];
    ranges.forEach(function (range) {
      var hunk = lines.slice(range[0], range[1] + 1);
      var olds = hunk.filter(function (l) { return l.oldNo != null; });
      var news = hunk.filter(function (l) { return l.newNo != null; });
      var oldStart = olds.length ? olds[0].oldNo : 0;
      var newStart = news.length ? news[0].newNo : 0;
      out.push('@@ -' + oldStart + ',' + olds.length + ' +' + newStart + ',' + news.length + ' @@');
      hunk.forEach(function (l) { out.push(l.t + l.text); });
    });
    return out.join('\n');
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  const tool = {
    id: 'diff',
    label: 'Diff Checker',
    icon: '≠',
    description: 'Compare two texts line by line, with inline word highlights and a unified diff to copy.',

    render: function (container) {
      var opts = { view: 'unified', ignoreWs: false, ignoreCase: false };
      var timer = null;
      var noteTimer = null;
      var lastUnified = '';
      var copyState = 'empty';

      container.innerHTML = ''
        + '<div class="tool-container diff-tool">'
        +   '<div class="tool-header">'
        +     '<div class="tool-title">Diff Checker</div>'
        +     '<div class="tool-desc">Compare two texts. Drop a file on either side.</div>'
        +   '</div>'
        +   '<div class="mode-row">'
        +     '<div class="toggle-group" id="diff-view">'
        +       '<button type="button" data-view="unified" class="active">Unified</button>'
        +       '<button type="button" data-view="split">Split</button>'
        +     '</div>'
        +     '<label class="checkbox-label"><input type="checkbox" id="diff-ignore-ws" /> Ignore whitespace</label>'
        +     '<label class="checkbox-label"><input type="checkbox" id="diff-ignore-case" /> Ignore case</label>'
        +   '</div>'
        +   '<div class="diff-panes">'
        +     '<div class="io-block">'
        +       '<div class="io-label">Original</div>'
        +       '<textarea id="diff-left" class="diff-input" rows="5" placeholder="Paste the original text, or drop a file…" spellcheck="false"></textarea>'
        +     '</div>'
        +     '<div class="io-block">'
        +       '<div class="io-label">Changed</div>'
        +       '<textarea id="diff-right" class="diff-input" rows="5" placeholder="Paste the changed text, or drop a file…" spellcheck="false"></textarea>'
        +     '</div>'
        +   '</div>'
        +   '<div class="diff-stats" id="diff-stats"></div>'
        +   '<div class="diff-view" id="diff-out" aria-live="polite"></div>'
        +   '<div class="action-row">'
        +     '<button type="button" id="diff-swap" title="Swap original and changed">Swap</button>'
        +     '<span class="spacer"></span>'
        +     '<button type="button" id="diff-copy" title="Copy a unified diff">Copy diff</button>'
        +     '<button type="button" id="diff-clear">Clear</button>'
        +   '</div>'
        + '</div>';

      var left = container.querySelector('#diff-left');
      var right = container.querySelector('#diff-right');
      var stats = container.querySelector('#diff-stats');
      var out = container.querySelector('#diff-out');
      var viewGroup = container.querySelector('#diff-view');
      var wsBox = container.querySelector('#diff-ignore-ws');
      var caseBox = container.querySelector('#diff-ignore-case');
      var swapBtn = container.querySelector('#diff-swap');
      var copyBtn = container.querySelector('#diff-copy');
      var clearBtn = container.querySelector('#diff-clear');

      // Panes over PERSIST_LIMIT are not saved (they are empty after a reload).
      // Chrome's local storage is about 10 MB for the whole extension, and two
      // full 5 MB files would fill it and block every other tool's saves.
      function persist() {
        chrome.storage.local.set({
          tool_diff_left: left.value.length > PERSIST_LIMIT ? '' : left.value,
          tool_diff_right: right.value.length > PERSIST_LIMIT ? '' : right.value,
          tool_diff_opts: { view: opts.view, ignoreWs: opts.ignoreWs, ignoreCase: opts.ignoreCase },
        });
      }

      function sideHtml(parts, side, fallback) {
        if (!parts) return esc(fallback);
        var html = '';
        parts.ops.forEach(function (op) {
          if (op.type === 'equal') {
            html += esc(side === 'del' ? parts.at[op.aIndex] : parts.bt[op.bIndex]);
          } else if (op.type === 'delete' && side === 'del') {
            html += '<span class="diff-ch del">' + esc(parts.at[op.aIndex]) + '</span>';
          } else if (op.type === 'insert' && side === 'add') {
            html += '<span class="diff-ch add">' + esc(parts.bt[op.bIndex]) + '</span>';
          }
        });
        return html || esc(fallback);
      }

      function gutter(n) {
        return '<span class="diff-gutter">' + (n == null ? '' : String(n)) + '</span>';
      }

      function paint() {
        if (!container.isConnected) return;
        clearTimeout(noteTimer);
        var result = diffLines(left.value, right.value, opts);
        lastUnified = '';

        if (!left.value && !right.value) {
          copyState = 'empty';
          stats.textContent = '';
          out.innerHTML = '<div class="diff-empty">Paste two versions to see what changed.</div>';
          return;
        }
        if (!result.edits) {
          copyState = 'blocked';
          stats.textContent = '';
          var msg = result.reason === 'lines'
            ? 'Each side is limited to ' + MAX_LINES.toLocaleString() + ' lines.'
            : 'These texts differ too much to highlight here. Try a smaller snippet.';
          out.innerHTML = '<div class="diff-empty">' + msg + '</div>';
          return;
        }

        var added = 0;
        var removed = 0;
        var same = 0;
        result.edits.forEach(function (e) {
          if (e.type === 'insert') added++;
          else if (e.type === 'delete') removed++;
          else same++;
        });

        if (added === 0 && removed === 0) {
          copyState = 'identical';
          stats.innerHTML = '<span class="diff-stat eq">Identical</span>';
          out.innerHTML = '<div class="diff-empty ok">No differences.</div>';
          return;
        }
        copyState = 'diff';

        stats.innerHTML = ''
          + '<span class="diff-stat add">+' + added + '</span>'
          + '<span class="diff-stat del">−' + removed + '</span>'
          + '<span class="diff-stat eq">' + same + ' unchanged</span>';
        lastUnified = unifiedText(result.edits);

        var rows = [];
        var edits = result.edits;
        var i = 0;
        while (i < edits.length) {
          if (edits[i].type === 'equal') { rows.push(edits[i]); i++; continue; }
          var j = i;
          while (j < edits.length && edits[j].type !== 'equal') j++;
          var run = edits.slice(i, j);
          var dels = run.filter(function (e) { return e.type === 'delete'; });
          var adds = run.filter(function (e) { return e.type === 'insert'; });
          var pairCount = Math.min(dels.length, adds.length);
          // Pair substitutions (including 1 deleted line replaced by a few
          // inserted lines) so the overlapping lines get word highlights.
          var balanced = pairCount > 0 && pairCount <= 40
            && Math.max(dels.length, adds.length) <= pairCount * 3;
          if (balanced) {
            for (var k = 0; k < pairCount; k++) {
              rows.push({
                type: 'change',
                leftText: dels[k].leftText,
                rightText: adds[k].rightText,
                aIndex: dels[k].aIndex,
                bIndex: adds[k].bIndex,
                parts: wordOps(dels[k].leftText, adds[k].rightText, opts),
              });
            }
            dels.slice(pairCount).forEach(function (e) { rows.push(e); });
            adds.slice(pairCount).forEach(function (e) { rows.push(e); });
          } else {
            run.forEach(function (e) { rows.push(e); });
          }
          i = j;
        }

        var html = '';
        if (opts.view === 'split') {
          html += '<div class="diff-split-head"><span>Original</span><span>Changed</span></div>';
          rows.forEach(function (row) {
            var leftCell = '';
            var rightCell = '';
            if (row.type === 'equal') {
              leftCell = '<div class="diff-cell">' + gutter(row.aIndex + 1) + '<span class="diff-text">' + esc(row.leftText) + '</span></div>';
              rightCell = '<div class="diff-cell">' + gutter(row.bIndex + 1) + '<span class="diff-text">' + esc(row.rightText) + '</span></div>';
            } else if (row.type === 'delete') {
              leftCell = '<div class="diff-cell del">' + gutter(row.aIndex + 1) + '<span class="diff-text">' + esc(row.leftText) + '</span></div>';
              rightCell = '<div class="diff-cell empty"></div>';
            } else if (row.type === 'insert') {
              leftCell = '<div class="diff-cell empty"></div>';
              rightCell = '<div class="diff-cell add">' + gutter(row.bIndex + 1) + '<span class="diff-text">' + esc(row.rightText) + '</span></div>';
            } else {
              leftCell = '<div class="diff-cell del">' + gutter(row.aIndex + 1) + '<span class="diff-text">' + sideHtml(row.parts, 'del', row.leftText) + '</span></div>';
              rightCell = '<div class="diff-cell add">' + gutter(row.bIndex + 1) + '<span class="diff-text">' + sideHtml(row.parts, 'add', row.rightText) + '</span></div>';
            }
            html += '<div class="diff-split-row">' + leftCell + rightCell + '</div>';
          });
        } else {
          rows.forEach(function (row) {
            if (row.type === 'equal') {
              html += '<div class="diff-line">' + gutter(row.bIndex + 1) + '<span class="diff-sign"> </span><span class="diff-text">' + esc(row.leftText) + '</span></div>';
            } else if (row.type === 'delete') {
              html += '<div class="diff-line del">' + gutter(row.aIndex + 1) + '<span class="diff-sign">-</span><span class="diff-text">' + esc(row.leftText) + '</span></div>';
            } else if (row.type === 'insert') {
              html += '<div class="diff-line add">' + gutter(row.bIndex + 1) + '<span class="diff-sign">+</span><span class="diff-text">' + esc(row.rightText) + '</span></div>';
            } else {
              html += '<div class="diff-line del">' + gutter(row.aIndex + 1) + '<span class="diff-sign">-</span><span class="diff-text">' + sideHtml(row.parts, 'del', row.leftText) + '</span></div>';
              html += '<div class="diff-line add">' + gutter(row.bIndex + 1) + '<span class="diff-sign">+</span><span class="diff-text">' + sideHtml(row.parts, 'add', row.rightText) + '</span></div>';
            }
          });
        }
        out.innerHTML = html;
      }

      function schedule() {
        clearTimeout(timer);
        timer = setTimeout(function () {
          persist();
          paint();
        }, 80);
      }

      function setView(view) {
        opts.view = view;
        viewGroup.querySelectorAll('button').forEach(function (b) {
          b.classList.toggle('active', b.dataset.view === view);
        });
      }

      function attachDrop(textarea) {
        textarea.addEventListener('dragenter', function (e) { e.preventDefault(); textarea.classList.add('drop-active'); });
        textarea.addEventListener('dragover', function (e) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
        textarea.addEventListener('dragleave', function (e) { e.preventDefault(); textarea.classList.remove('drop-active'); });
        textarea.addEventListener('drop', function (e) {
          e.preventDefault();
          textarea.classList.remove('drop-active');
          var file = e.dataTransfer.files && e.dataTransfer.files[0];
          if (!file) return;
          if (file.size > MAX_FILE) {
            stats.textContent = 'File too large (max 5 MB).';
            return;
          }
          var reader = new FileReader();
          reader.onload = function () {
            var text = String(reader.result || '');
            if (text.indexOf('\0') !== -1) {
              stats.textContent = 'Binary files are not compared.';
              return;
            }
            textarea.value = text;
            schedule();
          };
          reader.readAsText(file);
        });
      }

      left.addEventListener('input', schedule);
      right.addEventListener('input', schedule);
      attachDrop(left);
      attachDrop(right);

      viewGroup.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-view]');
        if (!btn) return;
        setView(btn.dataset.view);
        persist();
        paint();
      });
      wsBox.addEventListener('change', function () { opts.ignoreWs = wsBox.checked; persist(); paint(); });
      caseBox.addEventListener('change', function () { opts.ignoreCase = caseBox.checked; persist(); paint(); });

      swapBtn.addEventListener('click', function () {
        var tmp = left.value;
        left.value = right.value;
        right.value = tmp;
        persist();
        paint();
      });

      copyBtn.addEventListener('click', function () {
        if (copyState !== 'diff' || !lastUnified) {
          copyBtn.textContent = copyState === 'identical' ? 'No changes' : 'Nothing to copy';
          setTimeout(function () { copyBtn.textContent = 'Copy diff'; }, 1500);
          return;
        }
        navigator.clipboard.writeText(lastUnified).then(function () {
          copyBtn.textContent = 'Copied ✓';
          copyBtn.classList.add('success');
          setTimeout(function () { copyBtn.textContent = 'Copy diff'; copyBtn.classList.remove('success'); }, 1500);
        });
      });

      clearBtn.addEventListener('click', function () {
        left.value = '';
        right.value = '';
        chrome.storage.local.remove(['tool_diff_left', 'tool_diff_right']);
        paint();
      });

      chrome.storage.local.get(['tool_diff_left', 'tool_diff_right', 'tool_diff_opts'], function (d) {
        if (!container.isConnected) return;
        if (typeof d.tool_diff_left === 'string') left.value = d.tool_diff_left;
        if (typeof d.tool_diff_right === 'string') right.value = d.tool_diff_right;
        var saved = d.tool_diff_opts || {};
        if (saved.view === 'split' || saved.view === 'unified') setView(saved.view);
        opts.ignoreWs = !!saved.ignoreWs;
        opts.ignoreCase = !!saved.ignoreCase;
        wsBox.checked = opts.ignoreWs;
        caseBox.checked = opts.ignoreCase;
        paint();
      });
    }
  };

  if (typeof window !== 'undefined') window.ToolDiff = tool;

  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = { splitLines: splitLines, diffLines: diffLines, unifiedText: unifiedText };
  }
})();
