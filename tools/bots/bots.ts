/**
 * ENF-04 : N groupes de 4 bots qui jouent de vraies parties via Nginx.
 *
 *   docker compose run --rm -T -v ./tools:/app/tools game-1 \
 *     npx tsx tools/bots/bots.ts --groups 50 --minutes 5 --url http://nginx
 *   (en parallèle : docker stats  → CPU des conteneurs game-1/game-2)
 *
 * Chaque bot : inscription (ou connexion) bot_XXXX, salon, classe, prêt ; le chef lance.
 * En jeu : 20 entrées/s, va vers l'ennemi le plus proche et attaque, puis vers la porte.
 */
import { io, Socket } from 'socket.io-client';

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const URL = arg('url', 'http://nginx');
const GROUPS = Number(arg('groups', '50'));
const MINUTES = Number(arg('minutes', '5'));
const PASSWORD = 'bot-password';
const CLASSES = ['warrior', 'mage', 'archer', 'warrior'] as const;

const stats = { connected: 0, games: 0, ended: 0, snapshots: 0, errors: new Map<string, number>() };
const err = (code: string) => stats.errors.set(code, (stats.errors.get(code) ?? 0) + 1);

async function api(path: string, body: object) {
  const r = await fetch(`${URL}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
}

async function token(pseudo: string): Promise<string> {
  await api('/auth/register', { pseudo, password: PASSWORD }); // 409 si déjà inscrit : sans importance
  const r = await api('/auth/login', { pseudo, password: PASSWORD });
  if (!r.json.token) throw new Error(`${pseudo}: ${r.json.error?.code}`);
  return r.json.token;
}

function bot(sock: Socket, cls: string, leader: boolean, onCode: (c: string) => void) {
  let me = '';
  let room: { w: number; doors: { x: number; y: number; w: number; h: number }[] } | null = null;
  let snap: any = null;
  let seq = 0;
  let timer: NodeJS.Timeout | null = null;
  let started = false;

  sock.on('error', (e: { code: string }) => err(e.code));
  sock.on('lobby:state', (s: { code: string; members: { pid: string; class: string; ready: boolean }[] }) => {
    if (!s) return;
    if (leader) onCode(s.code);
    const mine = s.members.find((m) => m.pid === me);
    if (mine && mine.class !== cls) sock.emit('lobby:class', { class: cls });
    else if (mine && !mine.ready) sock.emit('lobby:ready', { ready: true });
    if (leader && !started && s.members.length === 4 && s.members.every((m) => m.ready)) {
      started = true;
      sock.emit('lobby:start');
    }
  });
  sock.on('game:start', (d: { room: typeof room }) => {
    stats.games += leader ? 1 : 0;
    room = d.room;
    timer ??= setInterval(tick, 50);
  });
  sock.on('game:nextRoom', (d: { room: typeof room }) => (room = d.room));
  sock.on('game:snapshot', (s: any) => { snap = s; stats.snapshots++; });
  sock.on('game:upgradeChoice', (d: { choices: string[] }) => sock.emit('game:upgrade', { upgradeId: d.choices[0] }));
  sock.on('game:lootChoice', (d: { choices: string[] }) => sock.emit('game:loot', { itemId: d.choices[0] }));
  sock.on('game:end', () => {
    stats.ended += leader ? 1 : 0;
    if (timer) clearInterval(timer);
    timer = null;
    started = false;
    sock.emit('lobby:ready', { ready: true }); // « Rejouer » avec le même groupe
  });

  function tick() {
    const p = snap?.players.find((x: any) => x.id === me);
    if (!p || !room) return;
    let tx: number, ty: number, attack = false;
    const target = snap.enemies.reduce((best: any, e: any) => (!best || (e.x - p.x) ** 2 + (e.y - p.y) ** 2 < (best.x - p.x) ** 2 + (best.y - p.y) ** 2 ? e : best), null);
    if (snap.door || !target) {
      const d = room.doors[0];
      [tx, ty] = [room.w - 1, d.y + d.h / 2];
    } else {
      [tx, ty] = [target.x, target.y];
      attack = Math.hypot(tx - p.x, ty - p.y) < (cls === 'warrior' ? 1.5 : 6);
    }
    const dx = tx - p.x, dy = ty - p.y, n = Math.hypot(dx, dy) || 1;
    const close = attack && cls !== 'warrior';
    sock.emit('game:input', {
      seq: ++seq, dir: close ? [0, 0] : [dx / n, dy / n], aim: [dx / n, dy / n], attack,
      skill: attack && Math.random() < 0.05 ? (1 + (seq % 2)) as 1 | 2 : null,
      item: p.hp < p.maxHp * 0.3 ? 3 : null,
    });
  }

  return (pid: string) => (me = pid);
}

async function group(g: number) {
  const pseudos = CLASSES.map((_, k) => `bot_${String(g * 4 + k).padStart(4, '0')}`);
  const tokens = await Promise.all(pseudos.map(token));
  let resolveCode!: (c: string) => void;
  const codeP = new Promise<string>((r) => (resolveCode = r));
  for (let k = 0; k < 4; k++) {
    const sock = io(URL, { auth: { token: tokens[k] }, transports: ['websocket'] });
    const setMe = bot(sock, CLASSES[k], k === 0, resolveCode);
    setMe(JSON.parse(Buffer.from(tokens[k].split('.')[1], 'base64url').toString()).sub);
    sock.on('connect', async () => {
      stats.connected++;
      if (k === 0) sock.emit('lobby:create');
      else sock.emit('lobby:join', { code: await codeP });
    });
    sock.on('disconnect', () => stats.connected--);
  }
}

(async () => {
  const t0 = Date.now();
  for (let g = 0; g < GROUPS; g++) await group(g).catch((e) => err(String(e.message ?? e)));
  console.log(`${GROUPS} groupes lancés en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  let last = 0;
  const report = setInterval(async () => {
    const m = await fetch(`${URL}/api/metrics`).then((r) => r.json()).catch(() => ({}));
    const rate = Math.round((stats.snapshots - last) / 5);
    last = stats.snapshots;
    console.log(JSON.stringify({ s: Math.round((Date.now() - t0) / 1000), connected: stats.connected, gamesStarted: stats.games, gamesEnded: stats.ended, snapshotsPerSec: rate, metrics: m, errors: Object.fromEntries(stats.errors) }));
  }, 5000);
  setTimeout(() => { clearInterval(report); process.exit(0); }, MINUTES * 60_000);
})();
