/* Games — a quick break tool. Snake (canvas) and 2048 (grid), both keyboard
   driven, with high scores saved in chrome.storage.local. Game loops and
   keydown listeners self-teardown when the tool is navigated away (a watchdog
   checks document.contains on an interval), since render() has no teardown
   hook. Does not use a `*-input` textarea, so the shell does not attach
   history/share/file-drop. */
window.ToolGames = {
  id: 'games',
  label: 'Games',
  icon: '🎮',
  description: 'Take a break — Snake, 2048, chess (built-in or Stockfish), and puzzles. Scores save locally.',

  render(container) {
    let cleanup = null;     // teardown for the currently-mounted game
    let watchdog = null;    // detects navigation away and tears everything down

    container.innerHTML = `
      <div class="tool-container">
        <div class="tool-header">
          <div class="tool-title">Games</div>
          <div class="tool-desc">A quick break between tasks. Scores save locally.</div>
        </div>
        <div class="action-row" id="game-picker">
          <button data-game="snake" type="button" class="active">🐍 Snake</button>
          <button data-game="g2048" type="button">🔢 2048</button>
          <button data-game="memory" type="button">🧠 Memory</button>
          <button data-game="simon" type="button">🎵 Simon</button>
          <button data-game="slide" type="button">🧩 Slide</button>
          <button data-game="lights" type="button">💡 Lights Out</button>
          <button data-game="ttt" type="button">⭕ Tic-Tac-Toe</button>
          <button data-game="chess" type="button">♟️ Chess</button>
        </div>
        <div id="game-stage" class="game-stage" tabindex="0"></div>
      </div>`;

    const picker = container.querySelector('#game-picker');
    const stage  = container.querySelector('#game-stage');

    function teardownGame() {
      if (cleanup) { try { cleanup(); } catch (_) {} cleanup = null; }
      stage.innerHTML = '';
    }

    const GAMES = {
      snake: mountSnake, g2048: mount2048, memory: mountMemory,
      simon: mountSimon, slide: mountSlide, lights: mountLights, ttt: mountTicTacToe,
      chess: mountChess,
    };

    function mount(game) {
      if (!GAMES[game]) game = 'snake';
      teardownGame();
      picker.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.game === game));
      cleanup = GAMES[game](stage);
      chrome.storage.local.set({ game_last: game });
      stage.focus();
    }

    picker.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-game]');
      if (btn) mount(btn.dataset.game);
    });

    // Watchdog: when the tool is unmounted, navigate() clears #content; detect
    // that and tear down the active game's loop + listeners.
    watchdog = setInterval(() => {
      if (!document.contains(stage)) {
        clearInterval(watchdog);
        teardownGame();
      }
    }, 1000);

    chrome.storage.local.get('game_last', (d) => {
      mount(d.game_last || 'snake');
    });

    // ─────────────────────────────────────────────────────────────────────
    // SNAKE
    // ─────────────────────────────────────────────────────────────────────
    function mountSnake(root) {
      const COLS = 17, ROWS = 17, CELL = 16;
      const W = COLS * CELL, H = ROWS * CELL;

      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score">Score: <strong id="snake-score">0</strong></span>
          <span class="game-best">Best: <strong id="snake-best">0</strong></span>
          <span class="spacer"></span>
          <button id="snake-pause" type="button" class="game-btn">Pause</button>
          <button id="snake-restart" type="button" class="game-btn">Restart</button>
        </div>
        <div class="game-canvas-wrap">
          <canvas id="snake-canvas" width="${W}" height="${H}"></canvas>
          <div id="snake-overlay" class="game-overlay" hidden></div>
        </div>
        <div class="game-help">Arrow keys / WASD to move · Space to pause</div>`;

      const canvas  = root.querySelector('#snake-canvas');
      const ctx     = canvas.getContext('2d');
      // The game is drawn on a COLS x ROWS grid of CELL-sized units (W x H).
      // The canvas bitmap is resized to the pixels it takes on screen, and
      // everything is scaled up to match, so edges stay sharp at any panel size
      // and on high-DPI screens. (A fixed 272px bitmap stretched to ~640px looks soft.)
      let scale = 1;
      let resizeObs = null;
      function fitCanvas() {
        const dpr = window.devicePixelRatio || 1;
        const px = Math.round(canvas.clientWidth * dpr);
        if (px < 1) return;
        if (canvas.width !== px) { canvas.width = px; canvas.height = px; }
        scale = px / W;
        if (snake) draw();
      }
      const scoreEl = root.querySelector('#snake-score');
      const bestEl  = root.querySelector('#snake-best');
      const overlay = root.querySelector('#snake-overlay');
      const pauseBtn= root.querySelector('#snake-pause');
      const restart = root.querySelector('#snake-restart');

      let snake, dir, nextDir, food, score, best = 0, speed, timer = null, state;
      // state: 'running' | 'paused' | 'over'

      function css(varName, fallback) {
        const v = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
        return v || fallback;
      }

      function reset() {
        snake = [{ x: 8, y: 8 }, { x: 7, y: 8 }, { x: 6, y: 8 }];
        dir = { x: 1, y: 0 };
        nextDir = { x: 1, y: 0 };
        score = 0;
        speed = 130;
        placeFood();
        state = 'running';
        scoreEl.textContent = '0';
        overlay.hidden = true;
        pauseBtn.textContent = 'Pause';
        startLoop();
        draw();
      }

      function placeFood() {
        do {
          food = { x: (Math.random() * COLS) | 0, y: (Math.random() * ROWS) | 0 };
        } while (snake.some(s => s.x === food.x && s.y === food.y));
      }

      function startLoop() {
        clearInterval(timer);
        timer = setInterval(step, speed);
      }

      function step() {
        if (state !== 'running') return;
        dir = nextDir;
        const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
        // wall or self collision → game over
        if (head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS ||
            snake.some(s => s.x === head.x && s.y === head.y)) {
          gameOver();
          return;
        }
        snake.unshift(head);
        if (head.x === food.x && head.y === food.y) {
          score++;
          scoreEl.textContent = String(score);
          if (score > best) { best = score; bestEl.textContent = String(best); saveBest(); }
          if (speed > 60 && score % 4 === 0) { speed -= 6; startLoop(); }
          placeFood();
        } else {
          snake.pop();
        }
        draw();
      }

      function draw() {
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        // dark board for strong contrast with the snake/food
        ctx.fillStyle = css('--bg', '#0f0d22');
        ctx.fillRect(0, 0, W, H);
        // food — amber, pops against violet/cyan
        ctx.fillStyle = css('--warning', '#ffc56b');
        roundCell(food.x, food.y);
        // snake — bright cyan head, violet body
        const head = css('--accent-2', '#22d3ee');
        const body = css('--accent', '#7c5cff');
        snake.forEach((s, i) => {
          ctx.fillStyle = i === 0 ? head : body;
          roundCell(s.x, s.y);
        });
      }
      function roundCell(cx, cy) {
        const pad = 1, r = 3, x = cx * CELL + pad, y = cy * CELL + pad, s = CELL - pad * 2;
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + s, y, x + s, y + s, r);
        ctx.arcTo(x + s, y + s, x, y + s, r);
        ctx.arcTo(x, y + s, x, y, r);
        ctx.arcTo(x, y, x + s, y, r);
        ctx.closePath();
        ctx.fill();
      }

      function gameOver() {
        state = 'over';
        clearInterval(timer);
        overlay.hidden = false;
        overlay.innerHTML = `<div class="game-over-title">Game over</div>
          <div class="game-over-sub">Score ${score}${score >= best ? ' · new best!' : ''}</div>
          <button id="snake-again" type="button" class="game-btn primary">Play again</button>`;
        overlay.querySelector('#snake-again').addEventListener('click', reset);
      }

      function togglePause() {
        if (state === 'over') return;
        if (state === 'running') { state = 'paused'; pauseBtn.textContent = 'Resume'; }
        else { state = 'running'; pauseBtn.textContent = 'Pause'; }
      }

      function setDir(nx, ny) {
        // disallow reversing directly
        if (snake.length > 1 && nx === -dir.x && ny === -dir.y) return;
        nextDir = { x: nx, y: ny };
      }

      function onKey(e) {
        const k = e.key.toLowerCase();
        let handled = true;
        if (k === 'arrowup' || k === 'w') setDir(0, -1);
        else if (k === 'arrowdown' || k === 's') setDir(0, 1);
        else if (k === 'arrowleft' || k === 'a') setDir(-1, 0);
        else if (k === 'arrowright' || k === 'd') setDir(1, 0);
        else if (k === ' ') togglePause();
        else handled = false;
        if (handled) e.preventDefault();
      }

      function saveBest() { chrome.storage.local.set({ game_snake_high: best }); }

      document.addEventListener('keydown', onKey);
      pauseBtn.addEventListener('click', () => { togglePause(); stage.focus(); });
      restart.addEventListener('click', () => { reset(); stage.focus(); });

      chrome.storage.local.get('game_snake_high', (d) => {
        best = Number(d.game_snake_high) || 0;
        bestEl.textContent = String(best);
      });

      reset();
      fitCanvas();
      if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(fitCanvas);
        resizeObs.observe(canvas);
      }

      return function teardown() {
        clearInterval(timer);
        if (resizeObs) resizeObs.disconnect();
        document.removeEventListener('keydown', onKey);
      };
    }

    // ─────────────────────────────────────────────────────────────────────
    // 2048
    // ─────────────────────────────────────────────────────────────────────
    function mount2048(root) {
      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score">Score: <strong id="g2048-score">0</strong></span>
          <span class="game-best">Best: <strong id="g2048-best">0</strong></span>
          <span class="spacer"></span>
          <button id="g2048-restart" type="button" class="game-btn">New game</button>
        </div>
        <div class="g2048-board" id="g2048-board"></div>
        <div id="g2048-msg" class="g2048-msg" hidden></div>
        <div class="game-help">Arrow keys / WASD to merge tiles · join to reach 2048</div>`;

      const boardEl = root.querySelector('#g2048-board');
      const scoreEl = root.querySelector('#g2048-score');
      const bestEl  = root.querySelector('#g2048-best');
      const msgEl   = root.querySelector('#g2048-msg');
      const restart = root.querySelector('#g2048-restart');

      let board, score, best = 0, won;

      // build 16 tile cells once
      const cells = [];
      for (let i = 0; i < 16; i++) {
        const c = document.createElement('div');
        c.className = 'g2048-tile';
        boardEl.appendChild(c);
        cells.push(c);
      }

      function reset() {
        board = new Array(16).fill(0);
        score = 0; won = false;
        msgEl.hidden = true;
        spawn(); spawn();
        render();
      }

      function emptyIdx() {
        const e = [];
        for (let i = 0; i < 16; i++) if (board[i] === 0) e.push(i);
        return e;
      }
      function spawn() {
        const e = emptyIdx();
        if (!e.length) return;
        board[e[(Math.random() * e.length) | 0]] = Math.random() < 0.9 ? 2 : 4;
      }

      function render() {
        scoreEl.textContent = String(score);
        bestEl.textContent = String(best);
        for (let i = 0; i < 16; i++) {
          const v = board[i];
          const cell = cells[i];
          cell.textContent = v ? String(v) : '';
          cell.className = 'g2048-tile' + (v ? ' v' + (v > 2048 ? 'big' : v) : '');
        }
      }

      function move(dir) {
        let moved = false, gained = 0;
        const get = (r, c) => board[r * 4 + c];
        const set = (r, c, v) => { board[r * 4 + c] = v; };
        function lineCells(i) {
          const out = [];
          if (dir === 'left')  for (let c = 0; c < 4; c++) out.push([i, c]);
          if (dir === 'right') for (let c = 3; c >= 0; c--) out.push([i, c]);
          if (dir === 'up')    for (let r = 0; r < 4; r++) out.push([r, i]);
          if (dir === 'down')  for (let r = 3; r >= 0; r--) out.push([r, i]);
          return out;
        }
        for (let i = 0; i < 4; i++) {
          const lc = lineCells(i);
          const vals = lc.map(([r, c]) => get(r, c)).filter(v => v !== 0);
          const merged = [];
          for (let j = 0; j < vals.length; j++) {
            if (j < vals.length - 1 && vals[j] === vals[j + 1]) {
              const m = vals[j] * 2; merged.push(m); gained += m;
              if (m === 2048) won = true;
              j++;
            } else merged.push(vals[j]);
          }
          while (merged.length < 4) merged.push(0);
          lc.forEach(([r, c], k) => {
            if (get(r, c) !== merged[k]) moved = true;
            set(r, c, merged[k]);
          });
        }
        if (moved) {
          score += gained;
          if (score > best) { best = score; chrome.storage.local.set({ game_2048_high: best }); }
          spawn();
          render();
          if (won) { showMsg('You made 2048! 🎉 Keep going.'); won = false; }
          else if (isOver()) showMsg('No moves left — game over.');
        }
      }

      function isOver() {
        if (emptyIdx().length) return false;
        for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
          const v = board[r * 4 + c];
          if (c < 3 && v === board[r * 4 + c + 1]) return false;
          if (r < 3 && v === board[(r + 1) * 4 + c]) return false;
        }
        return true;
      }

      function showMsg(text) { msgEl.hidden = false; msgEl.textContent = text; }

      function onKey(e) {
        const k = e.key.toLowerCase();
        let dir = null;
        if (k === 'arrowup' || k === 'w') dir = 'up';
        else if (k === 'arrowdown' || k === 's') dir = 'down';
        else if (k === 'arrowleft' || k === 'a') dir = 'left';
        else if (k === 'arrowright' || k === 'd') dir = 'right';
        else if (k === 'r') { reset(); e.preventDefault(); return; }
        if (!dir) return;
        e.preventDefault();
        move(dir);
      }

      document.addEventListener('keydown', onKey);
      restart.addEventListener('click', () => { reset(); stage.focus(); });

      chrome.storage.local.get('game_2048_high', (d) => {
        best = Number(d.game_2048_high) || 0;
        render();
      });

      reset();

      return function teardown() {
        document.removeEventListener('keydown', onKey);
      };
    }

    // ─────────────────────────────────────────────────────────────────────
    // MEMORY (card match)
    // ─────────────────────────────────────────────────────────────────────
    function mountMemory(root) {
      const SYMBOLS = ['🐍', '🎮', '🔢', '🧠', '⚡', '🚀', '🔑', '📦'];
      let deck = [], flipped = [], matched = 0, moves = 0, best = 0, lock = false, flipTimer = null;

      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score">Moves: <strong id="mem-moves">0</strong></span>
          <span class="game-best">Best: <strong id="mem-best">—</strong></span>
          <span class="spacer"></span>
          <button id="mem-restart" type="button" class="game-btn">New game</button>
        </div>
        <div id="mem-grid" class="mem-grid"></div>
        <div id="mem-msg" class="g2048-msg" hidden></div>
        <div class="game-help">Flip two cards at a time to find all matching pairs.</div>`;

      const grid    = root.querySelector('#mem-grid');
      const movesEl = root.querySelector('#mem-moves');
      const bestEl  = root.querySelector('#mem-best');
      const msgEl   = root.querySelector('#mem-msg');
      const restart = root.querySelector('#mem-restart');

      function shuffle(a) {
        for (let i = a.length - 1; i > 0; i--) {
          const j = (Math.random() * (i + 1)) | 0;
          const t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
      }
      function reset() {
        clearTimeout(flipTimer);
        deck = shuffle(SYMBOLS.concat(SYMBOLS));
        flipped = []; matched = 0; moves = 0; lock = false;
        movesEl.textContent = '0';
        msgEl.hidden = true;
        render();
      }
      function render() {
        grid.innerHTML = '';
        deck.forEach((sym, i) => {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'mem-card';
          card.dataset.i = String(i);
          card.addEventListener('click', () => flip(i, card));
          grid.appendChild(card);
        });
      }
      function flip(i, card) {
        if (lock || card.classList.contains('matched') || card.classList.contains('flipped')) return;
        card.classList.add('flipped');
        card.textContent = deck[i];
        flipped.push({ i, card });
        if (flipped.length === 2) {
          moves++; movesEl.textContent = String(moves);
          const a = flipped[0], b = flipped[1];
          if (deck[a.i] === deck[b.i]) {
            a.card.classList.add('matched');
            b.card.classList.add('matched');
            flipped = [];
            if (++matched === SYMBOLS.length) win();
          } else {
            lock = true;
            flipTimer = setTimeout(() => {
              a.card.classList.remove('flipped'); a.card.textContent = '';
              b.card.classList.remove('flipped'); b.card.textContent = '';
              flipped = []; lock = false;
            }, 800);
          }
        }
      }
      function win() {
        if (!best || moves < best) {
          best = moves;
          chrome.storage.local.set({ game_memory_best: best });
          bestEl.textContent = String(best);
        }
        msgEl.hidden = false;
        msgEl.textContent = `Solved in ${moves} moves! 🎉`;
      }

      restart.addEventListener('click', () => { reset(); stage.focus(); });
      chrome.storage.local.get('game_memory_best', (d) => {
        best = Number(d.game_memory_best) || 0;
        bestEl.textContent = best ? String(best) : '—';
      });
      reset();

      return function teardown() { clearTimeout(flipTimer); };
    }

    // ─────────────────────────────────────────────────────────────────────
    // SIMON (repeat the growing color sequence)
    // ─────────────────────────────────────────────────────────────────────
    function mountSimon(root) {
      const PADS = ['g', 'r', 'y', 'b'];
      let seq = [], step = 0, round = 0, best = 0, accepting = false, timers = [];

      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score">Round: <strong id="sim-round">0</strong></span>
          <span class="game-best">Best: <strong id="sim-best">0</strong></span>
          <span class="spacer"></span>
          <button id="sim-start" type="button" class="game-btn primary">Start</button>
        </div>
        <div id="sim-board" class="sim-board">
          <button class="sim-pad g" data-pad="g" type="button" aria-label="green"></button>
          <button class="sim-pad r" data-pad="r" type="button" aria-label="red"></button>
          <button class="sim-pad y" data-pad="y" type="button" aria-label="yellow"></button>
          <button class="sim-pad b" data-pad="b" type="button" aria-label="blue"></button>
        </div>
        <div id="sim-msg" class="g2048-msg">Press Start, then repeat the pattern.</div>
        <div class="game-help">Watch the sequence light up, then click the pads in the same order.</div>`;

      const roundEl = root.querySelector('#sim-round');
      const bestEl  = root.querySelector('#sim-best');
      const startBtn= root.querySelector('#sim-start');
      const msgEl   = root.querySelector('#sim-msg');
      const pads = {};
      root.querySelectorAll('.sim-pad').forEach(p => { pads[p.dataset.pad] = p; });

      function clearTimers() { timers.forEach(clearTimeout); timers = []; }
      function flash(pad) {
        const el = pads[pad];
        el.classList.add('lit');
        timers.push(setTimeout(() => el.classList.remove('lit'), 320));
      }
      function playSeq() {
        accepting = false;
        seq.forEach((p, idx) => {
          timers.push(setTimeout(() => {
            flash(p);
            if (idx === seq.length - 1) {
              timers.push(setTimeout(() => { accepting = true; msgEl.textContent = 'Your turn…'; }, 420));
            }
          }, 620 * (idx + 1)));
        });
      }
      function next() {
        accepting = false; step = 0; round++;
        roundEl.textContent = String(round);
        seq.push(PADS[(Math.random() * 4) | 0]);
        msgEl.textContent = 'Watch…';
        timers.push(setTimeout(playSeq, 500));
      }
      function start() { clearTimers(); seq = []; round = 0; step = 0; next(); }
      function press(pad) {
        if (!accepting) return;
        flash(pad);
        if (pad === seq[step]) {
          step++;
          if (step === seq.length) {
            accepting = false;
            if (round > best) { best = round; chrome.storage.local.set({ game_simon_best: best }); bestEl.textContent = String(best); }
            msgEl.textContent = 'Nice! Next round…';
            timers.push(setTimeout(next, 700));
          }
        } else {
          accepting = false;
          msgEl.textContent = `Wrong! You reached round ${round}. Press Start to retry.`;
        }
      }

      root.querySelectorAll('.sim-pad').forEach(p => p.addEventListener('click', () => press(p.dataset.pad)));
      startBtn.addEventListener('click', () => { start(); stage.focus(); });
      chrome.storage.local.get('game_simon_best', (d) => { best = Number(d.game_simon_best) || 0; bestEl.textContent = String(best); });

      return function teardown() { clearTimers(); };
    }

    // ─────────────────────────────────────────────────────────────────────
    // SLIDING PUZZLE (3×3, arrange 1–8)
    // ─────────────────────────────────────────────────────────────────────
    function mountSlide(root) {
      const N = 3, SIZE = N * N;
      let tiles = [], blank = SIZE - 1, moves = 0, best = 0;

      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score">Moves: <strong id="slide-moves">0</strong></span>
          <span class="game-best">Best: <strong id="slide-best">—</strong></span>
          <span class="spacer"></span>
          <button id="slide-shuffle" type="button" class="game-btn">Shuffle</button>
        </div>
        <div id="slide-grid" class="slide-grid"></div>
        <div id="slide-msg" class="g2048-msg" hidden></div>
        <div class="game-help">Click a tile next to the gap to slide it. Order the tiles 1–8.</div>`;

      const grid    = root.querySelector('#slide-grid');
      const movesEl = root.querySelector('#slide-moves');
      const bestEl  = root.querySelector('#slide-best');
      const msgEl   = root.querySelector('#slide-msg');
      const shuffleBtn = root.querySelector('#slide-shuffle');

      function neighbors(i) {
        const r = (i / N) | 0, c = i % N, out = [];
        if (r > 0) out.push(i - N);
        if (r < N - 1) out.push(i + N);
        if (c > 0) out.push(i - 1);
        if (c < N - 1) out.push(i + 1);
        return out;
      }
      function solved() { for (let i = 0; i < SIZE - 1; i++) if (tiles[i] !== i + 1) return false; return true; }
      function render() {
        grid.innerHTML = '';
        tiles.forEach((v, i) => {
          const c = document.createElement('button');
          c.type = 'button';
          c.className = 'slide-tile' + (v === 0 ? ' blank' : '');
          c.textContent = v === 0 ? '' : String(v);
          if (v !== 0) c.addEventListener('click', () => move(i));
          grid.appendChild(c);
        });
      }
      function move(i) {
        if (neighbors(i).indexOf(blank) === -1) return;
        tiles[blank] = tiles[i]; tiles[i] = 0; blank = i;
        moves++; movesEl.textContent = String(moves);
        render();
        if (solved()) win();
      }
      function shuffle() {
        tiles = [];
        for (let i = 1; i < SIZE; i++) tiles.push(i);
        tiles.push(0);
        blank = SIZE - 1;
        let prev = -1;
        for (let k = 0; k < 200; k++) {
          const ns = neighbors(blank).filter(n => n !== prev);
          const pick = ns[(Math.random() * ns.length) | 0];
          tiles[blank] = tiles[pick]; tiles[pick] = 0; prev = blank; blank = pick;
        }
        moves = 0; movesEl.textContent = '0'; msgEl.hidden = true;
        render();
        if (solved()) shuffle();   // re-shuffle on the rare solved deal
      }
      function win() {
        msgEl.hidden = false;
        msgEl.textContent = `Solved in ${moves} moves! 🎉`;
        if (!best || moves < best) { best = moves; chrome.storage.local.set({ game_slide_best: best }); bestEl.textContent = String(best); }
      }

      shuffleBtn.addEventListener('click', () => { shuffle(); stage.focus(); });
      chrome.storage.local.get('game_slide_best', (d) => { best = Number(d.game_slide_best) || 0; bestEl.textContent = best ? String(best) : '—'; });
      shuffle();

      return function teardown() {};
    }

    // ─────────────────────────────────────────────────────────────────────
    // LIGHTS OUT (5×5 — turn every light off)
    // ─────────────────────────────────────────────────────────────────────
    function mountLights(root) {
      const N = 5;
      let cells = [], moves = 0, best = 0;

      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score">Moves: <strong id="lights-moves">0</strong></span>
          <span class="game-best">Best: <strong id="lights-best">—</strong></span>
          <span class="spacer"></span>
          <button id="lights-new" type="button" class="game-btn">New game</button>
        </div>
        <div id="lights-grid" class="lights-grid"></div>
        <div id="lights-msg" class="g2048-msg" hidden></div>
        <div class="game-help">Click a cell to toggle it and its neighbours. Turn them all off.</div>`;

      const grid    = root.querySelector('#lights-grid');
      const movesEl = root.querySelector('#lights-moves');
      const bestEl  = root.querySelector('#lights-best');
      const msgEl   = root.querySelector('#lights-msg');
      const newBtn  = root.querySelector('#lights-new');

      function toggleAt(i) {
        const r = (i / N) | 0, c = i % N;
        cells[i] = !cells[i];
        if (r > 0) cells[i - N] = !cells[i - N];
        if (r < N - 1) cells[i + N] = !cells[i + N];
        if (c > 0) cells[i - 1] = !cells[i - 1];
        if (c < N - 1) cells[i + 1] = !cells[i + 1];
      }
      function render() {
        grid.innerHTML = '';
        cells.forEach((on, i) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'lights-cell' + (on ? ' on' : '');
          b.addEventListener('click', () => click(i));
          grid.appendChild(b);
        });
      }
      function click(i) {
        toggleAt(i);
        moves++; movesEl.textContent = String(moves);
        render();
        if (cells.every(v => !v)) win();
      }
      function newGame() {
        cells = new Array(N * N).fill(false);
        const k = 6 + ((Math.random() * 8) | 0);
        for (let n = 0; n < k; n++) toggleAt((Math.random() * N * N) | 0);
        if (cells.every(v => !v)) toggleAt(0);   // ensure not already solved
        moves = 0; movesEl.textContent = '0'; msgEl.hidden = true;
        render();
      }
      function win() {
        msgEl.hidden = false;
        msgEl.textContent = `All off in ${moves} moves! 🎉`;
        if (!best || moves < best) { best = moves; chrome.storage.local.set({ game_lights_best: best }); bestEl.textContent = String(best); }
      }

      newBtn.addEventListener('click', () => { newGame(); stage.focus(); });
      chrome.storage.local.get('game_lights_best', (d) => { best = Number(d.game_lights_best) || 0; bestEl.textContent = best ? String(best) : '—'; });
      newGame();

      return function teardown() {};
    }

    // ─────────────────────────────────────────────────────────────────────
    // TIC-TAC-TOE (vs a simple AI)
    // ─────────────────────────────────────────────────────────────────────
    function mountTicTacToe(root) {
      const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
      let board, over, wld = { w: 0, l: 0, d: 0 }, aiTimer = null;

      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score">You <strong id="ttt-w">0</strong> · AI <strong id="ttt-l">0</strong> · Draw <strong id="ttt-d">0</strong></span>
          <span class="spacer"></span>
          <button id="ttt-restart" type="button" class="game-btn">New game</button>
        </div>
        <div id="ttt-grid" class="ttt-grid"></div>
        <div id="ttt-msg" class="g2048-msg">You are X — your move.</div>
        <div class="game-help">Click a square to place your X.</div>`;

      const grid    = root.querySelector('#ttt-grid');
      const msgEl   = root.querySelector('#ttt-msg');
      const restart = root.querySelector('#ttt-restart');
      const wEl = root.querySelector('#ttt-w'), lEl = root.querySelector('#ttt-l'), dEl = root.querySelector('#ttt-d');

      function winner(b) {
        for (let k = 0; k < LINES.length; k++) {
          const [a, c, d] = LINES[k];
          if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a];
        }
        return null;
      }
      function empties(b) { const e = []; for (let i = 0; i < 9; i++) if (!b[i]) e.push(i); return e; }

      function reset() {
        clearTimeout(aiTimer);
        board = new Array(9).fill('');
        over = false;
        msgEl.textContent = 'You are X — your move.';
        render();
      }
      function render() {
        grid.innerHTML = '';
        board.forEach((v, i) => {
          const cell = document.createElement('button');
          cell.type = 'button';
          cell.className = 'ttt-cell' + (v ? ' ' + v.toLowerCase() : '');
          cell.textContent = v;
          cell.disabled = over || !!v;
          cell.addEventListener('click', () => play(i));
          grid.appendChild(cell);
        });
      }
      function play(i) {
        if (over || board[i]) return;
        board[i] = 'X';
        render();
        if (finish()) return;
        aiTimer = setTimeout(aiMove, 280);
      }
      function aiMove() {
        if (over) return;
        const i = bestMove();
        if (i != null) board[i] = 'O';
        render();
        finish();
      }
      function bestMove() {
        const e = empties(board);
        const findWin = (mark) => {
          for (let k = 0; k < e.length; k++) {
            const copy = board.slice(); copy[e[k]] = mark;
            if (winner(copy) === mark) return e[k];
          }
          return null;
        };
        let m = findWin('O'); if (m != null) return m;       // win if able
        m = findWin('X'); if (m != null) return m;            // else block
        if (!board[4]) return 4;                              // else take centre
        const corners = [0, 2, 6, 8].filter(i => !board[i]);
        if (corners.length) return corners[(Math.random() * corners.length) | 0];
        return e.length ? e[(Math.random() * e.length) | 0] : null;
      }
      function finish() {
        const w = winner(board);
        if (w === 'X') { over = true; wld.w++; msgEl.textContent = 'You win! 🎉'; done(); return true; }
        if (w === 'O') { over = true; wld.l++; msgEl.textContent = 'AI wins — try again.'; done(); return true; }
        if (empties(board).length === 0) { over = true; wld.d++; msgEl.textContent = "It's a draw."; done(); return true; }
        msgEl.textContent = 'Your move.';
        return false;
      }
      function done() {
        wEl.textContent = String(wld.w); lEl.textContent = String(wld.l); dEl.textContent = String(wld.d);
        chrome.storage.local.set({ game_ttt_wld: wld });
        render();
      }

      restart.addEventListener('click', () => { reset(); stage.focus(); });
      chrome.storage.local.get('game_ttt_wld', (d) => {
        if (d.game_ttt_wld) wld = Object.assign({ w: 0, l: 0, d: 0 }, d.game_ttt_wld);
        wEl.textContent = String(wld.w); lEl.textContent = String(wld.l); dEl.textContent = String(wld.d);
      });
      reset();

      return function teardown() { clearTimeout(aiTimer); };
    }

    // ─────────────────────────────────────────────────────────────────────
    // CHESS (1 or 2 players; you can play White or Black; built-in or Stockfish engine)
    // ─────────────────────────────────────────────────────────────────────
    function createChessEngine() {
      const KNIGHT = [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]];
      const KINGD = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
      const BISHOP = [[1,1],[1,-1],[-1,1],[-1,-1]];
      const ROOK = [[1,0],[-1,0],[0,1],[0,-1]];
      const MAT = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };
      const PAWN = [
        0, 0, 0, 0, 0, 0, 0, 0,
        5, 10, 10, -20, -20, 10, 10, 5,
        5, -5, -10, 0, 0, -10, -5, 5,
        0, 0, 0, 20, 20, 0, 0, 0,
        5, 5, 10, 25, 25, 10, 5, 5,
        10, 10, 20, 30, 30, 20, 10, 10,
        50, 50, 50, 50, 50, 50, 50, 50,
        0, 0, 0, 0, 0, 0, 0, 0,
      ];
      const KK = [
        20, 30, 10, 0, 0, 10, 30, 20,
        -10, -10, -10, -10, -10, -10, -10, -10,
        -20, -20, -20, -20, -20, -20, -20, -20,
        -30, -30, -30, -30, -30, -30, -30, -30,
        -30, -30, -30, -30, -30, -30, -30, -30,
        -30, -30, -30, -30, -30, -30, -30, -30,
        -20, -20, -20, -20, -20, -20, -20, -20,
        -20, -20, -20, -20, -20, -20, -20, -20,
      ];

      function sq(f, r) { return (r << 3) + f; }
      function mirror(i) { return ((7 - (i >> 3)) << 3) + (i & 7); }
      function whitePiece(p) { return p === p.toUpperCase(); }
      function enemy(p, white) { return white ? p === p.toLowerCase() : p === p.toUpperCase(); }

      function findKing(b, turn) {
        const k = turn === 'w' ? 'K' : 'k';
        for (let i = 0; i < 64; i++) if (b[i] === k) return i;
        return -1;
      }

      function attacked(b, target, by) {
        const tf = target & 7;
        const tr = target >> 3;
        const pawnRank = by === 'w' ? tr - 1 : tr + 1;
        if (pawnRank >= 0 && pawnRank < 8) {
          for (let d = 0; d < 2; d++) {
            const f = tf + (d === 0 ? -1 : 1);
            if (f < 0 || f > 7) continue;
            if (b[sq(f, pawnRank)] === (by === 'w' ? 'P' : 'p')) return true;
          }
        }
        for (let n = 0; n < KNIGHT.length; n++) {
          const f = tf + KNIGHT[n][0], r = tr + KNIGHT[n][1];
          if (f < 0 || f > 7 || r < 0 || r > 7) continue;
          if (b[sq(f, r)] === (by === 'w' ? 'N' : 'n')) return true;
        }
        for (let n = 0; n < KINGD.length; n++) {
          const f = tf + KINGD[n][0], r = tr + KINGD[n][1];
          if (f < 0 || f > 7 || r < 0 || r > 7) continue;
          if (b[sq(f, r)] === (by === 'w' ? 'K' : 'k')) return true;
        }
        const rook = by === 'w' ? 'R' : 'r';
        const bishop = by === 'w' ? 'B' : 'b';
        const queen = by === 'w' ? 'Q' : 'q';
        for (let n = 0; n < KINGD.length; n++) {
          const df = KINGD[n][0], dr = KINGD[n][1];
          const kind = df === 0 || dr === 0 ? 'rook' : 'bishop';
          let f = tf + df, r = tr + dr;
          while (f >= 0 && f < 8 && r >= 0 && r < 8) {
            const p = b[sq(f, r)];
            if (p) {
              if (p === queen || (kind === 'rook' && p === rook) || (kind === 'bishop' && p === bishop)) return true;
              break;
            }
            f += df; r += dr;
          }
        }
        return false;
      }

      function push(moves, from, to, piece, captured, extra) {
        moves.push({
          from: from, to: to, piece: piece,
          captured: captured || '',
          epNext: extra && extra.epNext != null ? extra.epNext : -1,
          epCap: extra && extra.epCap != null ? extra.epCap : -1,
          promo: extra && extra.promo ? extra.promo : '',
          castleRook: extra && extra.castleRook ? extra.castleRook : null,
        });
      }

      function pushPawn(moves, from, to, piece, promoRank, captured) {
        if ((to >> 3) === promoRank) {
          const opts = piece === 'P' ? ['Q', 'R', 'B', 'N'] : ['q', 'r', 'b', 'n'];
          for (let i = 0; i < opts.length; i++) push(moves, from, to, piece, captured, { promo: opts[i] });
        } else {
          push(moves, from, to, piece, captured);
        }
      }

      function addStep(moves, b, from, f, r, piece, white) {
        if (f < 0 || f > 7 || r < 0 || r > 7) return;
        const to = sq(f, r);
        if (b[to] && !enemy(b[to], white)) return;
        push(moves, from, to, piece, b[to] || '');
      }

      function addRay(moves, b, from, f, r, df, dr, piece, white) {
        let f2 = f + df, r2 = r + dr;
        while (f2 >= 0 && f2 < 8 && r2 >= 0 && r2 < 8) {
          const to = sq(f2, r2);
          if (!b[to]) push(moves, from, to, piece, '');
          else {
            if (enemy(b[to], white)) push(moves, from, to, piece, b[to]);
            break;
          }
          f2 += df; r2 += dr;
        }
      }

      function pseudo(state) {
        const b = state.b;
        const white = state.turn === 'w';
        const moves = [];
        for (let i = 0; i < 64; i++) {
          const p = b[i];
          if (!p) continue;
          if (white ? !whitePiece(p) : whitePiece(p)) continue;
          const f = i & 7, r = i >> 3;
          const kind = p.toUpperCase();
          if (kind === 'P') {
            const dir = white ? 1 : -1;
            const start = white ? 1 : 6;
            const promo = white ? 7 : 0;
            const fr = r + dir;
            if (fr >= 0 && fr < 8 && !b[sq(f, fr)]) {
              pushPawn(moves, i, sq(f, fr), p, promo, '');
              if (r === start && !b[sq(f, r + dir * 2)]) {
                push(moves, i, sq(f, r + dir * 2), p, '', { epNext: sq(f, fr) });
              }
            }
            for (let d = 0; d < 2; d++) {
              const tf = f + (d === 0 ? -1 : 1);
              if (tf < 0 || tf > 7 || fr < 0 || fr > 7) continue;
              const to = sq(tf, fr);
              if (to === state.ep) push(moves, i, to, p, b[sq(tf, r)], { epCap: sq(tf, r) });
              else if (b[to] && enemy(b[to], white)) pushPawn(moves, i, to, p, promo, b[to]);
            }
          } else if (kind === 'N') {
            for (let n = 0; n < KNIGHT.length; n++) addStep(moves, b, i, f + KNIGHT[n][0], r + KNIGHT[n][1], p, white);
          } else if (kind === 'K') {
            for (let n = 0; n < KINGD.length; n++) addStep(moves, b, i, f + KINGD[n][0], r + KINGD[n][1], p, white);
          } else {
            const dirs = kind === 'B' ? BISHOP : kind === 'R' ? ROOK : KINGD;
            for (let n = 0; n < dirs.length; n++) addRay(moves, b, i, f, r, dirs[n][0], dirs[n][1], p, white);
          }
        }
        return moves;
      }

      function addCastling(state, moves) {
        const b = state.b;
        const white = state.turn === 'w';
        const opp = white ? 'b' : 'w';
        const kingSq = white ? 4 : 60;
        if (b[kingSq] !== (white ? 'K' : 'k')) return;
        if (attacked(b, kingSq, opp)) return;
        const c = state.castle;
        if (white && c.K && !b[5] && !b[6] && b[7] === 'R' && !attacked(b, 5, opp) && !attacked(b, 6, opp)) {
          push(moves, 4, 6, 'K', '', { castleRook: [7, 5] });
        }
        if (white && c.Q && !b[1] && !b[2] && !b[3] && b[0] === 'R' && !attacked(b, 2, opp) && !attacked(b, 3, opp)) {
          push(moves, 4, 2, 'K', '', { castleRook: [0, 3] });
        }
        if (!white && c.k && !b[61] && !b[62] && b[63] === 'r' && !attacked(b, 61, opp) && !attacked(b, 62, opp)) {
          push(moves, 60, 62, 'k', '', { castleRook: [63, 61] });
        }
        if (!white && c.q && !b[57] && !b[58] && !b[59] && b[56] === 'r' && !attacked(b, 58, opp) && !attacked(b, 59, opp)) {
          push(moves, 60, 58, 'k', '', { castleRook: [56, 59] });
        }
      }

      function apply(state, m) {
        const b = state.b;
        const prevCastle = { K: state.castle.K, Q: state.castle.Q, k: state.castle.k, q: state.castle.q };
        const prev = { ep: state.ep, half: state.half, turn: state.turn, castle: prevCastle, captured: b[m.to] };
        b[m.from] = '';
        b[m.to] = m.promo || m.piece;
        if (m.epCap >= 0) b[m.epCap] = '';
        if (m.castleRook) {
          b[m.castleRook[1]] = b[m.castleRook[0]];
          b[m.castleRook[0]] = '';
        }
        state.ep = m.epNext;
        state.turn = state.turn === 'w' ? 'b' : 'w';
        const pawn = m.piece === 'P' || m.piece === 'p';
        state.half = (pawn || m.captured || m.epCap >= 0) ? 0 : state.half + 1;
        const c = state.castle;
        if (m.piece === 'K') { c.K = false; c.Q = false; }
        if (m.piece === 'k') { c.k = false; c.q = false; }
        if (m.from === 0 || m.to === 0) c.Q = false;
        if (m.from === 7 || m.to === 7) c.K = false;
        if (m.from === 56 || m.to === 56) c.q = false;
        if (m.from === 63 || m.to === 63) c.k = false;
        return function undo() {
          b[m.from] = m.piece;
          b[m.to] = prev.captured;
          if (m.epCap >= 0) b[m.epCap] = m.captured;
          if (m.castleRook) {
            b[m.castleRook[0]] = b[m.castleRook[1]];
            b[m.castleRook[1]] = '';
          }
          state.ep = prev.ep;
          state.half = prev.half;
          state.turn = prev.turn;
          state.castle.K = prevCastle.K;
          state.castle.Q = prevCastle.Q;
          state.castle.k = prevCastle.k;
          state.castle.q = prevCastle.q;
        };
      }

      function legal(state) {
        const moves = pseudo(state);
        addCastling(state, moves);
        const out = [];
        const mover = state.turn;
        const opp = mover === 'w' ? 'b' : 'w';
        for (let i = 0; i < moves.length; i++) {
          const undo = apply(state, moves[i]);
          const king = findKing(state.b, mover);
          const bad = king < 0 || attacked(state.b, king, opp);
          undo();
          if (!bad) out.push(moves[i]);
        }
        return out;
      }

      function insufficient(b) {
        let extra = 0;
        let bishops = [];
        for (let i = 0; i < 64; i++) {
          const p = b[i];
          if (!p || p === 'K' || p === 'k') continue;
          const k = p.toUpperCase();
          if (k === 'N' || k === 'B') {
            extra++;
            if (k === 'B') bishops.push(i);
          } else return false;
        }
        if (extra === 0) return true;
        if (extra === 1) return true;
        if (extra === 2 && bishops.length === 2) {
          const color = (i) => ((i >> 3) + (i & 7)) & 1;
          return color(bishops[0]) === color(bishops[1]);
        }
        return false;
      }

      function status(state) {
        const moves = legal(state);
        const opp = state.turn === 'w' ? 'b' : 'w';
        const king = findKing(state.b, state.turn);
        const inCheck = king >= 0 && attacked(state.b, king, opp);
        if (!moves.length) return { kind: inCheck ? 'mate' : 'stalemate', king: king };
        if (state.half >= 100) return { kind: 'fifty', king: -1 };
        if (insufficient(state.b)) return { kind: 'material', king: -1 };
        return { kind: inCheck ? 'check' : 'play', king: inCheck ? king : -1 };
      }

      function evaluate(b) {
        let s = 0;
        for (let i = 0; i < 64; i++) {
          const p = b[i];
          if (!p) continue;
          const w = whitePiece(p);
          const k = p.toUpperCase();
          let v = MAT[k];
          if (k === 'P') v += PAWN[w ? i : mirror(i)];
          else if (k === 'N' || k === 'B') {
            const f = i & 7, r = i >> 3;
            v += (Math.min(f, 7 - f) + Math.min(r, 7 - r)) * 6;
          } else if (k === 'K') v += KK[w ? i : mirror(i)];
          s += w ? v : -v;
        }
        return s;
      }

      function moveScore(m) {
        let s = 0;
        if (m.captured) s += MAT[m.captured.toUpperCase()] * 10;
        if (m.promo) s += MAT[m.promo.toUpperCase()];
        if (m.castleRook) s += 40;
        return s;
      }

      function negamax(state, depth, alpha, beta) {
        if (depth === 0) {
          const e = evaluate(state.b);
          return state.turn === 'w' ? e : -e;
        }
        const moves = legal(state);
        if (!moves.length) {
          const king = findKing(state.b, state.turn);
          const opp = state.turn === 'w' ? 'b' : 'w';
          if (king >= 0 && attacked(state.b, king, opp)) return -100000 - depth;
          return 0;
        }
        moves.sort((a, c) => moveScore(c) - moveScore(a));
        let best = -Infinity;
        for (let i = 0; i < moves.length; i++) {
          const undo = apply(state, moves[i]);
          const score = -negamax(state, depth - 1, -beta, -alpha);
          undo();
          if (score > best) best = score;
          if (score > alpha) alpha = score;
          if (alpha >= beta) break;
        }
        return best;
      }

      function whiteEval(state) {
        const score = negamax(state, 2, -Infinity, Infinity);
        return state.turn === 'w' ? score : -score;
      }

      function aiPick(state) {
        const moves = legal(state);
        if (!moves.length) return null;
        let pieces = 0;
        for (let i = 0; i < 64; i++) if (state.b[i]) pieces++;
        const depth = pieces <= 10 ? 4 : 3;
        moves.sort((a, c) => moveScore(c) - moveScore(a));
        let best = -Infinity;
        const scored = [];
        for (let i = 0; i < moves.length; i++) {
          const undo = apply(state, moves[i]);
          const score = -negamax(state, depth - 1, -Infinity, Infinity);
          undo();
          scored.push({ m: moves[i], score: score });
          if (score > best) best = score;
        }
        const near = scored.filter(s => s.score >= best - 12);
        return near[(Math.random() * near.length) | 0].m;
      }

      function create() {
        const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
        const b = new Array(64).fill('');
        for (let f = 0; f < 8; f++) {
          b[f] = back[f];
          b[8 + f] = 'P';
          b[48 + f] = 'p';
          b[56 + f] = back[f].toLowerCase();
        }
        return { b: b, turn: 'w', castle: { K: true, Q: true, k: true, q: true }, ep: -1, half: 0 };
      }

      function posKey(state) {
        let c = '';
        if (state.castle.K) c += 'K';
        if (state.castle.Q) c += 'Q';
        if (state.castle.k) c += 'k';
        if (state.castle.q) c += 'q';
        return state.b.map(p => p || '.').join('') + ' ' + state.turn + ' ' + c + ' ' + state.ep;
      }

      function toFen(state) {
        const files = 'abcdefgh';
        const rows = [];
        for (let r = 7; r >= 0; r--) {
          let row = '', empty = 0;
          for (let f = 0; f < 8; f++) {
            const p = state.b[(r << 3) + f];
            if (!p) empty++;
            else {
              if (empty) { row += empty; empty = 0; }
              row += p;
            }
          }
          if (empty) row += empty;
          rows.push(row);
        }
        let castle = (state.castle.K ? 'K' : '') + (state.castle.Q ? 'Q' : '') + (state.castle.k ? 'k' : '') + (state.castle.q ? 'q' : '');
        if (!castle) castle = '-';
        const ep = state.ep < 0 ? '-' : files[state.ep & 7] + ((state.ep >> 3) + 1);
        return rows.join('/') + ' ' + state.turn + ' ' + castle + ' ' + ep + ' ' + state.half + ' 1';
      }

      return { create: create, legal: legal, apply: apply, status: status, aiPick: aiPick, posKey: posKey, toFen: toFen, whiteEval: whiteEval };
    }
    /* CHESS_ENGINE_END */

    function mountChess(root) {
      // Filled silhouettes for both sides. Colour and stroke live in CSS,
      // so white stays readable on the light squares.
      const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟', k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
      const FILES = 'abcdefgh';
      const engine = createChessEngine();
      // Stockfish's UCI_Elo option accepts 1320–3190. Below that, moves are
      // mixed with a random legal move. 3200 turns the limit off (full strength).
      const ELO_MIN = 100, ELO_MAX = 3200, ELO_NATIVE_MIN = 1320, ELO_NATIVE_MAX = 3190;
      let state, hist, keys, selected, lastFrom, lastTo, checkSq, over, busy, promo, result;
      let wld1 = { w: 0, l: 0, d: 0 };
      let wld2 = { w: 0, l: 0, d: 0 };
      let players = 1;
      let human = 'w';
      let engineMode = 'builtin';
      let elo = 1500;
      let aiTimer = null;
      let searchGen = 0;
      let sfWorker = null;
      let sfReady = null;
      let sfWaiter = null;
      let ignoreBest = 0;

      root.innerHTML = `
        <div class="game-bar">
          <span class="game-score"><span id="ch-w-label">You</span> <strong id="ch-w">0</strong> · <span id="ch-l-label">Engine</span> <strong id="ch-l">0</strong> · Draw <strong id="ch-d">0</strong></span>
          <span class="spacer"></span>
          <button id="ch-undo" type="button" class="game-btn">Undo</button>
          <button id="ch-new" type="button" class="game-btn">New game</button>
        </div>
        <div class="chess-settings">
          <div class="toggle-group" id="ch-players">
            <button type="button" data-players="1" class="active">1 player</button>
            <button type="button" data-players="2">2 players</button>
          </div>
          <div class="toggle-group" id="ch-color">
            <button type="button" data-color="w" class="active">White</button>
            <button type="button" data-color="b">Black</button>
          </div>
        </div>
        <div class="chess-settings" id="ch-engine-row">
          <div class="toggle-group" id="ch-engine">
            <button type="button" data-engine="builtin" class="active">Built-in</button>
            <button type="button" data-engine="stockfish">Stockfish</button>
          </div>
          <label class="chess-elo" id="ch-elo-wrap" hidden>
            <span class="chess-elo-cap">Elo</span>
            <input type="range" id="ch-elo" min="100" max="3200" step="1" value="1500" aria-label="Stockfish rating slider" />
            <input type="number" id="ch-elo-num" min="100" max="3200" step="1" value="1500" aria-label="Stockfish rating" />
          </label>
        </div>
        <div class="chess-stage">
          <div class="chess-eval" id="ch-eval" aria-label="Position is even">
            <div class="chess-eval-track">
              <div class="chess-eval-fill" id="ch-eval-fill"></div>
            </div>
            <span class="chess-eval-score" id="ch-eval-score">0.0</span>
          </div>
          <div id="ch-board" class="chess-board"></div>
        </div>
        <div id="ch-promo" class="chess-promo" hidden></div>
        <div id="ch-msg" class="g2048-msg"></div>
        <div class="game-help">1 player is you against the engine — pick White or Black. 2 players is both sides on this board. Rating 3200 is full strength. Undo takes back the last move.</div>`;

      const boardEl = root.querySelector('#ch-board');
      const promoEl = root.querySelector('#ch-promo');
      const msgEl = root.querySelector('#ch-msg');
      const undoBtn = root.querySelector('#ch-undo');
      const newBtn = root.querySelector('#ch-new');
      const wEl = root.querySelector('#ch-w');
      const lEl = root.querySelector('#ch-l');
      const dEl = root.querySelector('#ch-d');
      const playersGroup = root.querySelector('#ch-players');
      const colorGroup = root.querySelector('#ch-color');
      const engineRow = root.querySelector('#ch-engine-row');
      const engineGroup = root.querySelector('#ch-engine');
      const wLabel = root.querySelector('#ch-w-label');
      const lLabel = root.querySelector('#ch-l-label');
      const eloWrap = root.querySelector('#ch-elo-wrap');
      const eloRange = root.querySelector('#ch-elo');
      const eloNum = root.querySelector('#ch-elo-num');
      const evalBar = root.querySelector('#ch-eval');
      const evalFill = root.querySelector('#ch-eval-fill');
      const evalScore = root.querySelector('#ch-eval-score');

      function clampElo(n) {
        n = Math.round(Number(n));
        if (!Number.isFinite(n) || n < ELO_MIN) return ELO_MIN;
        if (n > ELO_MAX) return ELO_MAX;
        return n;
      }
      function tally() { return players === 2 ? wld2 : wld1; }
      function engineToMove() { return !!(state && players === 1 && state.turn !== human); }
      function sideName(turn) {
        if (players === 2) return turn === 'w' ? 'White' : 'Black';
        return turn === human ? 'You' : 'Engine';
      }
      function saveOpts() {
        chrome.storage.local.set({
          game_chess_engine: engineMode,
          game_chess_elo: elo,
          game_chess_players: players,
          game_chess_color: human,
        });
      }
      function showScore() {
        const box = tally();
        wEl.textContent = String(box.w);
        lEl.textContent = String(box.l);
        dEl.textContent = String(box.d);
      }
      function applyModeUI() {
        playersGroup.querySelectorAll('button').forEach(b => b.classList.toggle('active', Number(b.dataset.players) === players));
        colorGroup.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.color === human));
        engineGroup.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.engine === engineMode));
        colorGroup.hidden = players !== 1;
        engineRow.hidden = players !== 1;
        eloWrap.hidden = players !== 1 || engineMode !== 'stockfish';
        eloRange.value = String(elo);
        eloNum.value = String(elo);
        wLabel.textContent = players === 2 ? 'White' : 'You';
        lLabel.textContent = players === 2 ? 'Black' : 'Engine';
        showScore();
      }

      function saveScore() {
        showScore();
        const patch = players === 2 ? { game_chess_pvp: wld2 } : { game_chess_wld: wld1 };
        chrome.storage.local.set(patch);
      }

      function hidePromo() {
        promo = null;
        promoEl.hidden = true;
        promoEl.innerHTML = '';
      }

      function showPromo(choices) {
        promo = choices;
        promoEl.hidden = false;
        promoEl.innerHTML = '<span class="chess-promo-label">Promote to</span>';
        choices.forEach(m => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'game-btn chess-promo-btn';
          b.textContent = GLYPH[m.promo];
          b.addEventListener('click', () => userMove(m));
          promoEl.appendChild(b);
        });
      }

      function paint() {
        const moves = (!over && !busy && !engineToMove()) ? engine.legal(state) : [];
        const targets = {};
        if (selected >= 0) {
          moves.forEach(m => { if (m.from === selected) targets[m.to] = true; });
        }
        const flip = players === 1 && human === 'b';
        const ranks = flip ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
        const files = flip ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
        const leftFile = flip ? 7 : 0;
        const bottomRank = flip ? 7 : 0;
        boardEl.innerHTML = '';
        for (let ri = 0; ri < ranks.length; ri++) {
          const r = ranks[ri];
          for (let fi = 0; fi < files.length; fi++) {
            const f = files[fi];
            const i = (r << 3) + f;
            const p = state.b[i];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'chess-sq ' + ((((r + f) & 1) === 0) ? 'dark' : 'light');
            if (p) btn.classList.add(whitePiece(p) ? 'w' : 'b');
            if (i === selected) btn.classList.add('sel');
            if (i === lastFrom || i === lastTo) btn.classList.add('last');
            if (i === checkSq) btn.classList.add('check');
            if (targets[i]) btn.classList.add(state.b[i] ? 'cap' : 'hint');
            btn.setAttribute('aria-label', FILES[f] + (r + 1) + (p ? ' ' + p : ''));
            if (p) {
              const glyph = document.createElement('span');
              glyph.className = 'chess-piece';
              glyph.textContent = GLYPH[p];
              btn.appendChild(glyph);
            }
            if (f === leftFile || r === bottomRank) {
              if (f === leftFile) {
                const rank = document.createElement('span');
                rank.className = 'chess-coord rank';
                rank.textContent = String(r + 1);
                btn.appendChild(rank);
              }
              if (r === bottomRank) {
                const file = document.createElement('span');
                file.className = 'chess-coord file';
                file.textContent = FILES[f];
                btn.appendChild(file);
              }
            }
            btn.addEventListener('click', () => onSquare(i));
            boardEl.appendChild(btn);
          }
        }
      }

      function whitePiece(p) { return p === p.toUpperCase(); }

      function endIfNeeded() {
        const st = engine.status(state);
        const key = keys[keys.length - 1];
        let rep = 0;
        for (let i = 0; i < keys.length; i++) if (keys[i] === key) rep++;
        checkSq = st.king;
        if (st.kind === 'mate') {
          over = true;
          const winner = state.turn === 'w' ? 'b' : 'w';
          const box = tally();
          if (players === 2) {
            result = winner === 'w' ? 'w' : 'l';
            if (winner === 'w') box.w++; else box.l++;
            msgEl.textContent = 'Checkmate — ' + (winner === 'w' ? 'White' : 'Black') + ' wins.';
          } else if (winner === human) {
            result = 'w'; box.w++;
            msgEl.textContent = 'Checkmate — you win.';
          } else {
            result = 'l'; box.l++;
            msgEl.textContent = 'Checkmate — engine wins.';
          }
          saveScore();
          return true;
        }
        if (st.kind === 'stalemate' || st.kind === 'fifty' || st.kind === 'material' || rep >= 3) {
          over = true;
          result = 'd';
          tally().d++;
          msgEl.textContent = rep >= 3 ? 'Draw by repetition.'
            : st.kind === 'stalemate' ? 'Stalemate.'
            : st.kind === 'fifty' ? 'Draw by the fifty-move rule.'
            : 'Draw — not enough material.';
          saveScore();
          return true;
        }
        const who = sideName(state.turn);
        if (engineToMove()) {
          msgEl.textContent = st.kind === 'check' ? 'Check. Engine is thinking…' : 'Engine is thinking…';
        } else if (who === 'You') {
          msgEl.textContent = st.kind === 'check' ? 'Check — your move.' : 'Your move.';
        } else {
          msgEl.textContent = st.kind === 'check' ? 'Check — ' + who + ' to move.' : who + ' to move.';
        }
        return false;
      }

      function formatEval(cp) {
        if (cp >= 90000) return '+M';
        if (cp <= -90000) return '−M';
        const pawns = cp / 100;
        if (Math.abs(pawns) < 0.05) return '0.0';
        return (pawns > 0 ? '+' : '') + pawns.toFixed(1);
      }

      function showEval(cp) {
        const clamped = Math.max(-1200, Math.min(1200, cp));
        const share = cp >= 90000 ? 1 : cp <= -90000 ? 0 : 1 / (1 + Math.exp(-0.00368208 * clamped));
        evalFill.style.height = (share * 100).toFixed(1) + '%';
        evalScore.textContent = formatEval(cp);
        const pct = Math.round(share * 100);
        evalBar.setAttribute('aria-label', 'White winning chances ' + pct + ' percent, evaluation ' + formatEval(cp));
      }

      function refreshEval() {
        if (over && result === 'd') { showEval(0); return; }
        const st = engine.status(state);
        if (st.kind === 'mate') { showEval(state.turn === 'w' ? -100000 : 100000); return; }
        showEval(engine.whiteEval(state));
      }

      function play(m) {
        hist.push(engine.apply(state, m));
        keys.push(engine.posKey(state));
        lastFrom = m.from;
        lastTo = m.to;
        selected = -1;
        hidePromo();
        const done = endIfNeeded();
        refreshEval();
        return done;
      }

      function uciToMove(uci) {
        if (!uci || uci.length < 4 || uci === '(none)') return null;
        const from = (uci.charCodeAt(0) - 97) + (Number(uci[1]) - 1) * 8;
        const to = (uci.charCodeAt(2) - 97) + (Number(uci[3]) - 1) * 8;
        const promo = uci[4] ? (state.turn === 'w' ? uci[4].toUpperCase() : uci[4].toLowerCase()) : '';
        return engine.legal(state).find(m => m.from === from && m.to === to && (m.promo || '') === promo) || null;
      }

      function sfPlan() {
        if (elo < ELO_NATIVE_MIN) {
          const t = (elo - ELO_MIN) / (ELO_NATIVE_MIN - ELO_MIN);
          return {
            limit: true,
            uciElo: ELO_NATIVE_MIN,
            movetime: 160,
            randomChance: Math.pow(Math.max(0, 1 - t), 1.6),
          };
        }
        if (elo >= ELO_MAX) return { limit: false, movetime: 1200, randomChance: 0 };
        const capped = Math.min(elo, ELO_NATIVE_MAX);
        const t = (capped - ELO_NATIVE_MIN) / (ELO_NATIVE_MAX - ELO_NATIVE_MIN);
        return { limit: true, uciElo: capped, movetime: Math.round(220 + t * 680), randomChance: 0 };
      }

      function onStockfishMessage(ev) {
        const line = String(ev.data || '');
        if (sfWaiter && state) {
          const scored = line.match(/\bscore (cp|mate) (-?\d+)/);
          if (scored) {
            let cp = scored[1] === 'mate'
              ? (Number(scored[2]) > 0 ? 100000 : -100000)
              : Number(scored[2]);
            if (state.turn === 'b') cp = -cp;
            showEval(cp);
          }
        }
        if (!line.startsWith('bestmove')) return;
        if (ignoreBest > 0) { ignoreBest--; return; }
        if (!sfWaiter) return;
        const done = sfWaiter;
        sfWaiter = null;
        done(line.split(/\s+/)[1]);
      }

      function ensureStockfish() {
        if (sfReady) return sfReady;
        sfReady = new Promise((resolve, reject) => {
          let worker;
          try {
            worker = new Worker(chrome.runtime.getURL('vendor/stockfish/stockfish-17.1-lite-single-03e3232.js'));
          } catch (err) { reject(err); return; }
          sfWorker = worker;
          const timer = setTimeout(() => reject(new Error('Stockfish timed out')), 20000);
          const onBoot = (ev) => {
            if (String(ev.data || '') !== 'uciok') return;
            clearTimeout(timer);
            worker.removeEventListener('message', onBoot);
            worker.addEventListener('message', onStockfishMessage);
            worker.postMessage('ucinewgame');
            resolve(worker);
          };
          worker.addEventListener('message', onBoot);
          worker.onerror = () => { clearTimeout(timer); reject(new Error('Stockfish failed to start')); };
          worker.postMessage('uci');
        }).catch(err => { sfReady = null; sfWorker = null; throw err; });
        return sfReady;
      }

      function stockfishMove(gen) {
        const plan = sfPlan();
        if (plan.randomChance > 0 && Math.random() < plan.randomChance) {
          const moves = engine.legal(state);
          const picked = moves.length ? moves[(Math.random() * moves.length) | 0] : null;
          return new Promise(resolve => {
            aiTimer = setTimeout(() => resolve(gen === searchGen ? picked : null), 120);
          });
        }
        return ensureStockfish().then(worker => new Promise((resolve, reject) => {
          if (gen !== searchGen || over) { resolve(null); return; }
          const timer = setTimeout(() => {
            if (sfWaiter === finish) { sfWaiter = null; reject(new Error('Stockfish search timed out')); }
          }, plan.movetime + 8000);
          function finish(uci) {
            clearTimeout(timer);
            if (gen !== searchGen) { resolve(null); return; }
            resolve(uciToMove(uci));
          }
          sfWaiter = finish;
          if (plan.limit) {
            worker.postMessage('setoption name UCI_LimitStrength value true');
            worker.postMessage('setoption name UCI_Elo value ' + plan.uciElo);
          } else {
            worker.postMessage('setoption name UCI_LimitStrength value false');
            worker.postMessage('setoption name Skill Level value 20');
          }
          worker.postMessage('position fen ' + engine.toFen(state));
          worker.postMessage('go movetime ' + plan.movetime);
        }));
      }

      function cancelAi() {
        searchGen++;
        clearTimeout(aiTimer);
        busy = false;
        if (sfWaiter) {
          ignoreBest++;
          sfWaiter = null;
          if (sfWorker) { try { sfWorker.postMessage('stop'); } catch (e) {} }
        }
      }

      function finishAi(gen, reply) {
        if (gen !== searchGen || !document.contains(boardEl) || over) return;
        busy = false;
        if (reply) play(reply);
        else if (!engineToMove()) msgEl.textContent = sideName(state.turn) === 'You' ? 'Your move.' : sideName(state.turn) + ' to move.';
        paint();
      }

      function startAi() {
        if (!engineToMove() || over) return;
        const gen = ++searchGen;
        busy = true;
        const useSf = engineMode === 'stockfish';
        msgEl.textContent = useSf ? 'Stockfish is thinking…' : 'Engine is thinking…';
        if (!useSf) {
          aiTimer = setTimeout(() => finishAi(gen, engine.aiPick(state)), 40);
          return;
        }
        stockfishMove(gen).then(m => {
          if (!m && gen === searchGen && engineToMove() && !over) m = engine.aiPick(state);
          finishAi(gen, m);
        }).catch(() => {
          if (gen !== searchGen || !document.contains(boardEl)) return;
          msgEl.textContent = 'Stockfish failed to load. Using the built-in opponent.';
          finishAi(gen, engine.aiPick(state));
        });
      }

      function userMove(m) {
        if (busy || over || !m || engineToMove()) return;
        play(m);
        paint();
        if (!over && engineToMove()) startAi();
      }

      function onSquare(i) {
        if (busy || over || engineToMove()) return;
        const moves = engine.legal(state);
        if (selected >= 0) {
          const choices = moves.filter(m => m.from === selected && m.to === i);
          if (choices.length === 1) { userMove(choices[0]); return; }
          if (choices.length > 1) { showPromo(choices); paint(); return; }
        }
        hidePromo();
        const mine = state.b[i] && (whitePiece(state.b[i]) === (state.turn === 'w'));
        selected = (mine && moves.some(m => m.from === i)) ? i : -1;
        paint();
      }

      function reset() {
        cancelAi();
        if (sfWorker) { try { sfWorker.postMessage('ucinewgame'); } catch (e) {} }
        state = engine.create();
        hist = [];
        keys = [engine.posKey(state)];
        selected = lastFrom = lastTo = checkSq = -1;
        over = false;
        busy = false;
        result = '';
        hidePromo();
        msgEl.textContent = players === 2
          ? 'Two players. White moves first. Click a piece, then a square.'
          : (human === 'w'
            ? 'You play white. Click a piece, then a square.'
            : 'You play black. The engine moves first.');
        paint();
        refreshEval();
        if (engineToMove()) startAi();
      }

      undoBtn.addEventListener('click', () => {
        cancelAi();
        hidePromo();
        if (!hist.length) return;
        if (result) {
          const box = tally();
          if (result === 'w') box.w = Math.max(0, box.w - 1);
          else if (result === 'l') box.l = Math.max(0, box.l - 1);
          else box.d = Math.max(0, box.d - 1);
          result = '';
          saveScore();
        }
        const steps = (players === 1 && state.turn === human && hist.length >= 2) ? 2 : 1;
        for (let i = 0; i < steps; i++) {
          hist.pop()();
          keys.pop();
        }
        over = false;
        selected = lastFrom = lastTo = checkSq = -1;
        endIfNeeded();
        refreshEval();
        paint();
        if (engineToMove() && !over) startAi();
        stage.focus();
      });

      newBtn.addEventListener('click', () => { reset(); stage.focus(); });
      playersGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-players]');
        if (!btn) return;
        const next = Number(btn.dataset.players);
        if (next === players) return;
        players = next;
        saveOpts();
        applyModeUI();
        reset();
      });
      colorGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-color]');
        if (!btn || players !== 1 || btn.dataset.color === human) return;
        human = btn.dataset.color;
        saveOpts();
        applyModeUI();
        reset();
      });
      engineGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-engine]');
        if (!btn || btn.dataset.engine === engineMode) return;
        engineMode = btn.dataset.engine;
        saveOpts();
        applyModeUI();
        if (engineToMove() && !over) { cancelAi(); startAi(); }
      });
      function onElo(raw) {
        elo = clampElo(raw);
        eloRange.value = String(elo);
        eloNum.value = String(elo);
        saveOpts();
      }
      eloRange.addEventListener('input', () => onElo(eloRange.value));
      eloNum.addEventListener('change', () => onElo(eloNum.value));
      chrome.storage.local.get(['game_chess_wld', 'game_chess_pvp', 'game_chess_engine', 'game_chess_elo', 'game_chess_players', 'game_chess_color'], (d) => {
        if (!document.contains(boardEl)) return;
        if (d.game_chess_wld) wld1 = Object.assign({ w: 0, l: 0, d: 0 }, d.game_chess_wld);
        if (d.game_chess_pvp) wld2 = Object.assign({ w: 0, l: 0, d: 0 }, d.game_chess_pvp);
        let changed = false;
        if (d.game_chess_players === 1 || d.game_chess_players === 2) {
          if (players !== d.game_chess_players) changed = true;
          players = d.game_chess_players;
        }
        if (d.game_chess_color === 'w' || d.game_chess_color === 'b') {
          if (human !== d.game_chess_color) changed = true;
          human = d.game_chess_color;
        }
        if (d.game_chess_engine === 'stockfish' || d.game_chess_engine === 'builtin') engineMode = d.game_chess_engine;
        if (d.game_chess_elo) elo = clampElo(d.game_chess_elo);
        applyModeUI();
        if (changed) reset();
      });
      reset();

      return function teardown() {
        cancelAi();
        if (sfWorker) { try { sfWorker.terminate(); } catch (e) {} sfWorker = null; sfReady = null; }
      };
    }
  }
};
