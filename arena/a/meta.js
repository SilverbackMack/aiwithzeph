/* Ember Arena — persistent progression (localStorage save), skill-tree data, permanent upgrades, knights,
 * and the DOM renderers shared by the main menu, the level-up screen and the pause menu.
 * Plain script, exposes window.EmberMeta. Loaded before game.js. */
window.EmberMeta = (() => {
'use strict';
const KEY = 'emberArena.save.v1';

// ------------------------------------------------------------------ skill tree (per run)
// Each branch has 5 nodes laid out as: root -> (a, b); a -> c; (c + b) -> cap (capstone, needs both).
const BRANCHES = [
  { id: 'blade', name: 'BLADE', sub: 'Offence', color: '#ff8c2a' },
  { id: 'bulwark', name: 'BULWARK', sub: 'Defence', color: '#ffd34a' },
  { id: 'pyre', name: 'PYROMANCY', sub: 'Magic', color: '#d77bff' },
];
const SLOT_POS = { root: [1, 0], a: [0, 1], b: [2, 1], c: [0, 2], cap: [1, 3] }; // [col, row]
const SLOT_REQ = { root: [], a: ['root'], b: ['root'], c: ['a'], cap: ['c', 'b'] };
const NODE_DEFS = [
  // BLADE — offence
  { id: 'twin', branch: 'blade', slot: 'root', icon: '✦', name: 'Twin Flames', max: 3,
    desc: ['Your attack fires +1 projectile in a fan (Ash Warden: the sweep widens)', '+1 more projectile (3 in the fan)', '+1 more projectile (4 in the fan)'] },
  { id: 'lance', branch: 'blade', slot: 'a', icon: '➶', name: 'Searing Lance', max: 2,
    desc: ['Projectiles turn white-hot, grow longer, pierce +1 foe and leave a spark trail', 'Pierce +2 more foes and +20% weapon damage'] },
  { id: 'whirl', branch: 'blade', slot: 'b', icon: '⟲', name: 'Whirling Blades', max: 3,
    desc: ['2 ember blades orbit you, slicing every foe they touch', '3 orbiting blades on a wider orbit', '4 orbiting blades that spin faster'] },
  { id: 'shatter', branch: 'blade', slot: 'c', icon: '✸', name: 'Shatterburst', max: 2,
    desc: ['Foes you slay burst into 3 burning shards that fly out and strike others', '5 shards that hit harder'] },
  { id: 'meteor', branch: 'blade', slot: 'cap', icon: '☄', name: 'Meteor Fall', max: 2,
    desc: ['Every 7 s a meteor crashes into the thickest crowd (gold target ring)', 'A meteor every 4.5 s with a bigger blast'] },
  // BULWARK — defence
  { id: 'aegis', branch: 'bulwark', slot: 'root', icon: '⛨', name: 'Ember Aegis', max: 3,
    desc: ['A shield of fire surrounds you and blocks one hit; it re-forms after 12 s', 'Re-forms after 9 s', 'Re-forms after 6 s'] },
  { id: 'retri', branch: 'bulwark', slot: 'a', icon: '✺', name: 'Retribution', max: 2,
    desc: ['When you are hit or your shield breaks, a fire nova blasts nearby foes away', 'A wider, stronger nova'] },
  { id: 'troll', branch: 'bulwark', slot: 'b', icon: '✚', name: 'Troll Blood', max: 3,
    desc: ['Regenerate 1 HP/s (green motes rise while you heal); potions heal 50% more', 'Regenerate 2 HP/s', 'Regenerate 3 HP/s'] },
  { id: 'step', branch: 'bulwark', slot: 'c', icon: '➤', name: 'Flame Step', max: 2,
    desc: ['SPACE / SHIFT: dash through foes, untouchable, leaving a burning trail (4 s cooldown)', '2.5 s cooldown and a longer, hotter trail'] },
  { id: 'phoenix', branch: 'bulwark', slot: 'cap', icon: '♛', name: 'Phoenix Heart', max: 2,
    desc: ['Once per run, when you would fall you rise again with 60% HP in a phoenix blast', 'Rise a second time'] },
  // PYROMANCY — magic
  { id: 'ring', branch: 'pyre', slot: 'root', icon: '◎', name: 'Cinder Ring', max: 3,
    desc: ['A ring of fire burns foes close to you', 'The ring grows and burns hotter', 'The ring grows and burns hotter still'] },
  { id: 'ignite', branch: 'pyre', slot: 'a', icon: '♨', name: 'Ignite', max: 2,
    desc: ['Your hits set foes ablaze for 3 s; burning foes glow and smoulder', 'Burns hit harder and leap to nearby foes when a burning foe dies'] },
  { id: 'chain', branch: 'pyre', slot: 'b', icon: 'ϟ', name: 'Chain Lightning', max: 3,
    desc: ['Every 2.5 s lightning leaps from you between 4 foes', 'Leaps between 6 foes', 'Leaps between 8 foes every 1.8 s'] },
  { id: 'sprite', branch: 'pyre', slot: 'c', icon: '❂', name: 'Ember Sprite', max: 2,
    desc: ['A fire sprite follows you and shoots homing sparks', 'A second sprite joins the first'] },
  { id: 'nova', branch: 'pyre', slot: 'cap', icon: '✹', name: 'Inferno Nova', max: 2,
    desc: ['Every 9 s a wall of fire rolls out across the arena from you', 'Every 6 s, and it hits harder'] },
];
const NODES = {};
for (const n of NODE_DEFS) {
  n.col = SLOT_POS[n.slot][0]; n.row = SLOT_POS[n.slot][1];
  n.req = SLOT_REQ[n.slot].map(s => NODE_DEFS.find(m => m.branch === n.branch && m.slot === s).id);
  NODES[n.id] = n;
}
const branchOf = id => BRANCHES.find(b => b.id === NODES[id].branch);
// unlockable = every prerequisite owned (rank >= 1) and not yet at max rank
function unlockable(ranks, id) {
  const n = NODES[id];
  return (ranks[id] || 0) < n.max && n.req.every(r => (ranks[r] || 0) > 0);
}
function unlockableList(ranks) { return NODE_DEFS.filter(n => unlockable(ranks, n.id)); }

// ------------------------------------------------------------------ permanent upgrades (bought with embers)
const UPGRADES = [
  { id: 'vit', icon: '❤', name: 'Vitality', max: 5, base: 25, desc: t => `+${10 * t} max health` },
  { id: 'might', icon: '⚔', name: 'Might', max: 5, base: 30, desc: t => `+${6 * t}% damage` },
  { id: 'swift', icon: '➹', name: 'Swiftness', max: 4, base: 25, desc: t => `+${4 * t}% movement speed` },
  { id: 'alac', icon: '⚡', name: 'Alacrity', max: 5, base: 30, desc: t => `+${5 * t}% attack speed` },
  { id: 'magnet', icon: '⊛', name: 'Lodestone', max: 3, base: 20, desc: t => `+${20 * t}% gem pickup range` },
  { id: 'wisdom', icon: '✧', name: 'Wisdom', max: 5, base: 35, desc: t => `+${8 * t}% experience gained` },
  { id: 'armor', icon: '⛊', name: 'Tempered Plate', max: 4, base: 35, desc: t => `-${5 * t}% damage taken` },
  { id: 'greed', icon: '◈', name: 'Ember Greed', max: 5, base: 40, desc: t => `+${10 * t}% embers earned per run` },
  { id: 'reroll', icon: '↻', name: 'Second Thoughts', max: 3, base: 45, desc: t => `${t} reroll${t === 1 ? '' : 's'} of the level-up choices per run` },
  { id: 'kindle', icon: '★', name: 'Kindled Spark', max: 1, base: 120, desc: t => t ? 'Begin every run with a free skill pick' : 'Begin every run with a free skill pick' },
];
const upCost = (u, t) => Math.round(u.base * (1 + t * 0.9));

// ------------------------------------------------------------------ knights (unlockable starting weapons)
const KNIGHTS = [
  { id: 'ember', name: 'Ember Knight', icon: '🗡', cost: 0, weapon: 'Ember Blades', color: '#ff8c2a',
    desc: 'Auto-throws spinning ember blades at the nearest foe. Balanced.', stats: '100 HP · normal speed' },
  { id: 'lancer', name: 'Storm Lancer', icon: '➶', cost: 150, weapon: 'Thunder Javelins', color: '#8fd4ff',
    desc: 'Hurls heavy javelins that fly far and pierce 2 foes. Slower attacks, fast on foot.', stats: '85 HP · +12% speed' },
  { id: 'warden', name: 'Ash Warden', icon: '⚒', cost: 300, weapon: 'Cinder Scythe', color: '#ffb347',
    desc: 'Reaps everything around it with wide scythe sweeps. Close range, very tough.', stats: '150 HP · -10% damage taken · slower' },
  { id: 'hexer', name: 'Pyre Hexer', icon: '✪', cost: 500, weapon: 'Hex Orbs', color: '#e07bff',
    desc: 'Casts homing fire orbs that explode on impact, hitting whole crowds.', stats: '80 HP · +15% XP' },
];

// ------------------------------------------------------------------ save data
function fresh() {
  return {
    v: 1, embers: 0, lifetimeEmbers: 0, upgrades: {}, knights: { ember: true }, knight: 'ember',
    best: 0, runs: 0, totalKills: 0, bestLevel: 0,
    settings: { volume: 70, quality: 'auto', shake: true },
  };
}
let data = fresh();
function load() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { d = null; }
  data = fresh();
  if (d && typeof d === 'object') {
    for (const k of Object.keys(data)) if (d[k] !== undefined) data[k] = d[k];
    data.settings = Object.assign(fresh().settings, d.settings || {});
    data.knights = Object.assign({ ember: true }, d.knights || {});
    if (!data.knights[data.knight]) data.knight = 'ember';
  }
  // carry over the run-1/2 best score
  try { const old = +(localStorage.getItem('emberArenaBest') || 0); if (old > data.best) data.best = old; } catch (e) { /* ignore */ }
  return data;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* storage full / blocked */ } }
function resetAll() {
  const settings = data.settings; // keep the player's volume / quality choices
  data = fresh(); data.settings = settings;
  try { localStorage.removeItem('emberArenaBest'); } catch (e) { /* ignore */ }
  save();
}
load();

const tier = id => data.upgrades[id] || 0;
function buyUpgrade(id) {
  const u = UPGRADES.find(x => x.id === id), t = tier(id);
  if (!u || t >= u.max) return false;
  const c = upCost(u, t);
  if (data.embers < c) return false;
  data.embers -= c; data.upgrades[id] = t + 1; save(); return true;
}
function buyKnight(id) {
  const k = KNIGHTS.find(x => x.id === id);
  if (!k || data.knights[id] || data.embers < k.cost) return false;
  data.embers -= k.cost; data.knights[id] = true; data.knight = id; save(); return true;
}
function selectKnight(id) { if (data.knights[id]) { data.knight = id; save(); return true; } return false; }
// modifiers applied at the start of each run
function runMods() {
  return {
    hp: 10 * tier('vit'), dmg: 1 + 0.06 * tier('might'), speed: 1 + 0.04 * tier('swift'), rate: 1 + 0.05 * tier('alac'),
    magnet: 1 + 0.2 * tier('magnet'), xp: 1 + 0.08 * tier('wisdom'), armor: 1 - 0.05 * tier('armor'),
    embers: 1 + 0.1 * tier('greed'), rerolls: tier('reroll'), kindle: tier('kindle') > 0,
  };
}
function recordRun(r) { // r: { embers, score, kills, level }
  data.embers += r.embers; data.lifetimeEmbers += r.embers; data.runs++; data.totalKills += r.kills;
  if (r.score > data.best) data.best = r.score;
  if (r.level > data.bestLevel) data.bestLevel = r.level;
  save();
}

// ------------------------------------------------------------------ DOM: skill tree renderer
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// opts: { ranks, offered: [ids], onPick(id), compact, onHover(id) }
function renderTree(el, opts) {
  const ranks = opts.ranks || {}, offered = opts.offered || [], compact = !!opts.compact;
  const W = compact ? 208 : 240, rowH = compact ? 72 : 80, top = compact ? 64 : 66, colX = [W * 0.2, W * 0.5, W * 0.8];
  const H = top + rowH * 3 + (compact ? 50 : 60);
  el.innerHTML = '';
  el.classList.add('tree'); el.classList.toggle('compact', compact);
  for (const br of BRANCHES) {
    const col = document.createElement('div'); col.className = 'tree-col'; col.style.width = W + 'px'; col.style.height = H + 'px';
    col.style.setProperty('--bc', br.color);
    const pts = id => { const n = NODES[id]; return [colX[n.col], top + n.row * rowH]; };
    let svg = `<svg width="${W}" height="${H}" class="tree-links">`;
    for (const n of NODE_DEFS.filter(m => m.branch === br.id)) for (const r of n.req) {
      const [x1, y1] = pts(r), [x2, y2] = pts(n.id);
      const lit = (ranks[r] || 0) > 0 && (ranks[n.id] || 0) > 0, open = (ranks[r] || 0) > 0;
      svg += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${lit ? 'lit' : open ? 'open' : ''}"/>`;
    }
    svg += '</svg>';
    col.innerHTML = `<div class="tree-head"><b>${br.name}</b><span>${br.sub}</span></div>` + svg;
    for (const n of NODE_DEFS.filter(m => m.branch === br.id)) {
      const r = ranks[n.id] || 0, can = unlockable(ranks, n.id), oi = offered.indexOf(n.id);
      const d = document.createElement('div');
      d.className = 'node' + (r >= n.max ? ' max' : r > 0 ? ' owned' : can ? ' open' : ' locked') + (oi >= 0 ? ' offered' : '') + (n.slot === 'cap' ? ' cap' : '');
      const [x, y] = pts(n.id); d.style.left = x + 'px'; d.style.top = y + 'px';
      d.dataset.id = n.id;
      let pips = ''; for (let i = 0; i < n.max; i++) pips += `<i class="${i < r ? 'on' : ''}"></i>`;
      d.innerHTML = `<div class="orb">${n.icon}</div><div class="pips">${pips}</div><div class="nname">${esc(n.name)}</div>` + (oi >= 0 ? `<div class="okey">${oi + 1}</div>` : '');
      d.title = `${n.name} (${r}/${n.max})\n` + n.desc.map((t, i) => `Rank ${i + 1}: ${t}`).join('\n') + (n.req.length ? `\nRequires: ${n.req.map(q => NODES[q].name).join(' + ')}` : '');
      if (opts.onHover) d.addEventListener('mouseenter', () => opts.onHover(n.id));
      if (oi >= 0 && opts.onPick) d.addEventListener('click', () => opts.onPick(n.id));
      col.appendChild(d);
    }
    el.appendChild(col);
  }
}
function nodeDetailHTML(id, ranks) {
  const n = NODES[id], r = (ranks && ranks[id]) || 0, br = branchOf(id);
  return `<div class="nd-title" style="color:${br.color}">${n.icon} ${esc(n.name)} <small>${br.name} · rank ${r}/${n.max}</small></div>` +
    n.desc.map((t, i) => `<div class="nd-rank ${i < r ? 'got' : ''}">Rank ${i + 1}: ${esc(t)}</div>`).join('') +
    (n.req.length ? `<div class="nd-req">Requires: ${n.req.map(q => esc(NODES[q].name)).join(' + ')}</div>` : '<div class="nd-req">Branch root: always available</div>');
}

return {
  KEY, BRANCHES, NODES, NODE_DEFS, UPGRADES, KNIGHTS, upCost, unlockable, unlockableList,
  get data() { return data; }, load, save, resetAll, tier, buyUpgrade, buyKnight, selectKnight, runMods, recordRun,
  renderTree, nodeDetailHTML, esc,
};
})();
