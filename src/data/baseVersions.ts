/**
 * Versions de référence d'un formulaire d'édition (T5, qualification de P63).
 *
 * Un formulaire qui édite un élément existant travaille sur une COPIE prise à son ouverture. La
 * synchronisation (V4.2) peut actualiser le cache pendant qu'il reste ouvert : la version courante
 * du cache n'est alors plus celle de la copie. Sans précaution, l'enregistrement partirait de la
 * version actualisée, serait accepté, et réécrirait en silence les changements faits ailleurs.
 *
 * Le formulaire retient donc, à l'ouverture, la version serveur de chaque ligne de sa copie
 * (`baseVersionsOf`, lue dans le MÊME instantané que la copie), puis enregistre par
 * `withBaseVersions(repo, versions)` : pour ces lignes, la version attendue envoyée au serveur est
 * celle de l'ouverture, jamais la version actualisée du cache. Le serveur (`apply_changeset`) la
 * compare à la version courante : si l'élément a changé entre-temps, le lot ENTIER est refusé
 * (409 `version_conflict`) et le traitement des conflits de V4.3 s'applique (rechargement,
 * formulaire fermé, l'utilisateur rouvre l'élément). Aucune fusion, aucune nouvelle tentative.
 *
 * Mode local : aucune version (`data.versions` absent) et aucun dépôt Cloud ; `withBaseVersions`
 * rend alors le dépôt inchangé.
 */
import type { DataSnapshot } from '@/domain/types';
import type { NexoraRepository } from './contracts';
import type { Key } from './storage';
import type { TableName } from './tables';

/** Version serveur d'une ligne au moment où le formulaire a pris sa copie. */
export interface BaseVersion {
  readonly table: TableName;
  readonly key: Key;
  readonly version: number;
}

/** Accès du dépôt Cloud à une vue dont les opérations partent des versions de référence données. */
export const WITH_BASE_VERSIONS: unique symbol = Symbol('nexora.withBaseVersions');

/** Clé de `DataSnapshot.versions` (`keyStr` : clé déjà sous forme canonique, `keyString`). */
export const versionMapKey = (table: string, keyStr: string): string => `${table}\u0000${keyStr}`;

/**
 * Forme canonique d'une clé, IDENTIQUE à `keyString` de `cloud/transport` (vérifié par
 * `cloud/baseVersions.test.ts`). Recopiée ici pour que le mode local ne charge aucun module Cloud
 * (V3.5, `app/localBundle.test.ts`).
 */
export const canonicalKey = (key: Key): string => JSON.stringify(key);

/** Versions, dans l'instantané affiché, des lignes `keys` de `table` (lignes sans version : omises). */
export function baseVersionsOf(data: Pick<DataSnapshot, 'versions'>, table: TableName, keys: readonly Key[]): BaseVersion[] {
  const out: BaseVersion[] = [];
  for (const key of keys) {
    const version = data.versions?.get(versionMapKey(table, canonicalKey(key)));
    if (version !== undefined) out.push({ table, key, version });
  }
  return out;
}

/**
 * Dépôt dont les opérations envoient, pour les lignes de `bases`, la version de référence comme
 * version attendue. Sans version de référence, ou hors mode Cloud : le dépôt lui-même.
 */
export function withBaseVersions(repo: NexoraRepository, bases: readonly BaseVersion[] | null | undefined): NexoraRepository {
  if (!bases?.length) return repo;
  const view = (repo as unknown as Record<symbol, unknown>)[WITH_BASE_VERSIONS];
  return typeof view === 'function' ? (view as (b: readonly BaseVersion[]) => NexoraRepository).call(repo, bases) : repo;
}
