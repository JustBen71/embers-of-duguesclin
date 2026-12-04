import { keys, LIMITS } from '../db/keys';
import { redis } from '../db/redis';

/** INCR + EXPIRE NX dans un MULTI : true si l'action est autorisée (EF-21). */
export async function hit(key: string, max: number, windowSec: number): Promise<boolean> {
  const res = await redis().multi().incr(key).expire(key, windowSec, 'NX').exec();
  return (res![0][1] as number) <= max;
}

export const allowInput = (pid: string) => hit(keys.rateInput(pid), LIMITS.input.max, LIMITS.input.windowSec);
export const allowChat = (pid: string) => hit(keys.rateChat(pid), LIMITS.chat.max, LIMITS.chat.windowSec);
