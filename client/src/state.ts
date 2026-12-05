/** État partagé du client. Les règles et le catalogue viennent du serveur (aucune valeur de jeu en dur). */
export interface Me { _id: string; pseudo: string; role: string; level: number; xp: number; gold: number; introSeen: boolean; stats: { gamesPlayed: number; victories: number }; bestScore: { value: number } }
export interface Item { _id: string; type: 'weapon' | 'armor' | 'consumable'; class: string | null; rarity: string; name: string; bonus: { att: number; def: number; hp: number }; value: number; stackMax: number; buyable: boolean; effect: any }
export interface LobbyState { code: string; leaderId: string; state: 'lobby' | 'in_game'; members: { pid: string; pseudo: string; level: number; class: string; ready: boolean }[] }
export interface ChatMsg { pid: string; pseudo: string; text: string; sentAt: string }

export const state = {
  token: sessionStorage.getItem('token') as string | null,
  me: null as Me | null,
  config: null as any,
  catalog: new Map<string, Item>(),
  lobby: null as LobbyState | null,
  chat: [] as ChatMsg[],
  gameStart: null as any,
  lastEnd: null as any,
  myUpgrade: null as string | null,
};

export function setToken(t: string | null) {
  state.token = t;
  if (t) sessionStorage.setItem('token', t);
  else sessionStorage.removeItem('token');
}

export const CLASS_NAMES: Record<string, string> = { warrior: 'Guerrier', mage: 'Mage', archer: 'Archer' };
export const RARITY_NAMES: Record<string, string> = { common: 'Commun', rare: 'Rare', epic: 'Épique', legendary: 'Légendaire' };
export const xpForLevel = (n: number) => state.config.progression.xpPerLevelSq * (n - 1) ** 2;
