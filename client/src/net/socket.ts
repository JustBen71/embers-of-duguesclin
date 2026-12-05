import { io, Socket } from 'socket.io-client';

/** ENF-03 : ?lag=150 simule 150 ms de latence aller-retour (75 ms dans chaque sens). */
export const LAG = Number(new URLSearchParams(location.search).get('lag') ?? 0) || 0;
const half = LAG / 2;

let sock: Socket | null = null;
const handlers: [string, (d: any) => void][] = [];

export function connect(token: string) {
  sock?.disconnect();
  sock = io({ auth: { token }, transports: ['websocket'] });
  for (const [ev, fn] of handlers) sock.on(ev, fn);
  return sock;
}

export function disconnect() {
  sock?.disconnect();
  sock = null;
}

export const socket = () => sock;

export function emit(ev: string, data?: unknown) {
  if (!sock) return;
  if (half) setTimeout(() => sock?.emit(ev, data), half);
  else sock.emit(ev, data);
}

/** Abonnement (survit aux reconnexions) ; renvoie la fonction de désabonnement. */
export function on(ev: string, fn: (d: any) => void) {
  const h = half ? (d: any) => setTimeout(() => fn(d), half) : fn;
  handlers.push([ev, h]);
  sock?.on(ev, h);
  return () => {
    const i = handlers.findIndex((x) => x[1] === h);
    if (i >= 0) handlers.splice(i, 1);
    sock?.off(ev, h);
  };
}
