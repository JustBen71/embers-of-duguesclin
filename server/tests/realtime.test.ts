/** Parcours Socket.IO complet sur une instance : salon → lancement → instantanés → chat → coupure. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { io as ioClient, Socket } from 'socket.io-client';
import { col } from '../src/db/mongo';
import { keys } from '../src/db/keys';
import { redis } from '../src/db/redis';
import { login, register } from '../src/services/auth';
import { startEngine, stopEngine, games } from '../src/game/engine';
import { setupDbs, startServer, teardownDbs } from './helpers';

let srv: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { await setupDbs(); srv = await startServer(); startEngine(); });
afterAll(async () => { stopEngine(); await srv.close(); await teardownDbs(); });

const once = <T = any>(s: Socket, ev: string, pred: (d: T) => boolean = () => true, ms = 5000) =>
  new Promise<T>((ok, ko) => {
    const t = setTimeout(() => ko(new Error(`timeout ${ev}`)), ms);
    const h = (d: T) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); ok(d); } };
    s.on(ev, h);
  });

async function player(pseudo: string) {
  await register({ pseudo, password: 'motdepasse' });
  const { token, player } = await login({ pseudo, password: 'motdepasse' });
  const s = ioClient(srv.url, { auth: { token }, transports: ['websocket'] });
  await once(s, 'connect');
  return { s, pid: player._id.toHexString(), token };
}

describe('salon et partie (Socket.IO)', () => {
  it('créer, rejoindre, prêt, lancer, jouer, discuter', async () => {
    const a = await player('Alpha');
    const b = await player('Bravo');

    a.s.emit('lobby:create');
    const created = await once(a.s, 'lobby:state');
    expect(created.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(created.leaderId).toBe(a.pid);

    b.s.emit('lobby:join', { code: 'ZZZZZZ' });
    expect((await once(b.s, 'error')).code).toBe('CODE_UNKNOWN');

    b.s.emit('lobby:join', { code: created.code });
    await once(a.s, 'lobby:state', (s) => s.members.length === 2);

    // Lancer avant que tous soient prêts : refusé. Non-chef : refusé.
    a.s.emit('lobby:start');
    expect((await once(a.s, 'error')).code).toBe('NOT_READY');
    b.s.emit('lobby:start');
    expect((await once(b.s, 'error')).code).toBe('NOT_LEADER');

    b.s.emit('lobby:class', { class: 'archer' });
    await once(a.s, 'lobby:state', (s) => s.members.some((m: any) => m.class === 'archer'));
    a.s.emit('lobby:ready', { ready: true });
    b.s.emit('lobby:ready', { ready: true });
    await once(a.s, 'lobby:state', (s) => s.members.every((m: any) => m.ready));

    const startA = once(a.s, 'game:start');
    const startB = once(b.s, 'game:start');
    a.s.emit('lobby:start');
    const [ga, gb] = await Promise.all([startA, startB]);
    expect(ga.gameId).toBe(gb.gameId);
    expect(ga.room.w).toBe(40);
    expect(await redis().hget(keys.group(created.code), 'state')).toBe('in_game');
    expect(await col.games().countDocuments({ status: 'in_progress' })).toBe(1);

    // Le marchand est fermé pendant une partie.
    const res = await fetch(`${srv.url}/api/shop/buy`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.token}` }, body: JSON.stringify({ itemId: 'potion_heal', qty: 1 }) });
    expect((await res.json()).error.code).toBe('IN_GAME');

    // Un déplacement est appliqué par le serveur et visible dans l'instantané.
    const s0 = await once<any>(a.s, 'game:snapshot');
    const x0 = s0.players.find((p: any) => p.id === a.pid).x;
    for (let i = 1; i <= 10; i++) a.s.emit('game:input', { seq: i, dir: [1, 0], aim: [20, 15], attack: false, skill: null, item: null });
    const moved = await once<any>(a.s, 'game:snapshot', (s) => s.players.find((p: any) => p.id === a.pid).x > x0 + 0.1);
    expect(moved.players.find((p: any) => p.id === a.pid).seq).toBeGreaterThan(0);

    // Chat de groupe (persisté) + limite de 5 messages / 10 s.
    const got = once(b.s, 'chat:message');
    a.s.emit('chat:send', { text: 'On y va !' });
    expect((await got).text).toBe('On y va !');
    for (let i = 0; i < 5; i++) a.s.emit('chat:send', { text: `spam ${i}` });
    expect((await once(a.s, 'error', (e) => e.code === 'RATE_LIMITED')).code).toBe('RATE_LIMITED');
    // Le refus du 6ᵉ peut arriver avant la fin des insertions 2 à 5 : on attend qu'elles aboutissent.
    await vi.waitFor(async () => expect(await col.chatMessages().countDocuments({ groupCode: created.code })).toBe(5));

    // Coupure de B : marqué déconnecté, clé reconnect posée ; retour → game:start renvoyé.
    const status = once(a.s, 'player:status', (d) => d.pid === b.pid && d.status === 'disconnected');
    b.s.disconnect();
    await status;
    expect((await redis().hgetall(keys.reconnect(b.pid))).gameId).toBe(ga.gameId);
    const b2 = ioClient(srv.url, { auth: { token: b.token }, transports: ['websocket'] });
    const again = await once(b2, 'game:start');
    expect(again.gameId).toBe(ga.gameId);
    expect(await redis().exists(keys.reconnect(b.pid))).toBe(0);

    // Les deux quittent → partie terminée (défaite), résumé écrit.
    const endA = once(a.s, 'game:end');
    b2.emit('lobby:leave');
    a.s.emit('lobby:leave');
    const end = await endA;
    expect(end.result).toBe('defeat');
    await new Promise((r) => setTimeout(r, 300));
    expect(games.size).toBe(0);
    const doc = await col.games().findOne({});
    expect(doc!.status).toBe('defeat');
    expect(doc!.players.every((p) => p.leftAt)).toBe(true);
    a.s.close();
    b2.close();
  });
});
