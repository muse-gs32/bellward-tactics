// BELLWARD — Tactics of the Ninth Bell
// An original turn-based tactics game: four bell-wardens hold a drowned
// causeway against the Hollow Choir across three chapters. Pure canvas,
// no assets, no network. Every sprite is drawn, every sound is synthesized.
//
// How a turn works: each hero may move once (terrain costs movement) and
// act once (attack, use a skill, or wait), in any order. Forest and hills
// grant cover; water and broken walls block the way. Enemies answer with
// counterattacks when they can reach you, and the Choir moves as one
// after you end your turn. Heroes gain experience, level up, and carry
// their wounds and growth into the next chapter.

const W = 1280, H = 800;
const COLS = 11, ROWS = 8, TILE = 76;
const BX = 44, BY = 118;                 // board origin
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
canvas.width = W; canvas.height = H;
function fit() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = (W * s) + 'px';
  canvas.style.height = (H * s) + 'px';
  canvas.style.left = ((innerWidth - W * s) / 2) + 'px';
  canvas.style.top = ((innerHeight - H * s) / 2) + 'px';
  canvas.style.position = 'fixed';
}
addEventListener('resize', fit); fit();

// ---------- tiny seeded random (screenshots stay reproducible) ----------
const params = new URLSearchParams(location.search);
let seed = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function ri(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (x, y) => x + ',' + y;

// ---------- synthesized audio ----------
let AC = null, muted = false;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function tone(freq, dur, type, vol, slideTo, delay) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  const t0 = ac.currentTime + (delay || 0);
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  g.gain.setValueAtTime(vol || 0.12, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + dur + 0.02);
}
function noiseBurst(dur, vol, freq) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  const n = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 900;
  const g = ac.createGain(); g.gain.value = vol || 0.15;
  src.connect(f).connect(g).connect(ac.destination); src.start();
}
const sfx = {
  select: () => tone(660, 0.07, 'triangle', 0.07),
  move: () => { tone(220, 0.09, 'sine', 0.05, 180); noiseBurst(0.05, 0.03, 500); },
  sword: () => { noiseBurst(0.14, 0.16, 2600); tone(1180, 0.1, 'sawtooth', 0.04, 420); },
  bow: () => { tone(900, 0.16, 'sine', 0.08, 240); noiseBurst(0.06, 0.05, 1800); },
  fire: () => { noiseBurst(0.4, 0.2, 700); tone(140, 0.4, 'sawtooth', 0.08, 60); },
  heal: () => { tone(523, 0.25, 'sine', 0.09); tone(784, 0.35, 'sine', 0.09, null, 0.12); },
  hurt: () => tone(160, 0.18, 'square', 0.07, 90),
  die: () => { tone(320, 0.5, 'triangle', 0.1, 60); noiseBurst(0.3, 0.1, 400); },
  bell: () => { tone(880, 1.4, 'sine', 0.14); tone(1318, 1.1, 'sine', 0.06); tone(440, 1.6, 'sine', 0.08); },
  level: () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.1, null, i * 0.1)); },
  turn: () => tone(392, 0.18, 'triangle', 0.09),
  error: () => tone(140, 0.15, 'square', 0.06),
  win: () => { [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.5, 'triangle', 0.11, null, i * 0.16)); },
  lose: () => { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.6, 'triangle', 0.11, null, i * 0.22)); },
};

// ---------- terrain ----------
// . plain   f forest(+cover, slow)  h hill(+cover, slow, +range for bow)
// ~ water(blocked)  # broken wall(blocked)  B the Ninth Bell (objective tile)
const TERRAIN = {
  '.': { name: 'Causeway', cost: 1, cover: 0, walk: true },
  'f': { name: 'Reedwood', cost: 2, cover: 2, walk: true },
  'h': { name: 'Barrow Hill', cost: 2, cover: 1, walk: true },
  '~': { name: 'Black Water', cost: 99, cover: 0, walk: false },
  '#': { name: 'Broken Wall', cost: 99, cover: 0, walk: false },
  'B': { name: 'The Ninth Bell', cost: 1, cover: 2, walk: true },
};

// ---------- unit kinds ----------
const KINDS = {
  knight: { label: 'Knight', glyph: 'K', hp: 30, atk: 11, def: 5, move: 4, range: [1, 1], spd: 5,
            skill: 'Bellstroke', skillText: 'Strike for +6 damage. Once per chapter.' },
  archer: { label: 'Archer', glyph: 'A', hp: 21, atk: 10, def: 2, move: 5, range: [2, 3], spd: 8,
            skill: 'Gull Volley', skillText: 'Hit every enemy within 2 tiles for 6. Once per chapter.' },
  mage:   { label: 'Tide-Mage', glyph: 'M', hp: 19, atk: 13, def: 1, move: 4, range: [1, 2], spd: 6,
            skill: 'Drownfire', skillText: 'Blast a 3x3 area for 9. Once per chapter.' },
  cleric: { label: 'Bell-Cleric', glyph: 'C', hp: 23, atk: 7, def: 3, move: 5, range: [1, 2], spd: 7,
            skill: 'Second Peal', skillText: 'Heal all allies within 2 tiles for 12. Once per chapter.' },
  husk:   { label: 'Husk', glyph: 'h', hp: 18, atk: 9, def: 2, move: 4, range: [1, 1], spd: 4 },
  spitter:{ label: 'Spitter', glyph: 's', hp: 15, atk: 10, def: 1, move: 4, range: [2, 3], spd: 6 },
  brute:  { label: 'Drowned Brute', glyph: 'B', hp: 34, atk: 13, def: 4, move: 3, range: [1, 1], spd: 3 },
  wailer: { label: 'Wailer', glyph: 'w', hp: 20, atk: 12, def: 2, move: 5, range: [1, 2], spd: 9 },
  cantor: { label: 'The Hollow Cantor', glyph: '!', hp: 52, atk: 15, def: 5, move: 4, range: [1, 2], spd: 7 },
};
const HERO_DEFS = [
  { kind: 'knight', name: 'Maren', color: '#e8b64c' },
  { kind: 'archer', name: 'Tilo', color: '#7fc97f' },
  { kind: 'mage', name: 'Sef', color: '#6fb7e8' },
  { kind: 'cleric', name: 'Odile', color: '#e8e3d5' },
];

// ---------- chapters ----------
// Maps are read row by row; heroes start on the left, the Choir on the right.
const CHAPTERS = [
  {
    title: 'Chapter I — The Sunken Causeway',
    brief: 'The Choir has come up with the tide. Ring them back into the water.',
    objective: 'Defeat every enemy.',
    map: [
      '....ff....~',
      '..f....#...',
      '....hh..f..',
      '.f...~~....',
      '....f~~..#.',
      '..hh....f..',
      '....f....~.',
      '.f......ff.',
    ],
    heroes: [[0, 2], [0, 4], [1, 3], [0, 6]],
    foes: [['husk', 9, 1], ['husk', 10, 3], ['spitter', 9, 5], ['husk', 8, 6], ['wailer', 10, 6]],
  },
  {
    title: 'Chapter II — Reedwood Ambush',
    brief: 'Something sings between the reeds. Cover is your friend here.',
    objective: 'Defeat every enemy. Forest gives +2 cover.',
    map: [
      '.ff...ff..~',
      '.f..#..f...',
      '...ff...ff.',
      'h..f..#....',
      '....~~..f..',
      '.ff.~~..hh.',
      '...f....f..',
      '..h..ff....',
    ],
    heroes: [[0, 3], [0, 5], [1, 4], [0, 6]],
    foes: [['husk', 8, 1], ['spitter', 10, 2], ['wailer', 7, 4], ['husk', 9, 5],
           ['brute', 10, 6], ['spitter', 8, 7], ['husk', 6, 0]],
  },
  {
    title: 'Chapter III — The Ninth Bell',
    brief: 'The Cantor waits at the bell. End the song before it ends you.',
    objective: 'Defeat the Hollow Cantor and his choir.',
    map: [
      '....#....f.',
      '..f....h...',
      '....ff...#.',
      '.h....B....',
      '....ff.....',
      '..#....h.f.',
      '....f......',
      '.f....#....',
    ],
    heroes: [[0, 2], [0, 5], [1, 3], [0, 4]],
    foes: [['cantor', 9, 3], ['brute', 8, 5], ['wailer', 8, 1], ['spitter', 10, 6],
           ['husk', 7, 3], ['husk', 9, 6], ['wailer', 10, 2]],
  },
];
const DIFFS = [
  { name: 'Story', foeHp: 0.8, foeAtk: -2, note: 'A gentler tide.' },
  { name: 'Warden', foeHp: 1, foeAtk: 0, note: 'The intended fight.' },
  { name: 'Drowned', foeHp: 1.25, foeAtk: 2, note: 'The Choir sings louder.' },
];

// ---------- game state ----------
let screen = 'title';            // title | help | play | chapterEnd | victory | defeat
let diff = 1;
let chapter = 0, turnNo = 1, phase = 'player';   // phase: player | enemy | anim
let grid = [], units = [], heroes = [];
let selected = null, hover = null, mode = 'idle'; // idle | moved | skillAim
let moveTiles = new Map(), attackTiles = new Set();
let log = [], floats = [], particles = [], anims = [];
let banner = null, shake = 0, time = 0, kills = 0, startTime = 0;
let showThreat = false;   // D toggles the Choir's danger zone
let undoStack = null;

function makeUnit(kind, name, side, x, y, color) {
  const k = KINDS[kind];
  return {
    id: Math.random().toString(36).slice(2, 8), kind, name, side, x, y,
    px: x, py: y, color: color || (side === 'foe' ? '#c65b5b' : '#e8b64c'),
    hp: k.hp, maxHp: k.hp, atk: k.atk, def: k.def, move: k.move,
    range: k.range.slice(), spd: k.spd, level: 1, xp: 0,
    moved: false, acted: false, skillUsed: false, alive: true, flash: 0, bob: rnd() * 6,
  };
}
function tileAt(x, y) {
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
  return grid[y][x];
}
function unitAt(x, y) { return units.find(u => u.alive && u.x === x && u.y === y) || null; }
function coverAt(u) { const t = tileAt(u.x, u.y); return t ? TERRAIN[t].cover : 0; }
function effRange(u) {
  const r = u.range.slice();
  if (u.kind === 'archer' && tileAt(u.x, u.y) === 'h') r[1] += 1;   // hill extends bow range
  return r;
}
function say(msg, color) {
  log.unshift({ msg, color: color || '#cfd6e4' });
  if (log.length > 7) log.pop();
  statusEl.textContent = msg;
}
function startCampaign() {
  heroes = HERO_DEFS.map(d => makeUnit(d.kind, d.name, 'hero', 0, 0, d.color));
  chapter = 0; kills = 0; startTime = performance.now();
  startChapter(0);
}
function startChapter(idx) {
  chapter = idx;
  const ch = CHAPTERS[idx];
  grid = ch.map.map(row => row.split(''));
  units = [];
  heroes.forEach((h, i) => {
    h.x = ch.heroes[i][0]; h.y = ch.heroes[i][1]; h.px = h.x; h.py = h.y;
    h.moved = h.acted = h.skillUsed = false;
    if (!h.alive) { h.alive = true; h.hp = Math.ceil(h.maxHp / 2); }  // carried back, half strength
    else if (idx > 0) h.hp = Math.min(h.maxHp, h.hp + Math.ceil(h.maxHp * 0.4)); // rest between chapters
    units.push(h);
  });
  const d = DIFFS[diff];
  ch.foes.forEach(([kind, x, y]) => {
    const u = makeUnit(kind, KINDS[kind].label, 'foe', x, y);
    u.maxHp = Math.round(u.maxHp * d.foeHp); u.hp = u.maxHp;
    u.atk = Math.max(1, u.atk + d.foeAtk);
    units.push(u);
  });
  turnNo = 1; phase = 'player'; selected = null; mode = 'idle'; undoStack = null;
  log = []; floats = []; particles = []; anims = [];
  screen = 'play';
  showBanner(ch.title, ch.objective);
  say(ch.brief, '#e8d9a8');
  say('Your turn. Click a hero to move and act.', '#9fd49f');
  sfx.bell();
}
function showBanner(title, sub) { banner = { title, sub: sub || '', t: 0 }; }

// ---------- movement: Dijkstra over terrain costs ----------
function reachable(u) {
  const best = new Map([[key(u.x, u.y), { x: u.x, y: u.y, cost: 0, from: null }]]);
  const frontier = [{ x: u.x, y: u.y, cost: 0 }];
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost);
    const cur = frontier.shift();
    if (cur.cost > best.get(key(cur.x, cur.y)).cost) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      const t = tileAt(nx, ny);
      if (!t || !TERRAIN[t].walk) continue;
      const occ = unitAt(nx, ny);
      if (occ && occ.side !== u.side) continue;              // cannot pass through enemies
      const cost = cur.cost + TERRAIN[t].cost;
      if (cost > u.move) continue;
      const prev = best.get(key(nx, ny));
      if (!prev || cost < prev.cost) {
        best.set(key(nx, ny), { x: nx, y: ny, cost, from: key(cur.x, cur.y) });
        frontier.push({ x: nx, y: ny, cost });
      }
    }
  }
  // you may pass through allies but not stop on anyone
  for (const [k, v] of [...best]) {
    const occ = unitAt(v.x, v.y);
    if (occ && occ !== u) best.delete(k);
  }
  return best;
}
function pathTo(u, tx, ty) {
  const reach = reachable(u);
  let node = reach.get(key(tx, ty));
  if (!node) return null;
  const path = [];
  while (node) { path.unshift({ x: node.x, y: node.y }); node = node.from ? reach.get(node.from) : null; }
  return path;
}
function targetsFrom(u, x, y) {
  const [lo, hi] = effRange({ ...u, x, y });
  return units.filter(v => v.alive && v.side !== u.side && dist({ x, y }, v) >= lo && dist({ x, y }, v) <= hi);
}
function refreshHighlights() {
  moveTiles = new Map(); attackTiles = new Set();
  if (!selected || phase !== 'player') return;
  if (!selected.moved) moveTiles = reachable(selected);
  if (!selected.acted) {
    for (const v of targetsFrom(selected, selected.x, selected.y)) attackTiles.add(key(v.x, v.y));
  }
}
function damageOf(att, def, bonus) {
  const raw = att.atk + (bonus || 0) - def.def - coverAt(def);
  return Math.max(1, raw + ri(-1, 1));
}
function forecast(att, def) {
  const dmg = Math.max(1, att.atk - def.def - coverAt(def));
  const [lo, hi] = effRange(def);
  const d = dist(att, def);
  const counter = def.alive && d >= lo && d <= hi && def.hp > dmg;
  const cdmg = counter ? Math.max(1, def.atk - att.def - coverAt(att)) : 0;
  return { dmg, counter, cdmg, lethal: dmg >= def.hp };
}

// ---------- actions ----------
function floatText(x, y, text, color, big) {
  floats.push({ x, y, text, color, t: 0, big: !!big });
}
function burst(x, y, color, n, speed) {
  for (let i = 0; i < (n || 14); i++) {
    const a = rnd() * Math.PI * 2, s = (0.4 + rnd()) * (speed || 90);
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, t: 0, life: 0.5 + rnd() * 0.5, color, r: 2 + rnd() * 3 });
  }
}
const center = (x, y) => ({ x: BX + x * TILE + TILE / 2, y: BY + y * TILE + TILE / 2 });

function animateMove(u, path, done) {
  if (!path || path.length < 2) { if (done) done(); return; }
  anims.push({ type: 'move', u, path, i: 0, t: 0, done });
}
function gainXp(u, amount) {
  if (u.side !== 'hero' || !u.alive) return;
  u.xp += amount;
  while (u.xp >= 100) {
    u.xp -= 100; u.level++;
    u.maxHp += 4; u.hp = Math.min(u.maxHp, u.hp + 8);
    u.atk += 2; if (u.level % 2 === 0) u.def += 1;
    const c = center(u.x, u.y);
    floatText(c.x, c.y - 46, 'LEVEL ' + u.level + '!', '#ffd76a', true);
    burst(c.x, c.y, '#ffd76a', 26, 120);
    say(u.name + ' reaches level ' + u.level + '!', '#ffd76a');
    sfx.level();
  }
}
function hurt(def, dmg, att) {
  def.hp -= dmg; def.flash = 0.25;
  const c = center(def.x, def.y);
  floatText(c.x, c.y - 40, '-' + dmg, def.side === 'hero' ? '#ff9a8a' : '#ffe08a', dmg >= 12);
  burst(c.x, c.y, def.side === 'hero' ? '#ff8a7a' : '#ffd76a', 10, 80);
  if (def.hp <= 0) {
    def.hp = 0; def.alive = false;
    burst(c.x, c.y, '#9fb4d8', 30, 130);
    floatText(c.x, c.y - 58, def.side === 'foe' ? 'SILENCED' : 'FALLEN', '#ffffff', true);
    say(def.name + (def.side === 'foe' ? ' is silenced.' : ' has fallen!'), def.side === 'foe' ? '#9fd49f' : '#ff9a8a');
    sfx.die();
    if (def.side === 'foe') { kills++; if (att) gainXp(att, def.kind === 'cantor' ? 120 : 45); }
    if (selected === def) { selected = null; mode = 'idle'; }
  } else {
    sfx.hurt();
    if (att && att.side === 'hero') gainXp(att, 18);
  }
  shake = Math.max(shake, dmg >= 12 ? 5 : 2);
}
function doAttack(att, def, bonus, done) {
  const c = center(def.x, def.y);
  if (att.kind === 'archer' || att.kind === 'spitter') sfx.bow();
  else if (att.kind === 'mage' || att.kind === 'wailer' || att.kind === 'cantor') sfx.fire();
  else sfx.sword();
  anims.push({ type: 'lunge', u: att, tx: def.x, ty: def.y, t: 0, done: () => {
    const dmg = damageOf(att, def, bonus);
    say(att.name + ' hits ' + def.name + ' for ' + dmg + '.', att.side === 'hero' ? '#dfe8ff' : '#ffc9b8');
    hurt(def, dmg, att);
    // counterattack if the defender survives and can reach back
    const [lo, hi] = effRange(def);
    const d = dist(att, def);
    if (def.alive && att.alive && d >= lo && d <= hi) {
      setTimeout(() => {
        if (!def.alive || !att.alive) { if (done) done(); return; }
        anims.push({ type: 'lunge', u: def, tx: att.x, ty: att.y, t: 0, done: () => {
          const cd = damageOf(def, att, -2);
          say(def.name + ' counters for ' + cd + '.', '#c9d4ea');
          hurt(att, cd, def);
          checkEnd();
          if (done) done();
        } });
      }, 260);
    } else {
      checkEnd();
      if (done) done();
    }
  } });
}
function useSkill(u, target) {
  u.skillUsed = true; u.acted = true; mode = 'idle';
  const c = center(u.x, u.y);
  if (u.kind === 'knight') {
    say(u.name + ' rings the Bellstroke!', '#ffd76a');
    sfx.bell();
    doAttack(u, target, 6, () => afterAction(u));
    return;
  }
  if (u.kind === 'archer') {
    say(u.name + ' looses a Gull Volley!', '#bfe8bf');
    sfx.bow();
    units.filter(v => v.alive && v.side === 'foe' && dist(u, v) <= 2)
      .forEach(v => hurt(v, 6, u));
    burst(c.x, c.y, '#bfe8bf', 22, 150);
  } else if (u.kind === 'mage') {
    say(u.name + ' calls Drownfire!', '#9fd0ff');
    sfx.fire(); shake = 7;
    const tc = center(target.x, target.y);
    burst(tc.x, tc.y, '#ff9a5c', 40, 170);
    units.filter(v => v.alive && Math.abs(v.x - target.x) <= 1 && Math.abs(v.y - target.y) <= 1)
      .forEach(v => hurt(v, v.side === 'foe' ? 9 : 4, u));
  } else if (u.kind === 'cleric') {
    say(u.name + ' sounds the Second Peal!', '#fff3c9');
    sfx.heal(); sfx.bell();
    heroes.filter(h => h.alive && dist(u, h) <= 2).forEach(h => {
      const healed = Math.min(12, h.maxHp - h.hp);
      h.hp += healed;
      const hc = center(h.x, h.y);
      floatText(hc.x, hc.y - 40, '+' + healed, '#9fe8a8', true);
      burst(hc.x, hc.y, '#c9ffd0', 12, 60);
    });
    gainXp(u, 25);
  }
  checkEnd();
  afterAction(u);
}
function afterAction(u) {
  if (screen !== 'play') return;
  if (u.moved && u.acted) { selected = null; mode = 'idle'; }
  refreshHighlights();
  if (phase === 'player' && heroes.every(h => !h.alive || (h.moved && h.acted))) {
    say('All wardens have acted. End your turn when ready.', '#e8d9a8');
  }
}
function checkEnd() {
  if (screen !== 'play') return;
  const foesLeft = units.some(u => u.alive && u.side === 'foe');
  const heroesLeft = heroes.some(h => h.alive);
  if (!heroesLeft) {
    screen = 'defeat'; sfx.lose();
    showBanner('THE BELL FALLS SILENT', 'The tide takes the causeway…');
  } else if (!foesLeft) {
    if (chapter >= CHAPTERS.length - 1) {
      screen = 'victory'; sfx.win(); sfx.bell();
      showBanner('THE NINTH BELL RINGS', 'The Choir is only weather now.');
    } else {
      screen = 'chapterEnd'; sfx.win();
      showBanner('CHAPTER CLEARED', 'The wardens rest, mend, and walk on.');
    }
  }
}

// ---------- enemy phase ----------
function endPlayerTurn() {
  if (phase !== 'player' || screen !== 'play') return;
  phase = 'enemy'; selected = null; mode = 'idle'; undoStack = null;
  refreshHighlights();
  showBanner('THE CHOIR MOVES', 'Turn ' + turnNo);
  sfx.turn();
  const queue = units.filter(u => u.alive && u.side === 'foe')
    .sort((a, b) => b.spd - a.spd);
  let i = 0;
  const step = () => {
    if (screen !== 'play') return;
    if (i >= queue.length) {
      turnNo++;
      phase = 'player';
      heroes.forEach(h => { h.moved = false; h.acted = false; });
      showBanner('WARDENS, TO ARMS', 'Turn ' + turnNo);
      say('Turn ' + turnNo + ' — your move.', '#9fd49f');
      sfx.turn();
      return;
    }
    const foe = queue[i++];
    if (!foe.alive) { step(); return; }
    enemyAct(foe, () => setTimeout(step, 180));
  };
  setTimeout(step, 650);
}
// The Choir's brain: prefer a kill, then the softest target it can reach;
// archers keep their distance, brutes walk straight at the nearest warden,
// the Cantor favours whoever stands on cover-free ground.
function enemyAct(foe, done) {
  const reach = reachable(foe);
  let best = null;
  for (const tile of reach.values()) {
    for (const hero of heroes.filter(h => h.alive)) {
      const [lo, hi] = effRange({ ...foe, x: tile.x, y: tile.y });
      const d = Math.abs(tile.x - hero.x) + Math.abs(tile.y - hero.y);
      if (d < lo || d > hi) continue;
      const dmg = Math.max(1, foe.atk - hero.def - coverAt(hero));
      let score = dmg * 3 + (dmg >= hero.hp ? 100 : 0) - hero.hp * 0.4;
      score += TERRAIN[tileAt(tile.x, tile.y)].cover * 4;      // prefer covered ground
      score -= tile.cost * 0.5;
      if (foe.range[0] > 1) score += d * 2;                    // ranged foes keep spacing
      if (!best || score > best.score) best = { score, tile, hero };
    }
  }
  if (best) {
    const path = pathTo(foe, best.tile.x, best.tile.y);
    foe.x = best.tile.x; foe.y = best.tile.y;
    animateMove(foe, path, () => {
      if (best.hero.alive) doAttack(foe, best.hero, 0, done);
      else done();
    });
    return;
  }
  // nobody in reach: advance toward the nearest hero, favouring cover
  const alive = heroes.filter(h => h.alive);
  if (!alive.length) { done(); return; }
  let bestTile = { x: foe.x, y: foe.y }, bestScore = -1e9;
  for (const tile of reach.values()) {
    const nearest = Math.min(...alive.map(h => Math.abs(tile.x - h.x) + Math.abs(tile.y - h.y)));
    const score = -nearest * 10 + TERRAIN[tileAt(tile.x, tile.y)].cover * 3 - tile.cost;
    if (score > bestScore) { bestScore = score; bestTile = tile; }
  }
  const path = pathTo(foe, bestTile.x, bestTile.y);
  foe.x = bestTile.x; foe.y = bestTile.y;
  animateMove(foe, path, done);
}
function selectUnit(u) {
  selected = u; mode = 'idle';
  refreshHighlights();
  sfx.select();
  say(u.name + ' the ' + KINDS[u.kind].label + ' — ' +
      (u.moved ? 'moved' : 'may move ' + u.move) + ', ' +
      (u.acted ? 'has acted.' : 'may act.'), '#dfe8ff');
}

// ---------- input ----------
const buttons = [];
function button(id, x, y, w, h, label, enabled, primary) {
  buttons.push({ id, x, y, w, h, label, enabled: enabled !== false, primary: !!primary });
}
function toGame(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
function tileFromPoint(p) {
  const x = Math.floor((p.x - BX) / TILE), y = Math.floor((p.y - BY) / TILE);
  return (x >= 0 && y >= 0 && x < COLS && y < ROWS) ? { x, y } : null;
}
canvas.addEventListener('pointermove', e => { hover = toGame(e); });
canvas.addEventListener('pointerdown', e => {
  audio();
  const p = toGame(e);
  for (const b of buttons) {
    if (b.enabled && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      pressButton(b.id);
      return;
    }
  }
  if (screen !== 'play' || phase !== 'player') return;
  const t = tileFromPoint(p);
  if (!t) return;
  clickTile(t.x, t.y);
});
function pressButton(id) {
  if (id === 'start') { sfx.bell(); startCampaign(); }
  else if (id === 'help') { screen = 'help'; sfx.select(); }
  else if (id === 'back') { screen = 'title'; sfx.select(); }
  else if (id.startsWith('diff')) { diff = parseInt(id.slice(4), 10); sfx.select(); }
  else if (id === 'endTurn') endPlayerTurn();
  else if (id === 'wait' && selected) {
    selected.moved = true; selected.acted = true;
    say(selected.name + ' holds position.', '#cfd6e4');
    sfx.move(); afterAction(selected);
  } else if (id === 'skill' && selected && !selected.skillUsed && !selected.acted) {
    if (selected.kind === 'cleric' || selected.kind === 'archer') useSkill(selected, selected);
    else { mode = 'skillAim'; say('Choose a target for ' + KINDS[selected.kind].skill + '.', '#ffd76a'); sfx.select(); }
  } else if (id === 'undo' && undoStack) {
    const u = undoStack.u;
    u.x = undoStack.x; u.y = undoStack.y; u.px = u.x; u.py = u.y; u.moved = false;
    undoStack = null; mode = 'idle';
    say(u.name + ' steps back.', '#cfd6e4');
    refreshHighlights(); sfx.move();
  } else if (id === 'nextChapter') { startChapter(chapter + 1); }
  else if (id === 'retry') { heroes.forEach(h => { h.hp = h.maxHp; h.alive = true; }); startChapter(chapter); }
  else if (id === 'again') { screen = 'title'; }
  else if (id === 'mute') { muted = !muted; if (!muted) sfx.select(); }
}
function clickTile(x, y) {
  const u = unitAt(x, y);
  // skill aiming first
  if (selected && mode === 'skillAim') {
    if (selected.kind === 'knight' && u && u.side === 'foe' && dist(selected, u) === 1) {
      undoStack = null; useSkill(selected, u); return;
    }
    if (selected.kind === 'mage' && dist(selected, { x, y }) <= 3) {
      undoStack = null; useSkill(selected, { x, y }); return;
    }
    mode = 'idle'; say('Skill cancelled.', '#cfd6e4'); return;
  }
  // attack a highlighted enemy
  if (selected && !selected.acted && u && u.side === 'foe' && attackTiles.has(key(x, y))) {
    const att = selected;
    att.acted = true; undoStack = null;
    doAttack(att, u, 0, () => afterAction(att));
    refreshHighlights();
    return;
  }
  // move to a highlighted tile
  if (selected && !selected.moved && moveTiles.has(key(x, y)) && !(u && u !== selected)) {
    const mover = selected;
    undoStack = { u: mover, x: mover.x, y: mover.y };
    const path = pathTo(mover, x, y);
    mover.x = x; mover.y = y; mover.moved = true;
    sfx.move();
    animateMove(mover, path, () => refreshHighlights());
    refreshHighlights();
    return;
  }
  // select a hero
  if (u && u.side === 'hero') {
    if (u.moved && u.acted) { say(u.name + ' has finished this turn.', '#8fa0bd'); sfx.error(); return; }
    selectUnit(u);
    return;
  }
  if (u && u.side === 'foe') {
    say(u.name + ' — HP ' + u.hp + '/' + u.maxHp + ', ATK ' + u.atk + ', DEF ' + u.def +
        ', range ' + u.range[0] + '-' + u.range[1] + '.', '#ffc9b8');
    sfx.select();
    return;
  }
  selected = null; mode = 'idle'; refreshHighlights();
}
addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') {
    if (screen === 'title') pressButton('start');
    else if (screen === 'play' && phase === 'player') endPlayerTurn();
    else if (screen === 'chapterEnd') pressButton('nextChapter');
  } else if (e.key === 'Escape') {
    if (screen === 'help') screen = 'title';
    else { selected = null; mode = 'idle'; refreshHighlights(); }
  } else if (e.key === 'm' || e.key === 'M') pressButton('mute');
  else if (e.key === 'd' || e.key === 'D') {
    showThreat = !showThreat;
    say(showThreat ? 'Danger zone shown — every tile the Choir can strike next turn.'
                   : 'Danger zone hidden.', '#ffb3a0');
    sfx.select();
  }
  else if ((e.key === 'u' || e.key === 'U') && undoStack) pressButton('undo');
  else if (screen === 'play' && phase === 'player' && ['1', '2', '3', '4'].includes(e.key)) {
    const h = heroes[parseInt(e.key, 10) - 1];
    if (h && h.alive && !(h.moved && h.acted)) selectUnit(h);
  }
});

// ---------- drawing helpers ----------
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color, align, weight) {
  ctx.font = (weight || '600') + ' ' + size + 'px Georgia, "Times New Roman", serif';
  ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function drawBackdrop() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#171c30'); g.addColorStop(0.55, '#10131f'); g.addColorStop(1, '#0b0e18');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // a low moon and slow drifting mist bands
  const mg = ctx.createRadialGradient(1140, 86, 6, 1140, 86, 130);
  mg.addColorStop(0, 'rgba(240,236,210,0.9)');
  mg.addColorStop(0.25, 'rgba(220,220,190,0.28)');
  mg.addColorStop(1, 'rgba(220,220,190,0)');
  ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(1140, 86, 130, 0, 7); ctx.fill();
  ctx.fillStyle = '#efe9cf'; ctx.beginPath(); ctx.arc(1140, 86, 30, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(180,190,220,0.05)';
  for (let i = 0; i < 4; i++) {
    const y = 150 + i * 170 + Math.sin(time * 0.25 + i * 2) * 10;
    ctx.beginPath(); ctx.ellipse(640, y, 760, 34, 0, 0, 7); ctx.fill();
  }
  // distant drowned rooftops
  ctx.fillStyle = 'rgba(24,30,52,0.55)';
  for (let i = 0; i < 7; i++) {
    const x = i * 160 - 30, hgt = 30 + ((i * 37) % 26);
    ctx.fillRect(x, 108 - hgt, 110, hgt);
    ctx.beginPath();
    ctx.moveTo(x - 8, 108 - hgt); ctx.lineTo(x + 55, 78 - hgt); ctx.lineTo(x + 118, 108 - hgt);
    ctx.closePath(); ctx.fill();
  }
}
function drawTile(x, y) {
  const t = grid[y][x];
  const px = BX + x * TILE, py = BY + y * TILE;
  const checker = (x + y) % 2 === 0;
  const base = { '.': checker ? '#3d4a63' : '#36425a', 'f': '#2e4a3a', 'h': '#5a5138',
                 '~': '#1d3350', '#': '#2c2f3a', 'B': '#6a5a34' }[t];
  ctx.fillStyle = base;
  rr(px + 1, py + 1, TILE - 2, TILE - 2, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.stroke();
  const cx = px + TILE / 2, cy = py + TILE / 2;
  if (t === 'f') {                                   // reedwood: layered fronds
    for (let i = -1; i <= 1; i++) {
      ctx.strokeStyle = i === 0 ? '#5da873' : '#477f57';
      ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + i * 14, cy + 24);
      ctx.quadraticCurveTo(cx + i * 18, cy - 4, cx + i * 10, cy - 26);
      ctx.stroke();
    }
    ctx.fillStyle = '#8fd0a0';
    ctx.beginPath(); ctx.arc(cx, cy - 28, 4, 0, 7); ctx.fill();
  } else if (t === 'h') {                            // barrow hill
    ctx.fillStyle = 'rgba(232,214,160,0.5)';
    ctx.beginPath(); ctx.ellipse(cx, cy + 12, 26, 12, 0, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = 'rgba(255,244,200,0.65)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx - 14, cy + 4); ctx.lineTo(cx, cy - 14); ctx.lineTo(cx + 14, cy + 4); ctx.stroke();
  } else if (t === '~') {                            // black water
    ctx.strokeStyle = 'rgba(140,190,235,0.55)'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const wy = cy - 14 + i * 14, off = Math.sin(time * 2 + x + i * 2) * 4;
      ctx.beginPath();
      ctx.moveTo(px + 12 + off, wy);
      ctx.quadraticCurveTo(cx + off, wy - 6, px + TILE - 12 + off, wy);
      ctx.stroke();
    }
  } else if (t === '#') {                            // broken wall
    ctx.fillStyle = '#454a5c';
    ctx.fillRect(px + 10, py + 26, TILE - 20, 30);
    ctx.fillStyle = '#565d72';
    ctx.fillRect(px + 10, py + 18, 18, 12); ctx.fillRect(px + 42, py + 14, 20, 16);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px + 12, py + 41); ctx.lineTo(px + TILE - 12, py + 41); ctx.stroke();
  } else if (t === 'B') {                            // the Ninth Bell
    ctx.strokeStyle = '#8a6f3a'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(cx - 22, cy + 26); ctx.lineTo(cx - 22, cy - 22);
    ctx.moveTo(cx + 22, cy + 26); ctx.lineTo(cx + 22, cy - 22);
    ctx.moveTo(cx - 26, cy - 22); ctx.lineTo(cx + 26, cy - 22); ctx.stroke();
    const swing = Math.sin(time * 1.6) * 0.12;
    ctx.save(); ctx.translate(cx, cy - 20); ctx.rotate(swing);
    const bg = ctx.createLinearGradient(-14, 0, 14, 0);
    bg.addColorStop(0, '#a87f34'); bg.addColorStop(0.5, '#f2d07a'); bg.addColorStop(1, '#a87f34');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-6, 0); ctx.quadraticCurveTo(-16, 16, -17, 28);
    ctx.lineTo(17, 28); ctx.quadraticCurveTo(16, 16, 6, 0);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 32, 5, 0, 7); ctx.fill();
    ctx.restore();
  } else {                                           // causeway stones
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.beginPath(); ctx.ellipse(cx - 14, cy + 14, 12, 5, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + 16, cy - 12, 9, 4, 0, 0, 7); ctx.fill();
  }
}

// Each unit is a little painted figure: cloak, hood or helm, and the tool
// of its trade. Foes are hollow — dark bodies, pale masks, no faces.
function drawUnit(u) {
  const c = center(u.px, u.py);
  const bobY = Math.sin(time * 2.4 + u.bob) * 2;
  const done = u.side === 'hero' && u.moved && u.acted && phase === 'player';
  ctx.save();
  if (done) ctx.globalAlpha = 0.55;
  // ground shadow + side ring
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(c.x, c.y + 26, 22, 7, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = u.side === 'hero' ? 'rgba(255,215,106,0.85)' : 'rgba(255,110,90,0.8)';
  ctx.lineWidth = selected === u ? 4 : 2.5;
  ctx.beginPath(); ctx.ellipse(c.x, c.y + 26, 24, 8, 0, 0, 7); ctx.stroke();
  if (selected === u) {
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.5 + Math.sin(time * 6) * 0.3) + ')';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(c.x, c.y + 26, 29, 10, 0, 0, 7); ctx.stroke();
  }
  const body = u.flash > 0 ? '#ffffff' : (u.side === 'hero' ? u.color : '#3a3049');
  const dark = u.side === 'hero' ? shade(u.color, -45) : '#241d33';
  const y0 = c.y + bobY;
  // cloak / robe
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(c.x, y0 - 26);
  ctx.quadraticCurveTo(c.x + 17, y0 - 8, c.x + 15, y0 + 24);
  ctx.quadraticCurveTo(c.x, y0 + 29, c.x - 15, y0 + 24);
  ctx.quadraticCurveTo(c.x - 17, y0 - 8, c.x, y0 - 26);
  ctx.fill();
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.moveTo(c.x, y0 - 26);
  ctx.quadraticCurveTo(c.x + 9, y0 - 6, c.x + 8, y0 + 25);
  ctx.quadraticCurveTo(c.x, y0 + 28, c.x - 2, y0 + 25);
  ctx.quadraticCurveTo(c.x - 6, y0 - 6, c.x, y0 - 26);
  ctx.fill();
  // head: hero skin / foe mask
  ctx.fillStyle = u.flash > 0 ? '#fff' : (u.side === 'hero' ? '#f0c8a0' : '#ddd6c4');
  ctx.beginPath(); ctx.arc(c.x, y0 - 30, 10, 0, 7); ctx.fill();
  if (u.side === 'foe') {
    ctx.fillStyle = '#191423';
    ctx.beginPath(); ctx.arc(c.x - 4, y0 - 31, 2.4, 0, 7); ctx.arc(c.x + 4, y0 - 31, 2.4, 0, 7); ctx.fill();
    ctx.fillRect(c.x - 3, y0 - 24, 6, 2.5);
  } else {
    ctx.fillStyle = '#2c2434';
    ctx.beginPath(); ctx.arc(c.x - 3.5, y0 - 31, 1.7, 0, 7); ctx.arc(c.x + 3.5, y0 - 31, 1.7, 0, 7); ctx.fill();
  }
  drawGear(u, c.x, y0);
  ctx.restore();
  // name + hp bar
  text(u.side === 'hero' ? u.name : KINDS[u.kind].label.split(' ').pop(),
       c.x, c.y - 52 + bobY, 13, u.side === 'hero' ? '#ffe9b0' : '#ffb3a0', 'center', '700');
  const bw = 46, frac = clamp(u.hp / u.maxHp, 0, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; rr(c.x - bw / 2, c.y + 32, bw, 7, 3); ctx.fill();
  ctx.fillStyle = frac > 0.5 ? '#7fd67f' : frac > 0.25 ? '#e8c85a' : '#e86a5a';
  if (frac > 0) { rr(c.x - bw / 2 + 1, c.y + 33, (bw - 2) * frac, 5, 2); ctx.fill(); }
  text(u.hp + '', c.x, c.y + 46, 11, '#e8ecf6', 'center', '700');
  if (u.side === 'hero' && !u.skillUsed) {
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath(); ctx.arc(c.x + 20, c.y - 44 + bobY, 4, 0, 7); ctx.fill();
  }
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp(((n >> 8) & 255) + amt, 0, 255), b = clamp((n & 255) + amt, 0, 255);
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}
function drawGear(u, x, y) {
  ctx.lineCap = 'round';
  if (u.kind === 'knight') {
    ctx.fillStyle = '#c9d2e0';                       // helm plume + shield
    ctx.beginPath(); ctx.arc(x, y - 34, 10, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#e86a5a'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(x, y - 44); ctx.quadraticCurveTo(x + 10, y - 48, x + 13, y - 38); ctx.stroke();
    ctx.fillStyle = '#8fa3c4';
    ctx.beginPath(); ctx.moveTo(x - 20, y - 12); ctx.lineTo(x - 6, y - 12);
    ctx.lineTo(x - 7, y + 8); ctx.lineTo(x - 13, y + 16); ctx.lineTo(x - 19, y + 8);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#e8ecf6'; ctx.lineWidth = 3.5;  // sword
    ctx.beginPath(); ctx.moveTo(x + 13, y - 4); ctx.lineTo(x + 26, y - 24); ctx.stroke();
  } else if (u.kind === 'archer') {
    ctx.strokeStyle = '#4a7a4a'; ctx.lineWidth = 5;    // hood
    ctx.beginPath(); ctx.arc(x, y - 32, 11, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
    ctx.strokeStyle = '#a8793f'; ctx.lineWidth = 3.5;  // bow
    ctx.beginPath(); ctx.arc(x + 18, y - 8, 17, -1.2, 1.2); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,240,230,0.8)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 18 + Math.cos(-1.2) * 17, y - 8 + Math.sin(-1.2) * 17);
    ctx.lineTo(x + 18 + Math.cos(1.2) * 17, y - 8 + Math.sin(1.2) * 17);
    ctx.stroke();
  } else if (u.kind === 'mage') {
    ctx.fillStyle = '#3a6ea8';                          // pointed hat
    ctx.beginPath(); ctx.moveTo(x - 13, y - 36); ctx.lineTo(x + 4, y - 60); ctx.lineTo(x + 13, y - 36);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#7a5a34'; ctx.lineWidth = 3.5;   // staff
    ctx.beginPath(); ctx.moveTo(x + 17, y + 20); ctx.lineTo(x + 20, y - 30); ctx.stroke();
    const glow = 0.6 + Math.sin(time * 5) * 0.4;
    ctx.fillStyle = 'rgba(120,200,255,' + glow + ')';
    ctx.beginPath(); ctx.arc(x + 20, y - 35, 6, 0, 7); ctx.fill();
  } else if (u.kind === 'cleric') {
    ctx.strokeStyle = '#c9a84c'; ctx.lineWidth = 3;     // bell on a crozier
    ctx.beginPath(); ctx.moveTo(x + 17, y + 20); ctx.lineTo(x + 17, y - 34); ctx.stroke();
    ctx.fillStyle = '#f2d07a';
    ctx.beginPath(); ctx.moveTo(x + 10, y - 26);
    ctx.quadraticCurveTo(x + 17, y - 40, x + 24, y - 26);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff6dd';
    ctx.beginPath(); ctx.arc(x, y - 38, 12, Math.PI, 0); ctx.fill();  // veil
  } else if (u.kind === 'brute' || u.kind === 'cantor') {
    ctx.strokeStyle = '#191423'; ctx.lineWidth = 6;     // antler crown
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(x + s * 7, y - 38);
      ctx.quadraticCurveTo(x + s * 18, y - 52, x + s * 15, y - 62); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + s * 13, y - 50); ctx.lineTo(x + s * 22, y - 54); ctx.stroke();
    }
    if (u.kind === 'cantor') {
      ctx.strokeStyle = '#c65b5b'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, y - 12, 8 + Math.sin(time * 4) * 2, 0, 7); ctx.stroke();
    }
  } else {
    ctx.strokeStyle = '#5a4a6e'; ctx.lineWidth = 4;     // foe claws / spines
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(x + s * 12, y - 6);
      ctx.quadraticCurveTo(x + s * 24, y + 2, x + s * 20, y + 14); ctx.stroke();
    }
  }
}

// ---------- HUD ----------
function drawButton(b) {
  const hov = hover && hover.x >= b.x && hover.x <= b.x + b.w && hover.y >= b.y && hover.y <= b.y + b.h;
  ctx.fillStyle = !b.enabled ? 'rgba(50,56,76,0.6)'
    : b.primary ? (hov ? '#c9962e' : '#a87c24')
    : (hov ? 'rgba(84,98,132,0.95)' : 'rgba(58,68,96,0.9)');
  rr(b.x, b.y, b.w, b.h, 9); ctx.fill();
  ctx.strokeStyle = b.primary ? '#f2d07a' : 'rgba(200,212,240,0.35)';
  ctx.lineWidth = 1.5; ctx.stroke();
  text(b.label, b.x + b.w / 2, b.y + b.h / 2 + 1, 17,
       b.enabled ? '#f4ecd8' : '#77839e', 'center', '700');
}
function drawBoard() {
  // board frame
  ctx.fillStyle = 'rgba(16,20,36,0.85)';
  rr(BX - 12, BY - 12, COLS * TILE + 24, ROWS * TILE + 24, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(200,170,90,0.4)'; ctx.lineWidth = 2; ctx.stroke();
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(x, y);
  // movement + attack highlights
  if (phase === 'player') {
    for (const t of moveTiles.values()) {
      if (selected && t.x === selected.x && t.y === selected.y) continue;
      ctx.fillStyle = 'rgba(110,180,255,0.30)';
      rr(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6, 8); ctx.fill();
      ctx.fillStyle = 'rgba(190,225,255,0.9)';
      ctx.beginPath(); ctx.arc(BX + t.x * TILE + TILE / 2, BY + t.y * TILE + TILE / 2, 5, 0, 7); ctx.fill();
    }
    for (const k of attackTiles) {
      const [x, y] = k.split(',').map(Number);
      ctx.fillStyle = 'rgba(255,80,60,' + (0.22 + Math.sin(time * 6) * 0.08) + ')';
      rr(BX + x * TILE + 3, BY + y * TILE + 3, TILE - 6, TILE - 6, 8); ctx.fill();
      ctx.strokeStyle = 'rgba(255,120,90,0.9)'; ctx.lineWidth = 2.5; ctx.stroke();
    }
    if (mode === 'skillAim' && selected) {
      const r = selected.kind === 'mage' ? 3 : 1;
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
        if (dist(selected, { x, y }) <= r) {
          ctx.fillStyle = 'rgba(255,200,80,0.20)';
          rr(BX + x * TILE + 3, BY + y * TILE + 3, TILE - 6, TILE - 6, 8); ctx.fill();
        }
      }
    }
  }
  // danger zone: every tile a foe could attack after moving
  if (showThreat && phase === 'player') {
    const danger = new Set();
    for (const foe of units.filter(u => u.alive && u.side === 'foe')) {
      const [lo, hi] = foe.range;
      for (const t of reachable(foe).values()) {
        for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
          const d = Math.abs(x - t.x) + Math.abs(y - t.y);
          if (d >= lo && d <= hi) danger.add(key(x, y));
        }
      }
    }
    for (const k of danger) {
      const [x, y] = k.split(',').map(Number);
      ctx.fillStyle = 'rgba(255,60,60,0.16)';
      ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4);
    }
  }
  // hover forecast
  const ht = hover ? tileFromPoint(hover) : null;
  if (ht && phase === 'player') {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2;
    rr(BX + ht.x * TILE + 2, BY + ht.y * TILE + 2, TILE - 4, TILE - 4, 8); ctx.stroke();
  }
  const sorted = units.filter(u => u.alive).sort((a, b) => a.py - b.py);
  for (const u of sorted) drawUnit(u);
  // damage forecast tooltip over a hovered enemy
  if (ht && selected && !selected.acted && phase === 'player') {
    const foe = unitAt(ht.x, ht.y);
    if (foe && foe.side === 'foe' && attackTiles.has(key(ht.x, ht.y))) {
      const f = forecast(selected, foe);
      const tx = clamp(BX + ht.x * TILE - 40, 20, W - 300), ty = BY + ht.y * TILE - 74;
      ctx.fillStyle = 'rgba(12,15,28,0.94)'; rr(tx, ty, 270, 62, 9); ctx.fill();
      ctx.strokeStyle = '#c9962e'; ctx.lineWidth = 1.5; ctx.stroke();
      text(selected.name + ' → ' + foe.name, tx + 14, ty + 18, 16, '#ffe9b0');
      text('Damage ~' + f.dmg + (f.lethal ? '  — LETHAL' : '') +
           (f.counter ? '   Counter ~' + f.cdmg : '   No counter'),
           tx + 14, ty + 42, 15, f.lethal ? '#9fe8a8' : '#cfd6e4');
    }
  }
}
function drawPanel() {
  const px = BX + COLS * TILE + 26, pw = W - px - 30;
  ctx.fillStyle = 'rgba(18,22,40,0.92)';
  rr(px, BY - 12, pw, ROWS * TILE + 24, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(200,170,90,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  const ch = CHAPTERS[chapter];
  text(ch.title, px + 18, BY + 16, 19, '#f2d07a', 'left', '700');
  wrapText(ch.objective, px + 18, BY + 44, pw - 36, 15, '#aeb9d4');
  text('Turn ' + turnNo + '  ·  ' + (phase === 'player' ? 'Wardens' : 'The Choir') +
       '  ·  Foes left ' + units.filter(u => u.alive && u.side === 'foe').length,
       px + 18, BY + 84, 16, phase === 'player' ? '#9fd49f' : '#ffb3a0', 'left', '700');
  // turn-order strip: fastest first, heroes gold, foes red
  text('TURN ORDER', px + 18, BY + 116, 12, '#77839e', 'left', '700');
  const order = units.filter(u => u.alive).sort((a, b) => b.spd - a.spd);
  order.forEach((u, i) => {
    const ox = px + 18 + i * 34, oy = BY + 140;
    ctx.fillStyle = u.side === 'hero' ? 'rgba(200,150,46,0.85)' : 'rgba(150,60,55,0.85)';
    if (u.side === 'hero' && u.moved && u.acted) ctx.fillStyle = 'rgba(90,96,116,0.8)';
    rr(ox, oy - 14, 30, 28, 7); ctx.fill();
    text(KINDS[u.kind].glyph, ox + 15, oy + 1, 16, '#fff6dd', 'center', '700');
  });
  // selected unit card / hero roster
  let cy = BY + 196;
  if (selected) {
    const u = selected, k = KINDS[u.kind];
    ctx.fillStyle = 'rgba(40,48,76,0.9)'; rr(px + 14, cy - 24, pw - 28, 150, 10); ctx.fill();
    text(u.name + ' — ' + k.label + '  Lv ' + u.level, px + 28, cy, 19, '#ffe9b0', 'left', '700');
    text('HP ' + u.hp + '/' + u.maxHp + '   ATK ' + u.atk + '   DEF ' + u.def +
         ' (+' + coverAt(u) + ' cover)', px + 28, cy + 30, 16, '#dfe8ff');
    text('Move ' + u.move + '   Range ' + effRange(u)[0] + '-' + effRange(u)[1] +
         '   XP ' + u.xp + '/100', px + 28, cy + 56, 16, '#dfe8ff');
    const t = TERRAIN[tileAt(u.x, u.y)];
    text('Standing on: ' + t.name + (t.cover ? ' (+' + t.cover + ' cover)' : ''),
         px + 28, cy + 82, 15, '#aeb9d4');
    text((u.skillUsed ? 'Skill spent: ' : 'Skill ready: ') + k.skill,
         px + 28, cy + 108, 15, u.skillUsed ? '#77839e' : '#ffd76a');
    cy += 150;
  } else {
    text('WARDENS', px + 18, cy, 13, '#77839e', 'left', '700');
    heroes.forEach((h, i) => {
      const y = cy + 28 + i * 34;
      ctx.fillStyle = h.color; ctx.beginPath(); ctx.arc(px + 28, y, 8, 0, 7); ctx.fill();
      text(h.name + ' Lv' + h.level, px + 46, y, 16, h.alive ? '#e8ecf6' : '#77839e');
      text(h.alive ? h.hp + '/' + h.maxHp + ' HP' : 'fallen', px + pw - 20, y, 15,
           h.alive ? '#aeb9d4' : '#e86a5a', 'right');
    });
    cy += 28 + heroes.length * 34 + 6;
  }
  // action buttons
  const bw = (pw - 44) / 2;
  button('skill', px + 14, cy, bw, 44,
         selected ? '★ ' + KINDS[selected.kind].skill : '★ Skill',
         !!selected && !selected.skillUsed && !selected.acted && phase === 'player');
  button('wait', px + 30 + bw, cy, bw, 44, 'Wait',
         !!selected && phase === 'player');
  button('undo', px + 14, cy + 56, bw, 44, 'Undo move', !!undoStack && phase === 'player');
  button('endTurn', px + 30 + bw, cy + 56, bw, 44, 'End Turn ⏎', phase === 'player', true);
  // battle log
  let ly = cy + 128;
  text('BATTLE LOG', px + 18, ly, 12, '#77839e', 'left', '700');
  log.slice(0, 4).forEach((entry, i) => {
    wrapText(entry.msg, px + 18, ly + 20 + i * 27, pw - 36, 14, entry.color, 1);
  });
}
function wrapText(str, x, y, maxW, size, color, maxLines) {
  ctx.font = '600 ' + size + 'px Georgia, serif';
  const words = str.split(' ');
  let line = '', lines = 0;
  for (const w of words) {
    if (ctx.measureText(line + ' ' + w).width > maxW && line) {
      text(line, x, y + lines * (size + 5), size, color);
      lines++; line = w;
      if (maxLines && lines >= maxLines) return;
    } else line = line ? line + ' ' + w : w;
  }
  if (line) text(line, x, y + lines * (size + 5), size, color);
}

// ---------- screens ----------
function drawHeader() {
  text('BELLWARD', 46, 44, 34, '#f2d07a', 'left', '700');
  text('Tactics of the Ninth Bell', 48, 76, 16, '#aeb9d4');
  button('mute', W - 150, 26, 110, 40, muted ? 'Sound: off' : 'Sound: on', true);
}
function drawTitle() {
  drawBackdrop();
  // a great bell over the causeway
  const cx = W / 2, cy = 210;
  const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, 260);
  glow.addColorStop(0, 'rgba(242,208,122,0.30)'); glow.addColorStop(1, 'rgba(242,208,122,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, 260, 0, 7); ctx.fill();
  ctx.strokeStyle = '#8a6f3a'; ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(cx - 110, cy + 120); ctx.lineTo(cx - 110, cy - 110);
  ctx.moveTo(cx + 110, cy + 120); ctx.lineTo(cx + 110, cy - 110);
  ctx.moveTo(cx - 130, cy - 110); ctx.lineTo(cx + 130, cy - 110); ctx.stroke();
  ctx.save(); ctx.translate(cx, cy - 104); ctx.rotate(Math.sin(time * 1.3) * 0.07);
  const bg = ctx.createLinearGradient(-70, 0, 70, 0);
  bg.addColorStop(0, '#8a6428'); bg.addColorStop(0.5, '#f2d07a'); bg.addColorStop(1, '#8a6428');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(-26, 0); ctx.quadraticCurveTo(-72, 70, -78, 128);
  ctx.lineTo(78, 128); ctx.quadraticCurveTo(72, 70, 26, 0);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c9962e'; ctx.fillRect(-84, 128, 168, 14);
  ctx.beginPath(); ctx.arc(0, 158, 16, 0, 7); ctx.fill();
  ctx.restore();
  text('B E L L W A R D', cx, 452, 64, '#f2d07a', 'center', '700');
  text('Tactics of the Ninth Bell — four wardens, three chapters, one drowned choir.',
       cx, 496, 19, '#cfd6e4', 'center');
  DIFFS.forEach((d, i) => {
    const x = cx - 330 + i * 226;
    button('diff' + i, x, 532, 208, 58, d.name + (diff === i ? ' ✓' : ''), true, diff === i);
    text(d.note, x + 104, 612, 14, '#8fa0bd', 'center');
  });
  button('start', cx - 170, 640, 340, 64, 'Ring the Bell — Begin', true, true);
  button('help', cx - 110, 720, 220, 48, 'How to Play', true);
  text('Mouse or keys 1-4 · Enter ends turn · D danger zone · U undo · M mute', cx, 782, 14, '#66738f', 'center');
}
function drawHelp() {
  drawBackdrop(); drawHeader();
  ctx.fillStyle = 'rgba(18,22,40,0.95)';
  rr(240, 120, 800, 600, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(200,170,90,0.4)'; ctx.lineWidth = 2; ctx.stroke();
  text('How to Play', 640, 168, 36, '#f2d07a', 'center', '700');
  const lines = [
    'You command four bell-wardens across three chapters.',
    'Each turn, every hero may MOVE once and ACT once, in any order.',
    '',
    'Click a hero — blue tiles are where they can walk (terrain costs:',
    'forest and hills cost 2). Red-outlined foes can be attacked;',
    'hover one to see the damage forecast and counterattack.',
    '',
    'Forest gives +2 cover, hills +1 cover and +1 bow range.',
    'Water and broken walls block movement. Foes counterattack',
    'when you strike from inside their range — archers (range 2-3)',
    'cannot answer a sword in their face, and vice versa.',
    '',
    'Each hero carries one skill per chapter (gold dot): Bellstroke,',
    'Gull Volley, Drownfire, Second Peal. Heroes gain XP, level up,',
    'and carry their growth — and wounds — into the next chapter.',
    'Fallen heroes return next chapter at half strength.',
    '',
    'Defeat the whole Choir in every chapter. Lose all four',
    'wardens and the bell falls silent.',
  ];
  lines.forEach((l, i) => text(l, 640, 216 + i * 25, 17, '#dfe8ff', 'center'));
  button('back', 530, 736, 220, 48, 'Back', true, true);
}
function drawEndScreen() {
  drawBackdrop(); drawHeader(); drawBoard(); drawPanel();
  buttons.length = 0;   // the board behind the veil must not take clicks
  ctx.fillStyle = 'rgba(8,10,20,0.72)'; ctx.fillRect(0, 0, W, H);
  const cx = W / 2;
  if (screen === 'victory') {
    text('THE NINTH BELL RINGS', cx, 250, 54, '#f2d07a', 'center', '700');
    text('The Hollow Cantor is silenced, and the tide goes out without its song.', cx, 306, 20, '#dfe8ff', 'center');
    const mins = Math.max(1, Math.round((performance.now() - startTime) / 60000));
    text('Foes silenced: ' + kills + '   ·   Difficulty: ' + DIFFS[diff].name +
         '   ·   Time: ' + mins + ' min', cx, 356, 19, '#aeb9d4', 'center');
    heroes.forEach((h, i) => {
      text(h.name + ' the ' + KINDS[h.kind].label + ' — level ' + h.level,
           cx, 404 + i * 34, 19, h.color, 'center', '700');
    });
    button('again', cx - 160, 570, 320, 60, 'Play Again', true, true);
  } else if (screen === 'defeat') {
    text('THE BELL FALLS SILENT', cx, 270, 50, '#e86a5a', 'center', '700');
    text('The Choir keeps the causeway — this time.', cx, 326, 20, '#dfe8ff', 'center');
    button('retry', cx - 160, 400, 320, 60, 'Retry Chapter', true, true);
    button('again', cx - 160, 480, 320, 56, 'Back to Title', true);
  } else { // chapterEnd
    text('CHAPTER CLEARED', cx, 270, 52, '#f2d07a', 'center', '700');
    text(CHAPTERS[chapter].title + ' is won. The wardens rest and mend (+40% HP).',
         cx, 326, 20, '#dfe8ff', 'center');
    heroes.forEach((h, i) => {
      text(h.name + ' — level ' + h.level + ', ' + h.hp + '/' + h.maxHp + ' HP',
           cx, 376 + i * 32, 18, h.color, 'center', '700');
    });
    button('nextChapter', cx - 180, 530, 360, 62,
           'Onward: ' + CHAPTERS[chapter + 1].title.split('—')[0].trim(), true, true);
  }
}
function drawBanner() {
  if (!banner) return;
  const a = banner.t < 0.3 ? banner.t / 0.3 : banner.t > 1.9 ? Math.max(0, (2.4 - banner.t) / 0.5) : 1;
  ctx.save(); ctx.globalAlpha = a;
  ctx.fillStyle = 'rgba(10,13,26,0.82)';
  ctx.fillRect(0, 330, W, 118);
  ctx.fillStyle = '#c9962e'; ctx.fillRect(0, 330, W, 3); ctx.fillRect(0, 445, W, 3);
  text(banner.title, W / 2, 378, 40, '#f2d07a', 'center', '700');
  if (banner.sub) text(banner.sub, W / 2, 420, 19, '#dfe8ff', 'center');
  ctx.restore();
}
// ---------- main loop ----------
let lastTs = 0;
function frame(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0.016);
  lastTs = ts; time += dt;
  buttons.length = 0;
  // animations
  for (const a of [...anims]) {
    a.t += dt;
    if (a.type === 'move') {
      const seg = 0.13;
      const idx = Math.min(a.path.length - 1, Math.floor(a.t / seg));
      const frac = clamp((a.t - idx * seg) / seg, 0, 1);
      const from = a.path[idx], to = a.path[Math.min(a.path.length - 1, idx + 1)];
      a.u.px = from.x + (to.x - from.x) * frac;
      a.u.py = from.y + (to.y - from.y) * frac - Math.sin(frac * Math.PI) * 0.12;
      if (a.t >= seg * (a.path.length - 1)) {
        a.u.px = a.u.x; a.u.py = a.u.y;
        anims.splice(anims.indexOf(a), 1);
        if (a.done) a.done();
      }
    } else if (a.type === 'lunge') {
      const k = Math.sin(clamp(a.t / 0.32, 0, 1) * Math.PI) * 0.45;
      a.u.px = a.u.x + (a.tx - a.u.x) * k;
      a.u.py = a.u.y + (a.ty - a.u.y) * k;
      if (a.t >= 0.32) {
        a.u.px = a.u.x; a.u.py = a.u.y;
        anims.splice(anims.indexOf(a), 1);
        if (a.done) a.done();
      }
    }
  }
  for (const u of units) if (u.flash > 0) u.flash -= dt;
  floats = floats.filter(f => (f.t += dt) < 1.4);
  particles = particles.filter(p => {
    p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 220 * dt;
    return p.t < p.life;
  });
  if (banner) { banner.t += dt; if (banner.t > 2.4) banner = null; }
  shake = Math.max(0, shake - dt * 18);

  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  if (screen === 'title') drawTitle();
  else if (screen === 'help') drawHelp();
  else if (screen === 'play') {
    drawBackdrop(); drawHeader(); drawBoard(); drawPanel();
  } else drawEndScreen();
  // particles + floating text above everything
  for (const p of particles) {
    ctx.globalAlpha = 1 - p.t / p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of floats) {
    ctx.globalAlpha = clamp(1.4 - f.t, 0, 1);
    text(f.text, f.x, f.y - f.t * 42, f.big ? 24 : 19, f.color, 'center', '700');
  }
  ctx.globalAlpha = 1;
  drawBanner();
  ctx.restore();
  for (const b of buttons) drawButton(b);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- screenshot staging (?shot=start|play|end) ----------
const shot = params.get('shot');
if (shot === 'play' || shot === 'end') {
  startCampaign();
  if (shot === 'play') {
    // mid-battle: heroes advanced, one foe wounded, knight selected
    const spots = [[3, 2], [2, 4], [4, 4], [1, 6]];
    heroes.forEach((h, i) => { h.x = spots[i][0]; h.y = spots[i][1]; h.px = h.x; h.py = h.y; });
    const foes = units.filter(u => u.side === 'foe');
    foes[0].hp = 9; foes[2].hp = 12;
    heroes[0].hp = 24; heroes[0].level = 2; heroes[0].xp = 60;
    turnNo = 3;
    selectUnit(heroes[0]);
    banner = null;
    say('Maren hits Husk for 9.', '#dfe8ff');
    say('Tilo looses a Gull Volley!', '#bfe8bf');
  } else {
    heroes.forEach((h, i) => { h.level = 3 + i % 2; h.hp = h.maxHp; });
    kills = 19; chapter = 2;
    grid = CHAPTERS[2].map.map(r => r.split(''));
    units = [...heroes];
    const endSpots = [[4, 2], [3, 5], [5, 4], [4, 6]];
    heroes.forEach((h, i) => {
      h.x = endSpots[i][0]; h.y = endSpots[i][1];
      h.px = h.x; h.py = h.y;
    });
    screen = 'victory'; banner = null;
  }
}
