/**
 * game_color_link.js - カラーリンク (Flow Free / Numberlink 系パズル)
 *
 * 同じ色のドット同士を線でつなぐパズル。
 * - 線は交差させられない（他の色の線にぶつかると、その線は切れる）
 * - すべての色をつなぎ、すべてのマスを線で埋めるとクリア
 * - 問題は「盤面を一筆書きで通る道」をランダム生成して色ごとに分割するため、必ず解ける
 */

class GameColorLink {
  constructor(app) {
    this.app = app;
    this.viewEl = null;
    this.canvas = null;
    this.ctx = null;

    this.stages = [
      { n: 4, k: 3 },
      { n: 5, k: 4 },
      { n: 5, k: 5 },
      { n: 6, k: 5 },
      { n: 7, k: 6 }
    ];
    this.maxStars = this.stages.length;
    this.stageIndex = 0;

    this.palette = [
      '#ff4d6d', '#ffb703', '#06d6a0', '#4cc9f0',
      '#b388ff', '#ff7bd5', '#9ef01a'
    ];

    // 盤面状態
    this.n = 5;
    this.k = 4;
    this.dotAt = [];     // セル -> 色index (ドットがなければ -1)
    this.dotPairs = [];  // 色 -> [セルA, セルB]
    this.cells = [];     // セル -> 線の色index (なければ -1)
    this.paths = [];     // 色 -> セル配列
    this.drawing = -1;   // 現在ドラッグ中の色
    this.cleared = false;
    this.locked = false;
    this.moves = 0;

    this.side = 300;
    this.dpr = 1;
    this.animFrameId = null;
    this.running = false;
    this.celebrateT = 0;
    this.built = false;

    this._onResize = () => { if (this.running) this.resizeCanvas(); };
    window.addEventListener('resize', this._onResize);
  }

  /* ---------- DOM ---------- */

  build() {
    if (this.built) return;
    this.viewEl = document.getElementById('view-game-color-link');
    if (!this.viewEl) return;
    this.viewEl.innerHTML = `
      <div class="cl-wrap">
        <div class="cl-header">
          <div class="cl-title">🎨 カラーリンク</div>
          <div class="cl-info">
            <span class="cl-chip" id="cl-stage">ステージ 1</span>
            <span class="cl-chip cl-chip-progress" id="cl-progress">つながった 0 / 0</span>
            <span class="cl-chip cl-chip-fill" id="cl-fill">うめた 0%</span>
          </div>
        </div>
        <div class="cl-msg" id="cl-msg">おなじ いろの まるを せんで つなごう！</div>
        <div class="cl-board-box" id="cl-board-box">
          <canvas id="cl-canvas"></canvas>
        </div>
        <div class="cl-footer">
          <button class="cl-btn" id="cl-reset">🔄 やりなおす</button>
          <button class="cl-btn cl-btn-alt" id="cl-new">🎲 べつの もんだい</button>
        </div>
      </div>`;
    this.canvas = document.getElementById('cl-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.msgEl = document.getElementById('cl-msg');
    this.stageEl = document.getElementById('cl-stage');
    this.progressEl = document.getElementById('cl-progress');
    this.fillEl = document.getElementById('cl-fill');
    this.boxEl = document.getElementById('cl-board-box');

    this.canvas.style.touchAction = 'none';
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvas.addEventListener('pointercancel', (e) => this.onPointerUp(e));

    document.getElementById('cl-reset').addEventListener('click', () => {
      this.sfx('pop');
      this.resetBoard();
    });
    document.getElementById('cl-new').addEventListener('click', () => {
      this.sfx('pop');
      this.loadStage(this.stageIndex);
    });
    this.built = true;
  }

  sfx(name) {
    try {
      const s = window.soundSystem;
      if (!s) return;
      if (name === 'pop') s.playPop();
      else if (name === 'sparkle') s.playSparkle();
      else if (name === 'fanfare') s.playFanfare();
    } catch (e) { /* 音声エラーは無視 */ }
  }

  setMsg(html) {
    if (this.msgEl) this.msgEl.innerHTML = html;
  }

  /* ---------- ライフサイクル ---------- */

  start() {
    this.build();
    if (!this.built) return;
    this.stageIndex = 0;
    this.app.updateStamps(0, this.maxStars);
    this.running = true;
    this.loadStage(0);
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.animFrameId) cancelAnimationFrame(this.animFrameId);
    this.animFrameId = null;
  }

  loop() {
    if (!this.running) return;
    this.draw(performance.now());
    this.animFrameId = requestAnimationFrame(() => this.loop());
  }

  /* ---------- 問題生成 ---------- */

  neighbors(i, n) {
    const r = Math.floor(i / n), c = i % n, res = [];
    if (r > 0) res.push(i - n);
    if (r < n - 1) res.push(i + n);
    if (c > 0) res.push(i - 1);
    if (c < n - 1) res.push(i + 1);
    return res;
  }

  /** ヘビ型の一筆書きを「バックバイト」でランダムに変形して、毎回違う一筆書きを作る */
  generateHamiltonianPath(n) {
    let path = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        path.push(r * n + (r % 2 === 0 ? c : n - 1 - c));
      }
    }
    const iterations = n * n * 60;
    for (let it = 0; it < iterations; it++) {
      if (Math.random() < 0.5) path.reverse();
      const len = path.length;
      const tail = path[len - 1];
      const prev = path[len - 2];
      const cands = this.neighbors(tail, n).filter(x => x !== prev);
      if (!cands.length) continue;
      const pick = cands[Math.floor(Math.random() * cands.length)];
      const j = path.indexOf(pick);
      path = path.slice(0, j + 1).concat(path.slice(j + 1).reverse());
    }
    return path;
  }

  generatePuzzle(n, k) {
    const path = this.generateHamiltonianPath(n);
    const total = n * n;
    const lens = new Array(k).fill(3);
    let remain = total - 3 * k;
    while (remain > 0) {
      lens[Math.floor(Math.random() * k)]++;
      remain--;
    }
    // 色の割り当てはシャッフル
    const colorOrder = this.palette.map((_, i) => i).sort(() => Math.random() - 0.5);
    const pairs = [];
    let pos = 0;
    for (let s = 0; s < k; s++) {
      const seg = path.slice(pos, pos + lens[s]);
      pos += lens[s];
      pairs.push([seg[0], seg[seg.length - 1]]);
    }
    return { pairs, colorOrder };
  }

  loadStage(idx) {
    const cfg = this.stages[idx];
    this.n = cfg.n;
    this.k = cfg.k;
    const { pairs, colorOrder } = this.generatePuzzle(cfg.n, cfg.k);
    this.dotAt = new Array(cfg.n * cfg.n).fill(-1);
    this.dotPairs = pairs;
    this.colors = pairs.map((_, i) => this.palette[colorOrder[i % colorOrder.length]]);
    pairs.forEach((p, ci) => {
      this.dotAt[p[0]] = ci;
      this.dotAt[p[1]] = ci;
    });
    this.cleared = false;
    this.locked = false;
    this.celebrateT = 0;
    this.moves = 0;
    this.resetBoard();
    this.stageEl.textContent = `ステージ ${idx + 1} / ${this.stages.length}`;
    this.setMsg('おなじ いろの まるを せんで つなごう！<br><small>ぜんぶの マスを うめるとクリア！</small>');
    this.resizeCanvas();
  }

  resetBoard() {
    const total = this.n * this.n;
    this.cells = new Array(total).fill(-1);
    this.paths = this.dotPairs.map(() => []);
    this.drawing = -1;
    this.cleared = false;
    this.locked = false;
    this.updateInfo();
  }

  /* ---------- 盤面ロジック ---------- */

  isComplete(c) {
    const p = this.paths[c];
    if (p.length < 2) return false;
    const last = p[p.length - 1];
    return last !== p[0] && this.dotAt[last] === c;
  }

  truncate(c, keepIdx) {
    const p = this.paths[c];
    for (let i = p.length - 1; i > keepIdx; i--) {
      this.cells[p[i]] = -1;
    }
    p.length = Math.max(0, keepIdx + 1);
  }

  clearPath(c) {
    this.truncate(c, -1);
  }

  /** 1マス分、ドラッグ中の線を伸ばす/戻す。戻り値: 'ok' | 'blocked' | 'done' */
  step(next) {
    const c = this.drawing;
    const path = this.paths[c];
    const head = path[path.length - 1];

    // 1つ戻る
    if (path.length >= 2 && next === path[path.length - 2]) {
      this.cells[head] = -1;
      path.pop();
      return 'ok';
    }
    // 自分の線に触れた → そこまで巻き戻す
    if (this.cells[next] === c) {
      this.truncate(c, path.indexOf(next));
      return 'ok';
    }
    // すでにゴールしている
    if (this.isComplete(c)) return 'done';

    // 別の色のドットは通れない
    if (this.dotAt[next] >= 0 && this.dotAt[next] !== c) return 'blocked';

    // 別の色の線は切る
    const other = this.cells[next];
    if (other >= 0 && other !== c) {
      const idx = this.paths[other].indexOf(next);
      this.truncate(other, idx - 1);
    }

    path.push(next);
    this.cells[next] = c;
    this.moves++;

    if (this.dotAt[next] === c) {
      // ゴール到達
      this.sfx('sparkle');
      const r = this.cellCenter(next);
      this.burst(r.x, r.y, 14);
      return 'done';
    }
    return 'ok';
  }

  /* ---------- 入力 ---------- */

  cellFromEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    if (x < 0 || y < 0 || x >= 1 || y >= 1) return -1;
    const c = Math.floor(x * this.n);
    const r = Math.floor(y * this.n);
    return r * this.n + c;
  }

  onPointerDown(e) {
    if (this.locked || this.cleared) return;
    e.preventDefault();
    const cell = this.cellFromEvent(e);
    if (cell < 0) return;
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }

    if (this.dotAt[cell] >= 0) {
      const c = this.dotAt[cell];
      this.clearPath(c);
      this.paths[c] = [cell];
      this.cells[cell] = c;
      this.drawing = c;
      this.sfx('pop');
    } else if (this.cells[cell] >= 0) {
      const c = this.cells[cell];
      this.truncate(c, this.paths[c].indexOf(cell));
      this.drawing = c;
    }
    this.updateInfo();
  }

  onPointerMove(e) {
    if (this.drawing < 0 || this.locked) return;
    e.preventDefault();
    const target = this.cellFromEvent(e);
    if (target < 0) return;
    const n = this.n;
    let guard = n * 3;
    while (guard-- > 0 && this.drawing >= 0) {
      const path = this.paths[this.drawing];
      const head = path[path.length - 1];
      if (head === target) break;
      const dr = Math.floor(target / n) - Math.floor(head / n);
      const dc = (target % n) - (head % n);
      let next;
      if (Math.abs(dr) >= Math.abs(dc)) next = head + Math.sign(dr) * n;
      else next = head + Math.sign(dc);
      const res = this.step(next);
      if (res === 'blocked' || res === 'done') {
        if (res === 'done' && this.isComplete(this.drawing)) this.drawing = -1;
        break;
      }
    }
    this.updateInfo();
  }

  onPointerUp(e) {
    if (this.drawing < 0) return;
    this.drawing = -1;
    this.updateInfo();
    this.checkWin();
  }

  /* ---------- 状態表示・クリア判定 ---------- */

  updateInfo() {
    if (!this.progressEl) return;
    let done = 0;
    for (let c = 0; c < this.k; c++) if (this.isComplete(c)) done++;
    let filled = 0;
    for (const v of this.cells) if (v >= 0) filled++;
    const pct = Math.round((filled / this.cells.length) * 100);
    this.progressEl.textContent = `つながった ${done} / ${this.k}`;
    this.fillEl.textContent = `うめた ${pct}%`;
  }

  checkWin() {
    if (this.cleared) return;
    for (let c = 0; c < this.k; c++) if (!this.isComplete(c)) return;
    const allFilled = this.cells.every(v => v >= 0);
    if (!allFilled) {
      this.setMsg('ぜんぶ つながったよ！<br><small>あと すこし！ のこりの マスも うめてみよう</small>');
      return;
    }
    this.onStageClear();
  }

  onStageClear() {
    this.cleared = true;
    this.locked = true;
    this.celebrateT = performance.now();
    this.setMsg('🎉 <b>やったね！ ぜんぶ つながった！</b> 🎉');
    this.sfx('fanfare');
    try { window.soundSystem.playVoice('praise_1'); } catch (_) { /* noop */ }

    const rect = this.canvas.getBoundingClientRect();
    for (let i = 0; i < 4; i++) {
      setTimeout(() => {
        if (!this.running) return;
        this.burst(
          rect.left + rect.width * (0.2 + Math.random() * 0.6),
          rect.top + rect.height * (0.2 + Math.random() * 0.6),
          30
        );
      }, i * 250);
    }

    const stars = this.stageIndex + 1;
    this.app.updateStamps(stars, this.maxStars);

    setTimeout(() => {
      if (!this.app.isCurrentView('color_link')) return;
      if (stars >= this.maxStars) {
        this.app.showCompleteModal();
      } else {
        this.stageIndex++;
        this.loadStage(this.stageIndex);
      }
    }, 2600);
  }

  burst(x, y, count) {
    try { this.app.particles.explode(x, y, count); } catch (_) { /* noop */ }
  }

  /* ---------- 描画 ---------- */

  resizeCanvas() {
    if (!this.boxEl || !this.canvas) return;
    const w = this.boxEl.clientWidth || 320;
    const h = this.boxEl.clientHeight || 320;
    const side = Math.max(200, Math.floor(Math.min(w, h)));
    this.side = side;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.style.width = side + 'px';
    this.canvas.style.height = side + 'px';
    this.canvas.width = Math.floor(side * this.dpr);
    this.canvas.height = Math.floor(side * this.dpr);
  }

  cellCenter(i) {
    const rect = this.canvas.getBoundingClientRect();
    const s = rect.width / this.n;
    return {
      x: rect.left + (i % this.n + 0.5) * s,
      y: rect.top + (Math.floor(i / this.n) + 0.5) * s
    };
  }

  hexToRgba(hex, a) {
    const v = parseInt(hex.slice(1), 16);
    return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${a})`;
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  draw(now) {
    const ctx = this.ctx;
    if (!ctx) return;
    const S = this.side;
    const n = this.n;
    const s = S / n;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);

    // 背景
    const bg = ctx.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, '#1b1f4b');
    bg.addColorStop(1, '#0f1233');
    this.roundRect(ctx, 0, 0, S, S, 22);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.save();
    this.roundRect(ctx, 0, 0, S, S, 22);
    ctx.clip();

    // 線の通ったマスをうっすら色づけ
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      if (c < 0) continue;
      const x = (i % n) * s, y = Math.floor(i / n) * s;
      ctx.fillStyle = this.hexToRgba(this.colors[c], 0.18);
      ctx.fillRect(x, y, s, s);
    }

    // グリッド線
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < n; i++) {
      ctx.moveTo(i * s, 0); ctx.lineTo(i * s, S);
      ctx.moveTo(0, i * s); ctx.lineTo(S, i * s);
    }
    ctx.stroke();

    // 線（パイプ）
    const pipeW = s * 0.36;
    for (let c = 0; c < this.k; c++) {
      const p = this.paths[c];
      if (!p.length) continue;
      const col = this.colors[c];
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = col;
      ctx.shadowBlur = this.isComplete(c) ? 16 : 8;
      ctx.strokeStyle = col;
      ctx.lineWidth = pipeW;
      ctx.beginPath();
      p.forEach((cell, idx) => {
        const x = (cell % n + 0.5) * s, y = (Math.floor(cell / n) + 0.5) * s;
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      if (p.length === 1) {
        const x = (p[0] % n + 0.5) * s, y = (Math.floor(p[0] / n) + 0.5) * s;
        ctx.lineTo(x + 0.01, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      // ハイライト
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = pipeW * 0.28;
      ctx.beginPath();
      p.forEach((cell, idx) => {
        const x = (cell % n + 0.5) * s - pipeW * 0.12;
        const y = (Math.floor(cell / n) + 0.5) * s - pipeW * 0.12;
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    // ドット
    const pulse = 1 + 0.06 * Math.sin(now / 280);
    for (let c = 0; c < this.k; c++) {
      const done = this.isComplete(c);
      this.dotPairs[c].forEach(cell => {
        const x = (cell % n + 0.5) * s, y = (Math.floor(cell / n) + 0.5) * s;
        const r = s * 0.31 * (done ? pulse : 1);
        ctx.shadowColor = this.colors[c];
        ctx.shadowBlur = done ? 20 : 12;
        const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, this.colors[c]);
        g.addColorStop(1, this.colors[c]);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    }

    // クリア時のキラッとスイープ
    if (this.cleared && this.celebrateT) {
      const t = ((now - this.celebrateT) % 1200) / 1200;
      const gx = -S * 0.3 + t * S * 1.6;
      const sweep = ctx.createLinearGradient(gx - 60, 0, gx + 60, S);
      sweep.addColorStop(0, 'rgba(255,255,255,0)');
      sweep.addColorStop(0.5, 'rgba(255,255,255,0.35)');
      sweep.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sweep;
      ctx.fillRect(0, 0, S, S);
    }
    ctx.restore();

    // 枠
    this.roundRect(ctx, 1.5, 1.5, S - 3, S - 3, 21);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

window.GameColorLink = GameColorLink;
