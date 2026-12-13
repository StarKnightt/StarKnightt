// Redraws the profile: the terminal SVGs. The horizon is drawn live at prasen.dev/api/horizon.
// No dependencies. Run from the repo root: node .github/scripts/profile/build.mjs
// PROFILE_DATE=YYYY-MM-DD overrides the date for previews.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('./builds.json', import.meta.url), 'utf8'));
const ist = new Date(Date.now() + 5.5 * 3600e3);   // read with getUTC* to get IST fields
const today = process.env.PROFILE_DATE || ist.toISOString().slice(0, 10);

// ---------- data ----------

async function fetchRepos(user) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'profile-builder' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const repos = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/users/${user}/repos?type=owner&per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return new Map(repos.filter(r => !r.fork && !r.private).map(r => [r.name, r]));
}

const repos = await fetchRepos(cfg.user);
const need = name => {
  const r = repos.get(name);
  if (!r) throw new Error(`repo not found: ${name}`);
  return r;
};

const BUILD_TOPICS = ['threejs', 'three-js', 'webgl', 'webgpu', 'react-three-fiber', 'game'];
const latest = [...repos.values()]
  .filter(r => r.topics?.some(t => BUILD_TOPICS.includes(t)))
  .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

// Everything made here, forks/archives and the profile repo itself left out.
const top = [...repos.values()]
  .filter(r => !r.archived && r.name !== cfg.user && r.name !== '.github')
  .sort((a, b) => b.stargazers_count - a.stargazers_count)
  .slice(0, cfg.top);

// avatar.txt is the GitHub avatar run through ASCII Studio (ascii-art-generator-lac.vercel.app),
// "Standard" set, 60 cols. Bright pixels are dense glyphs, which suits the dark terminal.
const RAMP = ' .:-=+*#%@';
const avatarRaw = readFileSync(new URL('./avatar.txt', import.meta.url), 'utf8').trimEnd().split(/\r?\n/);

function avatarRows(invert) {
  const g = avatarRaw.map(l => [...l]);
  // The flat grey backdrop renders as '%'; flood it from the edges so only the figure is left.
  const stack = [];
  g.forEach((row, y) => row.forEach((ch, x) => {
    if ((y === 0 || x === 0 || y === g.length - 1 || x === row.length - 1) && ch === '%') stack.push([x, y]);
  }));
  while (stack.length) {
    const [x, y] = stack.pop();
    if (g[y]?.[x] !== '%') continue;
    g[y][x] = null;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  // Light theme: dark ink on a light page, so the ramp flips.
  return g.map(row => row.map(ch => (ch === null ? ' ' : invert ? RAMP[RAMP.length - 1 - RAMP.indexOf(ch)] ?? ch : ch)).join(''));
}

function ago(iso) {
  const days = Math.round((Date.parse(today) - Date.parse(iso.slice(0, 10))) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

function age(born) {
  const [by, bm, bd] = born.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

// ---------- terminal ----------

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const THEMES = {
  dark: { bg: '#0b0f14', bar: '#11161d', border: '#262c36', fg: '#d1d7e0', dim: '#7d8590', user: '#7ee787', path: '#79c0ff', star: '#e3b341', accent: '#ffa657' },
  light: { bg: '#fbfcfd', bar: '#f0f2f5', border: '#d1d9e0', fg: '#1f2328', dim: '#6e7781', user: '#1a7f37', path: '#0969da', star: '#9a6700', accent: '#bc4c00' },
};

const pad = (s, n) => s + ' '.repeat(Math.max(0, n - s.length));
const padL = (s, n) => ' '.repeat(Math.max(0, n - s.length)) + s;

const cmd = text => ({ cmd: true, segs: [['prasen@dev', 'user'], [' ~ ', 'path'], ['$ ', 'dim'], [text, 'fg']] });
const out = (...segs) => ({ cmd: false, segs });

const lines = [
  cmd('whoami'),
  out([`prasenjit. ${age(cfg.born)}. developer. i make cool stuff.`, 'fg']),
  cmd(`ls ~/projects --sort=stars | head -${cfg.top}`),
  ...top.map(r => out([pad(r.name, 25), 'fg'], ['★ ', 'star'], [padL(String(r.stargazers_count), 4), 'star'])),
  ...(latest ? [cmd('ls -t ~/builds | head -1'), out([pad(latest.name, 25), 'accent'], [`shipped ${ago(latest.created_at)}`, 'dim'])] : []),
  cmd('which cli'),
  out(['prasen.dev/cli', 'path']),
  cmd(''),
];

const W = 860, PADX = 24, BAR = 38, LH = 23, FS = 14, CW = 8.4;
const H = BAR + 18 + lines.length * LH + 10;
// Portrait column on the right, as tall as the text block. ASCII Studio samples 2:1 cells.
const ART_ROWS = avatarRaw.length, ART_COLS = Math.max(...avatarRaw.map(l => l.length));
const ALH = (lines.length * LH - 6) / ART_ROWS, ACW = ALH * 0.5;
const AX = W - PADX - ART_COLS * ACW, AY = BAR + 16;
const FONT = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`;

// Timeline in ms: commands type out one character at a time, output lands line by line.
// It plays once per page load and then holds (fill="freeze"); only the cursor keeps blinking.
const TYPE = 48, AFTER_CMD = 380, OUT_GAP = 70, HOLD = 200, START = 600;
let t = START;
const timeline = lines.map(line => {
  const promptLen = line.segs.slice(0, 3).reduce((n, [s]) => n + s.length, 0);
  const total = line.segs.reduce((n, [s]) => n + s.length, 0);
  const steps = [];
  if (line.cmd) {
    steps.push([t, promptLen]);
    for (let i = 1; i <= total - promptLen; i++) steps.push([t + i * TYPE, promptLen + i]);
    t += (total - promptLen) * TYPE + AFTER_CMD;
  } else {
    steps.push([t, total]);
    t += OUT_GAP;
  }
  return steps;
});
const CYCLE = t + HOLD;

function keyTimes(times) {
  // Discrete SMIL keyTimes: start at 0, strictly increasing.
  const ks = [0, ...times.map(ms => ms / CYCLE)];
  return ks.map((k, i) => (i === 0 ? 0 : Math.max(k, ks[i - 1] + 1e-5)).toFixed(5)).join(';');
}

function terminalSvg(theme) {
  const c = THEMES[theme];
  const full = W;
  const clips = [], texts = [];
  lines.forEach((line, i) => {
    const y = BAR + 18 + i * LH + FS;
    const steps = timeline[i];
    const widths = ['0', ...steps.map(([, n], j) => (j === steps.length - 1 ? full : PADX + n * CW + 1).toFixed(1))];
    clips.push(`<clipPath id="l${i}"><rect x="0" y="${y - FS - 3}" height="${LH}" width="0"><animate attributeName="width" calcMode="discrete" dur="${CYCLE}ms" fill="freeze" values="${widths.join(';')}" keyTimes="${keyTimes(steps.map(([ms]) => ms))}"/></rect></clipPath>`);
    let col = 0;
    const parts = line.segs.filter(([s]) => s.length).map(([s, role]) => {
      const x = PADX + col * CW;
      col += s.length;
      return `<text x="${x.toFixed(1)}" y="${y}" fill="${c[role]}" textLength="${(s.length * CW).toFixed(1)}" lengthAdjust="spacingAndGlyphs" xml:space="preserve">${esc(s)}</text>`;
    });
    texts.push(`<g clip-path="url(#l${i})">${parts.join('')}</g>`);
  });

  // Block cursor: hops to wherever the last character landed, blinks on its own clock.
  const stops = timeline.flatMap((steps, i) => steps.map(([ms, n]) => [ms, PADX + n * CW + 1, BAR + 18 + i * LH]));
  const cx = ['-20', ...stops.map(([, x]) => x.toFixed(1))].join(';');
  const cy = [String(BAR + 18), ...stops.map(([, , y]) => y)].join(';');
  const kt = keyTimes(stops.map(([ms]) => ms));
  const cursor = `<rect width="${CW}" height="${FS + 3}" fill="${c.fg}" opacity="0.85">
    <animate attributeName="x" calcMode="discrete" dur="${CYCLE}ms" fill="freeze" values="${cx}" keyTimes="${kt}"/>
    <animate attributeName="y" calcMode="discrete" dur="${CYCLE}ms" fill="freeze" values="${cy}" keyTimes="${kt}"/>
    <animate attributeName="fill-opacity" calcMode="discrete" dur="1.06s" repeatCount="indefinite" values="1;0" keyTimes="0;0.5"/>
  </rect>`;

  // The portrait prints top to bottom once `whoami` answers, then stays.
  const artStart = timeline[1][0][0];
  const art = avatarRows(theme === 'light').map((row, i) => {
    const lead = row.length - row.trimStart().length, s = row.trim();
    if (!s) return '';
    const at = (artStart + i * 30) / CYCLE;
    return `<text x="${(AX + lead * ACW).toFixed(1)}" y="${(AY + (i + 0.8) * ALH).toFixed(1)}" textLength="${(s.length * ACW).toFixed(1)}" lengthAdjust="spacingAndGlyphs" xml:space="preserve" opacity="0">${esc(s)}<animate attributeName="opacity" calcMode="discrete" dur="${CYCLE}ms" fill="freeze" values="0;1" keyTimes="0;${Math.min(at, 0.999).toFixed(5)}"/></text>`;
  }).join('\n');

  const dots = ['#ff5f57', '#febc2e', '#28c840'].map((f, i) => `<circle cx="${22 + i * 20}" cy="${BAR / 2}" r="6" fill="${f}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="terminal: prasenjit, developer, makes cool stuff">
<defs>${clips.join('')}<clipPath id="win"><rect width="${W}" height="${H}" rx="12"/></clipPath></defs>
<g clip-path="url(#win)">
<rect width="${W}" height="${H}" fill="${c.bg}"/>
<rect width="${W}" height="${BAR}" fill="${c.bar}"/>
<line x1="0" y1="${BAR}" x2="${W}" y2="${BAR}" stroke="${c.border}"/>
${dots}
<text x="${W / 2}" y="${BAR / 2 + 4.5}" fill="${c.dim}" font-family="${FONT}" font-size="12.5" text-anchor="middle">prasen@dev: ~</text>
<g font-family="${FONT}" font-size="${(ALH * 0.95).toFixed(2)}" fill="${c.dim}">${art}</g>
<g font-family="${FONT}" font-size="${FS}">${texts.join('\n')}</g>
${cursor}
</g>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="11.5" fill="none" stroke="${c.border}"/>
</svg>
`;
}

// ---------- write ----------

mkdirSync('assets', { recursive: true });
writeFileSync('assets/terminal-dark.svg', terminalSvg('dark'));
writeFileSync('assets/terminal-light.svg', terminalSvg('light'));

console.log(`[profile] ${today} · top: ${top.map(r => r.name).join(', ')} · latest build: ${latest?.name ?? 'none'} · terminal cycle ${(CYCLE / 1000).toFixed(1)}s`);
