/** TOUTES les clés et canaux Redis du projet (README §4.3). */
export const keys = {
  session: (sid: string) => `session:${sid}`,
  playerSession: (pid: string) => `player:${pid}:session`,
  presence: (pid: string) => `presence:${pid}`,
  presenceOnline: 'presence:online',
  group: (code: string) => `group:${code}`,
  groupMembers: (code: string) => `group:${code}:members`,
  playerGroup: (pid: string) => `player:${pid}:group`,
  gameInstance: (gid: string) => `game:${gid}:instance`,
  reconnect: (pid: string) => `reconnect:${pid}`,
  rateInput: (pid: string) => `rate:input:${pid}`,
  rateChat: (pid: string) => `rate:chat:${pid}`,
  lbGlobal: 'lb:global',
  lbWeek: (week: string) => `lb:week:${week}`,
  lbNames: 'lb:names',
  savesPending: 'saves:pending',
  savesWorkerLock: 'saves:pending:lock',
} as const;

export const channels = {
  configReload: 'config:reload',
  sessionRevoked: 'session:revoked',
} as const;

export const TTL = {
  session: 24 * 3600,
  presence: 30,
  presenceRefresh: 10,
  group: 10 * 60,
  gameInstance: 2 * 3600,
  reconnect: 60,
  lbWeek: 12 * 7 * 24 * 3600,
} as const;

export const LIMITS = {
  input: { max: 30, windowSec: 1 },
  chat: { max: 5, windowSec: 10 },
} as const;
