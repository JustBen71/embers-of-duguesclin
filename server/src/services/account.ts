import { ObjectId } from 'mongodb';
import { col } from '../db/mongo';
import { keys } from '../db/keys';
import { redis } from '../db/redis';
import { revokePlayer } from './auth';
import { removeFromLeaderboards } from './leaderboard';

/** Suppression de compte (EF-02) : données personnelles supprimées, parties anonymisées. */
export async function deleteAccount(pid: string) {
  const _id = new ObjectId(pid);
  await Promise.all([
    col.chatMessages().deleteMany({ playerId: _id }),
    col.merchantTransactions().deleteMany({ playerId: _id }),
    col.games().updateMany(
      { 'players.playerId': _id },
      { $set: { 'players.$[p].playerId': null, 'players.$[p].pseudo': '[supprimé]' } },
      { arrayFilters: [{ 'p.playerId': _id }] },
    ),
  ]);
  await col.players().deleteOne({ _id });
  await revokePlayer(pid, 'account_deleted');
  await redis().del(keys.reconnect(pid), keys.playerGroup(pid), keys.rateInput(pid), keys.rateChat(pid));
  await removeFromLeaderboards(pid);
}
