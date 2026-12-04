import { col, ItemDoc } from '../db/mongo';
import { AppError } from '../errors';

let cache: Map<string, ItemDoc> | null = null;

/** Catalogue figé (26 objets) : chargé une fois puis gardé en mémoire. */
export async function catalog(): Promise<Map<string, ItemDoc>> {
  if (!cache) cache = new Map((await col.items().find().toArray()).map((i) => [i._id, i]));
  return cache;
}
export const resetCatalogCache = () => (cache = null);

export async function getItem(id: string): Promise<ItemDoc> {
  const item = (await catalog()).get(id);
  if (!item) throw new AppError('ITEM_UNKNOWN', 'Objet inconnu', 404);
  return item;
}
