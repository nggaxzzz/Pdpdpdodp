/* =============================================
   BOMSKUY - game.js
   Retro Neon Arcade Bomber Engine
   ============================================= */

'use strict';

// =============================================
// CONSTANTS
// =============================================
const COLS      = 15;
const ROWS      = 9;
const CELL      = 64;
const FPS       = 60;

const EMPTY = 0;
const WALL  = 1;
const BRICK = 2;

const ITEM_BLAST = 1;
const ITEM_BOMB  = 2;
const ITEM_LIFE  = 3;
const ITEM_SPEED = 4;

const MOVE_COOLDOWN = 6; // frames between player steps (normal speed)

// =============================================
// SPRITES  (emoji — no external assets needed)
// =============================================
const SP = {
  player : '🧑‍🚀',
  enemy  : ['👾', '🤖', '👹', '🦾'],
  bomb   : '💣',
  expl   : ['💥', '🔥', '✨'],
  items  : {
    [ITEM_BLAST] : '🔥',
    [ITEM_BOMB]  : '💣',
    [ITEM_LIFE]  : '❤️',
    [ITEM_SPEED] : '⚡',
  },
};

// =============================================
// AUDIO ENGINE  (Web Audio API — no files)
// =============================================
let audioCtx;

function getAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}

function beep(freq, type = 'square', dur = 0.08, vol = 0.15, detune = 0) {
  try {
    const a    = getAudio();
    const osc  = a.createOscillator();
    const gain = a.createGain();
    osc.connect(gain);
    gain.connect(a.destination);
    osc.type           = type;
    osc.frequency.value = freq;
    osc.detune.value   = detune;
    gain.gain.setValueAtTime(vol, a.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
    osc.start();
    osc.stop(a.currentTime + dur);
  } catch (e) { /* audio blocked — ignore */ }
}

function playExplosion() {
  beep(80,  'sawtooth', 0.4, 0.3);
  setTimeout(() => beep(60, 'sawtooth', 0.3, 0.2), 50);
  setTimeout(() => beep(40, 'sawtooth', 0.2, 0.1), 100);
}

function playBombPlace() {
  beep(300, 'square', 0.05, 0.1);
  beep(200, 'square', 0.08, 0.1);
}

function playPickup() {
  beep(800,  'sine', 0.1, 0.15);
  setTimeout(() => beep(1000, 'sine', 0.1, 0.15), 80);
}

function playHurt() {
  beep(150, 'sawtooth', 0.2, 0.3, -100);
}

function playGameOver() {
  [200, 180, 160, 140].forEach((f, i) => setTimeout(() => beep(f, 'square', 0.3, 0.2), i * 150));
}

function playVictory() {
  const notes = [523, 659, 784, 1047];
  notes.forEach((f, i) => setTimeout(() => beep(f, 'sine', 0.2, 0.2), i * 120));
  setTimeout(() => notes.forEach((f, i) => setTimeout(() => beep(f, 'sine', 0.15, 0.15), i * 80)), 600);
}

function playMove() {
  beep(220, 'square', 0.03, 0.04);
}

// ===== AMBIENT ARCADE MUSIC =====
let musicInterval = null;

function startMusic() {
  if (musicInterval) return;
  const melody = [330, 294, 330, 370, 330, 294, 262, 294, 330, 392, 370, 330, 294, 330, 294];
  let mi = 0;
  musicInterval = setInterval(() => {
    beep(melody[mi % melody.length], 'sine', 0.12, 0.06);
    mi++;
  }, 250);
}

function stopMusic() {
  clearInterval(musicInterval);
  musicInterval = null;
}

// =============================================
// GAME STATE
// =============================================
let gs            = {};   // main game state object
let levelNum      = 1;
let totalKills    = 0;
let playerName    = 'PLAYER';
let gameLoopId    = null;
let timerIntervalId = null;
let isPaused      = false;
let gameActive    = false;
let playerMoveCooldown = 0;
let enemyMoveTimer = 0;

// =============================================
// MAP GENERATOR
// =============================================

/**
 * Build a fresh grid.
 * - Outer ring  → WALL
 * - Even-row/col inner pillars → WALL
 * - Random cells → BRICK  (density scales with level)
 * - Player spawn corner guaranteed empty
 */
function generateMap(level) {
  const board = Array.from({ length: ROWS }, () => Array(COLS).fill(EMPTY));

  // Outer border
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1) {
        board[r][c] = WALL;
      }
    }
  }

  // Inner pillar pattern (Bomberman classic)
  for (let r = 2; r < ROWS - 1; r += 2) {
    for (let c = 2; c < COLS - 1; c += 2) {
      board[r][c] = WALL;
    }
  }

  // Random bricks (more with higher levels)
  const brickChance = Math.min(0.38 + level * 0.03, 0.55);
  for (let r = 1; r < ROWS - 1; r++) {
    for (let c = 1; c < COLS - 1; c++) {
      if (board[r][c] === WALL) continue;
      // Keep spawn corner safe
      if (r <= 2 && c <= 2) continue;
      if (r <= 2 && c >= COLS - 3) continue;
      if (Math.random() < brickChance) board[r][c] = BRICK;
    }
  }

  return board;
}

// =============================================
// GAME INIT
// =============================================
function initGame(level, keepPlayer = false) {
  const board = generateMap(level);

  // --- Enemy spawn ---
  const enemyCount     = Math.min(2 + level, 8);
  const enemyPositions = [
    { x: COLS - 2, y: 1        },
    { x: COLS - 2, y: ROWS - 2 },
    { x: 1,        y: ROWS - 2 },
    { x: COLS - 4, y: ROWS - 4 },
    { x: COLS - 2, y: 4        },
    { x: 4,        y: ROWS - 2 },
    { x: COLS - 3, y: 2        },
    { x: 2,        y: ROWS - 3 },
  ];

  const enemies = [];
  for (let i = 0; i < Math.min(enemyCount, enemyPositions.length); i++) {
    const ep = enemyPositions[i];
    board[ep.y][ep.x] = EMPTY; // clear any brick at spawn
    enemies.push({
      x            : ep.x,
      y            : ep.y,
      dx           : Math.random() < 0.5 ? 1 : -1,
      dy           : 0,
      type         : i % SP.enemy.length,
      hp           : 1 + (level > 3 ? 1 : 0),
      moveInterval : Math.max(10, 50 - level * 3), // frames
    });
  }

  // Guarantee clear spawn zone
  [[1, 1], [1, 2], [2, 1]].forEach(([c, r]) => { board[r][c] = EMPTY; });

  // --- Player ---
  const newPlayer = {
    x           : 1,
    y           : 1,
    lives       : 3,
    bombsActive : 0,
    maxBombs    : 1,
    blastRadius : 2,
    score       : 0,
    invincible  : 0,
    speedBoost  : 0,
  };

  if (!keepPlayer || !gs.player) {
    gs = {
      player     : newPlayer,
      board,
      enemies,
      bombs      : [],
      explosions : [],
      items      : [],
      timeElapsed: 0,
      isPlaying  : true,
    };
  } else {
    const p = gs.player;
    p.x = 1; p.y = 1; p.bombsActive = 0; p.invincible = 0;
    gs = {
      player     : p,
      board,
      enemies,
      bombs      : [],
      explosions : [],
      items      : [],
      timeElapsed: 0,
      isPlaying  : true,
    };
  }

  totalKills     = 0;
  levelNum       = level;
  enemyMoveTimer = 0;
}

// =============================================
// RENDERING
// =============================================
const boardEl  = document.getElementById('game-board');
let cellEls    = {};
let entityEls  = {};

/** Remove all dynamic DOM children from the board */
function clearBoard() {
  boardEl.querySelectorAll('.entity, .score-popup, .particle').forEach(e => e.remove());
  boardEl.querySelectorAll('.cell').forEach(e => e.remove());
  cellEls   = {};
  entityEls = {};
}

/** Sync grid cells to current board state */
function renderBoard() {
  const board = gs.board;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const key = `${c}-${r}`;
      let el = cellEls[key];

      if (!el) {
        el = document.createElement('div');
        el.className = 'cell';
        el.style.left = c * CELL + 'px';
        el.style.top  = r * CELL + 'px';
        boardEl.appendChild(el);
        cellEls[key] = el;
      }

      const v   = board[r][c];
      const cls = v === WALL ? 'cell-wall' : v === BRICK ? 'cell-brick' : '';

      if (el.dataset.type !== String(v)) {
        el.className     = 'cell ' + cls;
        el.dataset.type  = String(v);
      }
    }
  }
}

/** Sync entity DOM elements to current state */
function renderEntities() {
  const used = new Set();

  function getEl(id, className, emoji) {
    if (!entityEls[id]) {
      const el = document.createElement('div');
      el.className = 'entity ' + className;
      el.textContent = emoji;
      boardEl.appendChild(el);
      entityEls[id] = el;
    }
    used.add(id);
    return entityEls[id];
  }

  // Player
  const p        = gs.player;
  const playerEl = getEl('player', 'entity-player', SP.player);
  playerEl.style.left    = p.x * CELL + 'px';
  playerEl.style.top     = p.y * CELL + 'px';
  playerEl.style.opacity = p.invincible > 0
    ? (Math.floor(p.invincible / 4) % 2 === 0 ? '0.4' : '1')
    : '1';

  // Enemies
  gs.enemies.forEach((en, i) => {
    const el = getEl('enemy_' + i, 'entity-enemy', SP.enemy[en.type]);
    el.style.left = en.x * CELL + 'px';
    el.style.top  = en.y * CELL + 'px';
  });

  // Bombs
  gs.bombs.forEach((b, i) => {
    const el = getEl('bomb_' + i, 'entity-bomb', SP.bomb);
    el.style.left = b.x * CELL + 'px';
    el.style.top  = b.y * CELL + 'px';
  });

  // Explosions
  gs.explosions.forEach((ex, i) => {
    const emoji = SP.expl[i % SP.expl.length];
    const el    = getEl('expl_' + i, 'entity-explosion', emoji);
    el.style.left = ex.x * CELL + 'px';
    el.style.top  = ex.y * CELL + 'px';
  });

  // Items
  gs.items.forEach((item, i) => {
    const emoji = SP.items[item.type] || '⭐';
    const el    = getEl('item_' + i, 'entity-item', emoji);
    el.style.left = item.x * CELL + 'px';
    el.style.top  = item.y * CELL + 'px';
  });

  // Remove stale entities
  Object.keys(entityEls).forEach(id => {
    if (!used.has(id)) {
      entityEls[id].remove();
      delete entityEls[id];
    }
  });
}

// =============================================
// HUD
// =============================================
function updateHUD() {
  const p = gs.player;

  document.getElementById('hud-name').textContent  = playerName.substring(0, 10);
  document.getElementById('hud-score').textContent = p.score;
  document.getElementById('hud-bombs').textContent = '💣×' + p.maxBombs;
  document.getElementById('hud-blast').textContent = '🔥×' + p.blastRadius;
  document.getElementById('hud-level').textContent = levelNum;

  // Lives icons
  const livesEl = document.getElementById('hud-lives');
  livesEl.innerHTML = '';
  for (let i = 0; i < Math.max(p.lives, 0); i++) {
    const s = document.createElement('span');
    s.className   = 'life-icon';
    s.textContent = '❤️';
    livesEl.appendChild(s);
  }

  // Timer mm:ss
  const t = gs.timeElapsed;
  const m = String(Math.floor(t / 60)).padStart(2, '0');
  const s = String(t % 60).padStart(2, '0');
  document.getElementById('hud-timer').textContent = m + ':' + s;
}

// =============================================
// INPUT
// =============================================
const keys = {};

document.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();

  // Pause toggle
  if (e.code === 'KeyP') {
    if (gameActive) togglePause();
    return;
  }

  // Dismiss level banner to start
  const banner = document.getElementById('level-banner');
  if (!banner.classList.contains('hidden')) {
    banner.classList.add('hidden');
    gameActive = true;
    startTimers();
    startMusic();
  }
});

document.addEventListener('keyup', e => { keys[e.code] = false; });

function togglePause() {
  isPaused = !isPaused;
  document.getElementById('pause-screen').classList.toggle('hidden', !isPaused);
}

// =============================================
// PLAYER MOVEMENT
// =============================================
function tryMove() {
  if (!gameActive || isPaused) return;
  const p = gs.player;

  let dx = 0, dy = 0;
  if      (keys['ArrowUp']    || keys['KeyW']) dy = -1;
  else if (keys['ArrowDown']  || keys['KeyS']) dy =  1;
  else if (keys['ArrowLeft']  || keys['KeyA']) dx = -1;
  else if (keys['ArrowRight'] || keys['KeyD']) dx =  1;

  if (dx === 0 && dy === 0) return;
  if (playerMoveCooldown > 0) { playerMoveCooldown--; return; }

  const nx = p.x + dx;
  const ny = p.y + dy;

  if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) return;

  const cell = gs.board[ny][nx];
  if (cell === WALL || cell === BRICK) return;
  if (gs.bombs.some(b => b.x === nx && b.y === ny)) return;

  p.x = nx;
  p.y = ny;

  playerMoveCooldown = p.speedBoost > 0
    ? Math.max(2, MOVE_COOLDOWN - 3)
    : MOVE_COOLDOWN;

  playMove();
  checkItemPickup();
}

function tryPlaceBomb() {
  if (!gameActive || isPaused) return;
  const p = gs.player;

  if (p.bombsActive >= p.maxBombs) return;
  if (gs.bombs.some(b => b.x === p.x && b.y === p.y)) return;

  gs.bombs.push({ x: p.x, y: p.y, owner: 'player', timer: 150 }); // 150 frames ≈ 2.5 s
  p.bombsActive++;
  playBombPlace();
}

// =============================================
// BOMB LOGIC
// =============================================
function updateBombs() {
  gs.bombs.forEach(b => { b.timer--; });

  const toExplode = gs.bombs.filter(b => b.timer <= 0);
  toExplode.forEach(b => explodeBomb(b));
}

function explodeBomb(bomb) {
  gs.bombs = gs.bombs.filter(b => b !== bomb);
  if (bomb.owner === 'player') {
    gs.player.bombsActive = Math.max(0, gs.player.bombsActive - 1);
  }

  const cells = [{ x: bomb.x, y: bomb.y }];
  const dirs  = [{ dx:1,dy:0 }, { dx:-1,dy:0 }, { dx:0,dy:1 }, { dx:0,dy:-1 }];
  const radius = gs.player.blastRadius;

  dirs.forEach(d => {
    for (let i = 1; i <= radius; i++) {
      const nx = bomb.x + d.dx * i;
      const ny = bomb.y + d.dy * i;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) break;
      if (gs.board[ny][nx] === WALL) break;
      if (gs.board[ny][nx] === BRICK) {
        cells.push({ x: nx, y: ny, destroyBrick: true });
        break;
      }
      cells.push({ x: nx, y: ny });
    }
  });

  // Chain reaction: trigger nearby bombs early
  gs.bombs.forEach(other => {
    if (cells.some(c => c.x === other.x && c.y === other.y)) {
      other.timer = 1;
    }
  });

  // Spawn explosions + handle brick destruction
  cells.forEach(c => {
    gs.explosions.push({ x: c.x, y: c.y, timer: 20 });

    if (c.destroyBrick) {
      gs.board[c.y][c.x] = EMPTY;
      spawnItem(c.x, c.y);
      spawnParticles(c.x * CELL + 32, c.y * CELL + 32, '#ff6600', 6);
      gs.player.score += 10;
    }
  });

  playExplosion();
  screenShake();
  screenFlash();

  checkExplosionHits(cells);
  checkPlayerHit(cells);
}

function checkExplosionHits(cells) {
  const hit = gs.enemies.filter(en => cells.some(c => c.x === en.x && c.y === en.y));

  hit.forEach(en => {
    en.hp--;
    if (en.hp <= 0) {
      gs.enemies = gs.enemies.filter(e => e !== en);
      const pts   = 100 * levelNum;
      gs.player.score += pts;
      totalKills++;
      spawnParticles(en.x * CELL + 32, en.y * CELL + 32, '#ff00aa', 10);
      showScorePopup(en.x * CELL, en.y * CELL, '+' + pts);
    }
  });

  if (gs.enemies.length === 0 && gameActive) triggerVictory();
}

function checkPlayerHit(cells) {
  const p = gs.player;
  if (p.invincible > 0) return;
  if (cells.some(c => c.x === p.x && c.y === p.y)) {
    p.lives--;
    p.invincible = 120; // ~2 s
    playHurt();
    damageFlash();
    if (p.lives <= 0) triggerGameOver();
  }
}

// =============================================
// EXPLOSION CLEANUP
// =============================================
function updateExplosions() {
  gs.explosions.forEach(ex => { ex.timer--; });
  gs.explosions = gs.explosions.filter(ex => ex.timer > 0);
}

// =============================================
// ITEM SYSTEM
// =============================================
function spawnItem(x, y) {
  if (Math.random() > 0.35) return; // 35 % chance

  const pool = [ITEM_BLAST, ITEM_BLAST, ITEM_BOMB, ITEM_BOMB, ITEM_LIFE, ITEM_SPEED];
  const type = pool[Math.floor(Math.random() * pool.length)];
  gs.items.push({ x, y, type });
}

function checkItemPickup() {
  const p = gs.player;
  const picked = gs.items.filter(it => it.x === p.x && it.y === p.y);

  picked.forEach(it => {
    switch (it.type) {
      case ITEM_BLAST: p.blastRadius = Math.min(p.blastRadius + 1, 6); break;
      case ITEM_BOMB:  p.maxBombs    = Math.min(p.maxBombs    + 1, 5); break;
      case ITEM_LIFE:  p.lives       = Math.min(p.lives       + 1, 5); break;
      case ITEM_SPEED: p.speedBoost  = 300; break;
    }
    p.score += 50;
    playPickup();
    showScorePopup(p.x * CELL, p.y * CELL, '+50');
    spawnParticles(p.x * CELL + 32, p.y * CELL + 32, '#ffe600', 8);
  });

  gs.items = gs.items.filter(it => !picked.includes(it));
}

// =============================================
// ENEMY AI
// =============================================
function updateEnemies() {
  if (!gameActive || isPaused) return;
  enemyMoveTimer++;

  // Tick invincibility & speed boost
  if (gs.player.invincible > 0) gs.player.invincible--;
  if (gs.player.speedBoost > 0) gs.player.speedBoost--;

  gs.enemies.forEach(en => {
    if (enemyMoveTimer % en.moveInterval !== 0) return;
    moveEnemy(en);
  });
}

function moveEnemy(en) {
  const dirs      = [{ dx:1,dy:0 }, { dx:-1,dy:0 }, { dx:0,dy:1 }, { dx:0,dy:-1 }];
  const curDir    = { dx: en.dx, dy: en.dy };
  let tryOrder    = [curDir, ...dirs.filter(d => !(d.dx === curDir.dx && d.dy === curDir.dy))];

  // Basic chase on higher levels
  if (levelNum > 2 && Math.random() < 0.4) {
    const px = gs.player.x, py = gs.player.y;
    tryOrder.sort((a, b) => {
      const da = Math.abs((en.x + a.dx) - px) + Math.abs((en.y + a.dy) - py);
      const db = Math.abs((en.x + b.dx) - px) + Math.abs((en.y + b.dy) - py);
      return da - db;
    });
  }

  for (const d of tryOrder) {
    const nx = en.x + d.dx;
    const ny = en.y + d.dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (gs.board[ny][nx] !== EMPTY) continue;
    if (gs.bombs.some(b => b.x === nx && b.y === ny)) continue;
    if (gs.enemies.some(e => e !== en && e.x === nx && e.y === ny)) continue;

    en.x = nx; en.y = ny; en.dx = d.dx; en.dy = d.dy;
    break;
  }

  // Touch player
  if (en.x === gs.player.x && en.y === gs.player.y && gs.player.invincible <= 0) {
    gs.player.lives--;
    gs.player.invincible = 120;
    playHurt();
    damageFlash();
    if (gs.player.lives <= 0) triggerGameOver();
  }
}

// =============================================
// VISUAL EFFECTS
// =============================================
function screenShake() {
  const board = document.getElementById('game-board');
  board.classList.remove('shaking');
  void board.offsetWidth; // reflow to restart animation
  board.classList.add('shaking');
  setTimeout(() => board.classList.remove('shaking'), 350);
}

function screenFlash() {
  const fl = document.getElementById('damage-flash');
  fl.style.background = 'rgba(255,100,0,0.25)';
  fl.style.opacity    = '1';
  setTimeout(() => { fl.style.opacity = '0'; }, 200);
}

function damageFlash() {
  const fl = document.getElementById('damage-flash');
  fl.style.background = 'rgba(255,0,60,0.5)';
  fl.style.opacity    = '1';
  setTimeout(() => { fl.style.opacity = '0'; }, 400);
}

function spawnParticles(px, py, color, count) {
  for (let i = 0; i < count; i++) {
    const el    = document.createElement('div');
    el.className = 'particle';
    const angle = Math.random() * Math.PI * 2;
    const dist  = 20 + Math.random() * 40;
    const tx    = Math.cos(angle) * dist;
    const ty    = Math.sin(angle) * dist;
    const size  = 3 + Math.random() * 4;
    el.style.cssText = `
      left:${px}px; top:${py}px;
      width:${size}px; height:${size}px;
      background:${color};
      box-shadow: 0 0 6px ${color};
      --tx:${tx}px; --ty:${ty}px;
      --dur:${0.3 + Math.random() * 0.4}s
    `;
    boardEl.appendChild(el);
    setTimeout(() => el.remove(), 800);
  }
}

function showScorePopup(x, y, text) {
  const el = document.createElement('div');
  el.className   = 'score-popup';
  el.style.left  = x + 'px';
  el.style.top   = y + 'px';
  el.textContent = text;
  boardEl.appendChild(el);
  setTimeout(() => el.remove(), 1000);
}

// =============================================
// WIN / LOSE
// =============================================
function triggerVictory() {
  gameActive = false;
  stopTimers();
  stopMusic();
  playVictory();

  const t = gs.timeElapsed;
  document.getElementById('v-score').textContent = gs.player.score;
  document.getElementById('v-time').textContent  =
    String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  document.getElementById('v-kills').textContent = totalKills;
  document.getElementById('v-level').textContent = levelNum;

  saveScore(gs.player.score);
  setTimeout(() => document.getElementById('victory-screen').classList.remove('hidden'), 500);
}

function triggerGameOver() {
  gameActive = false;
  stopTimers();
  stopMusic();
  playGameOver();

  document.getElementById('go-score').textContent = gs.player.score;
  document.getElementById('go-kills').textContent = totalKills;

  saveScore(gs.player.score);
  setTimeout(() => document.getElementById('gameover-screen').classList.remove('hidden'), 600);
}

// =============================================
// TIMERS
// =============================================
function startTimers() {
  if (timerIntervalId) return;
  timerIntervalId = setInterval(() => {
    if (!isPaused && gameActive) gs.timeElapsed++;
  }, 1000);
}

function stopTimers() {
  clearInterval(timerIntervalId);
  timerIntervalId = null;
}

// =============================================
// MAIN GAME LOOP  (60 FPS)
// =============================================
function gameLoop() {
  if (!gs.isPlaying) return;

  if (!isPaused && gameActive) {
    // --- Input ---
    tryMove();

    // Space: fire once per press
    if (keys['Space'] && !keys['_spacePrev']) tryPlaceBomb();
    keys['_spacePrev'] = keys['Space'];

    // --- Logic ---
    updateBombs();
    updateExplosions();
    updateEnemies();
  }

  // --- Render (always) ---
  renderBoard();
  renderEntities();
  updateHUD();
}

// =============================================
// LEADERBOARD  (localStorage)
// =============================================
function saveScore(score) {
  const raw    = localStorage.getItem('bomskuy_scores');
  const scores = raw ? JSON.parse(raw) : [];

  scores.push({
    name  : playerName,
    score,
    level : levelNum,
    time  : gs.timeElapsed,
    date  : new Date().toLocaleDateString('id-ID'),
  });

  scores.sort((a, b) => b.score - a.score);
  localStorage.setItem('bomskuy_scores', JSON.stringify(scores.slice(0, 10)));
}

function renderLeaderboard() {
  const raw    = localStorage.getItem('bomskuy_scores');
  const scores = raw ? JSON.parse(raw) : [];
  const tbody  = document.getElementById('lb-body');
  tbody.innerHTML = '';

  scores.slice(0, 5).forEach((s, i) => {
    const tr      = document.createElement('tr');
    const medals  = ['🥇', '🥈', '🥉', '4', '5'];
    const classes = ['lb-rank-1', 'lb-rank-2', 'lb-rank-3', '', ''];
    if (classes[i]) tr.className = classes[i];

    const timeStr = s.time
      ? String(Math.floor(s.time / 60)).padStart(2, '0') + ':' + String(s.time % 60).padStart(2, '0')
      : '--';

    tr.innerHTML = `
      <td>${medals[i]}</td>
      <td>${s.name}</td>
      <td>${s.score}</td>
      <td>${timeStr}</td>
    `;
    tbody.appendChild(tr);
  });

  if (!scores.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td colspan="4" style="text-align:center;color:#2a4a6a;padding:8px">BELUM ADA SKOR</td>';
    tbody.appendChild(tr);
  }
}

// =============================================
// SCREEN TRANSITIONS
// =============================================
function showWelcome() {
  stopTimers();
  stopMusic();
  gameActive = false;
  if (gameLoopId) { clearInterval(gameLoopId); gameLoopId = null; }

  document.getElementById('welcome-screen').classList.remove('hidden');
  document.getElementById('game-wrapper').classList.add('hidden');
  renderLeaderboard();
}

function startNewGame() {
  playerName = (
    document.getElementById('player-name-input').value.trim().toUpperCase() || 'PLAYER'
  ).substring(0, 12);

  levelNum = 1;
  initGame(1, false);
  showGameBoard(1);
}

function showGameBoard(level) {
  document.getElementById('welcome-screen').classList.add('hidden');
  document.getElementById('game-wrapper').classList.remove('hidden');
  document.getElementById('victory-screen').classList.add('hidden');
  document.getElementById('gameover-screen').classList.add('hidden');
  document.getElementById('pause-screen').classList.add('hidden');
  document.getElementById('level-banner').classList.remove('hidden');
  document.getElementById('level-banner-num').textContent = 'LEVEL ' + level;

  gameActive = false;
  isPaused   = false;

  clearBoard();

  if (gameLoopId) clearInterval(gameLoopId);
  gameLoopId = setInterval(gameLoop, 1000 / FPS);
}

function nextLevel() {
  document.getElementById('victory-screen').classList.add('hidden');
  levelNum++;
  initGame(levelNum, true); // keep player stats
  stopTimers();
  timerIntervalId = null;
  showGameBoard(levelNum);
}

function restartGame() {
  document.getElementById('gameover-screen').classList.add('hidden');
  levelNum = 1;
  initGame(1, false);
  stopTimers();
  timerIntervalId = null;
  showGameBoard(1);
}

// =============================================
// BUTTON EVENTS
// =============================================
document.getElementById('start-btn').addEventListener('click', startNewGame);

document.getElementById('player-name-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') startNewGame();
});

document.getElementById('next-level-btn').addEventListener('click', nextLevel);
document.getElementById('restart-btn').addEventListener('click', restartGame);
document.getElementById('v-menu-btn').addEventListener('click', showWelcome);
document.getElementById('go-menu-btn').addEventListener('click', showWelcome);
document.getElementById('lb-toggle-btn').addEventListener('click', renderLeaderboard);

// =============================================
// STARFIELD BACKGROUND
// =============================================
(function initStars() {
  const c   = document.getElementById('starfield');
  const ctx = c.getContext('2d');
  c.width   = window.innerWidth;
  c.height  = window.innerHeight;

  const stars = Array.from({ length: 120 }, () => ({
    x : Math.random() * c.width,
    y : Math.random() * c.height,
    r : Math.random() * 1.5 + 0.2,
    o : Math.random(),
    s : Math.random() * 0.005 + 0.002,
  }));

  function draw() {
    ctx.clearRect(0, 0, c.width, c.height);
    stars.forEach(star => {
      star.o += star.s;
      if (star.o > 1 || star.o < 0) star.s *= -1;
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(0,200,255,${star.o * 0.6})`;
      ctx.fill();
    });
    requestAnimationFrame(draw);
  }

  draw();

  window.addEventListener('resize', () => {
    c.width  = window.innerWidth;
    c.height = window.innerHeight;
  });
})();

// =============================================
// BOOT
// =============================================
renderLeaderboard();
