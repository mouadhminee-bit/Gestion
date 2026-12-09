# NEXORA — Suivi technique (réserves et points ouverts)

Registre des réserves formulées lors des validations de lots. Une réserve est levée
uniquement par un lot validé qui la traite explicitement (test à l'appui).

## Réserves bloquantes pour l'activation du cloud en production

| # | Réserve | Origine | Traitement prévu | Condition de levée |
|---|---|---|---|---|
| R1 | **Restauration de sauvegardes entre utilisateurs** : `restoreBackup` réutilise les identifiants de la sauvegarde. En local (même base), restaurer chez u2 la sauvegarde de u1 réattribue les lignes de u1 ; côté PostgreSQL, la clé primaire globale provoquerait une collision. **V3.4-d (arbitrage A2)** : en mode aligné, cette restauration sur le même serveur est refusée (`duplicate_key`), rien n'est écrit — attendu par `contract.test.ts` ; remappage reporté à V5. | Lot 2 (test `it.fails` dans `contract.test.ts`) | Lot 7 : remappage complet des identifiants (y compris références et clés textuelles d'échéances / notifications) | Le test `it.fails` devient un test normal et passe ; restauration d'une même sauvegarde dans deux comptes sans collision |
| R2 | **Atomicité de `saveAsset` et de la valorisation initiale** : l'actif et sa première valorisation sont écrits dans deux opérations distinctes. Constat complémentaire (audit Lot 4) : la valorisation était validée **après** l'écriture de l'actif (valorisation invalide → actif créé puis erreur, y compris en mode local) ; `resetToEmpty` enchaînait trois écritures non atomiques. | Lot 2 (§ 8.7 du rapport) | **Lot 4, étape 4.1** : `saveAsset` et `resetToEmpty` en une seule transaction, validations avant toute écriture | Panne simulée entre les deux écritures → ni actif ni valorisation (test sur les deux repositories) — **corrigée et testée à l'étape 4.1 (23 tests, contrôles par mutation, `docs/LOT4_PLAN.md` § 4) ; levée formelle à la validation du Lot 4** |
| R3 | **Concurrence entre plusieurs appareils** : `CloudRepository` sérialise les appels d'une instance, mais deux appareils peuvent modifier la même ligne. | Lot 2 (§ 8.1) | Lot 3 : colonne `version` et métadonnées de synchronisation ; Lot 4 : contrôle de version optimiste dans `apply_changeset` (rejet + rechargement, sans fusion automatique) ; Lot 5 : récupération des changements | Test à deux clients : la seconde écriture concurrente sur une ligne est rejetée avec un conflit, aucune donnée n'est perdue — **partiellement réalisé (étape 4.3)** : protocole ChangeSet v1 (versions attendues, `changesetId`), versions dans le cache, serveur simulé : la seconde écriture concurrente est rejetée en entier, rien n'est perdu (deux appareils, deux onglets, lecture hors transaction — `docs/LOT4_PLAN.md` § 6). **Étape 4.4 (implémentée, non qualifiée)** : contrôle optimiste dans PostgreSQL (`apply_changeset`, migration 8) — toutes les versions vérifiées avant écriture, verrou par utilisateur ; testé avec deux sessions réelles (seconde écriture → `version_conflict`, rien d'écrasé) sur PG 16/17 éphémères (`docs/LOT4_PLAN.md` § 7). ~~**Restent** : qualification 4.5 (suites adaptées) et 4.6 (HTTP), rechargement après conflit (Lot 5)~~ — **mis à jour (Lot 0)** : contrôle optimiste qualifié sur la pile Supabase **locale** (suites adaptées : SQL 1 847 / 1 847 ; HTTP 302 / 302 avec deux utilisateurs réels : seconde écriture concurrente → `version_conflict`, rien d'écrasé ; deux requêtes simultanées → une seule acceptée), reproduit à l'identique dans le Codespace (`docs/LOT0_QUALIFICATION.md` § 10). **Restent** : qualification hébergée, rechargement après conflit (Lot 5) — **mis à jour (V4.3, 01/12/2026)** : rechargement des lignes en conflit, mise à jour du cache et message, sans fusion, implémentés et qualifiés **en local** (tests applicatifs et navigateur réel contre la pile Supabase locale : voir section V4.3) ; **recetté sur NEXORA-DEV le 03/12/2026 (P62 : 22 / 22)** |

## Points ouverts (non bloquants, à suivre)

| # | Point | Origine | Lot |
|---|---|---|---|
| P1 | Cache cloud en retard si l'écriture du cache échoue après acceptation du serveur. **Atténué à l'étape 4.3** : le résultat accepté est conservé et réappliqué avant toute nouvelle écriture (`CloudCacheWriteError`) ; perdu si l'application est fermée entre-temps → rattrapage par la récupération des changements. **V3.4** : le chargement complet exécuté à chaque ouverture de session ou rechargement remplace le cache par l'état du serveur, ce qui rattrape un tel écart dès que ce chargement réussit ; effectif dans l'application une fois les écritures Cloud branchées (V3.5). **Effectif depuis V3.5** (écritures branchées ; chargement complet à chaque ouverture de session) | Lot 2 § 8.2 | 5 |
| P2 | `ChangeSet` sans version ; correspondance des tables `users` / `meta` vers le serveur. **Correspondance traitée à l'étape 4.2** (`src/data/cloud/mapping.ts` : `users` → `profiles` en mise à jour seule, `meta` exclue — `docs/LOT4_PLAN.md` § 5) ; **version du `ChangeSet` : traitée à l'étape 4.3** (protocole v1, `docs/LOT4_PLAN.md` § 6) ; `meta` exclue du protocole (locale, jamais transmise, refusée par le serveur simulé — § 6.10) | Lot 2 § 8.3 | 4 |
| P3 | Références orphelines possibles dans les données locales existantes (suppressions physiques en IndexedDB : compte supprimé encore référencé par un objectif, etc.) : à détecter et réparer avant toute migration des données Edge | Cadrage Lot 3 | lot « migration Edge » |
| P4 | Pièces jointes exclues des sauvegardes JSON alors que `transactions.attachmentId` est conservé. **Traité par le correctif Backup / Restore v2 (en attente de validation)** : pièces jointes exportées (base64) et restaurées ; une pièce jointe référencée mais absente du fichier (fichier v1) est conservée localement (`docs/BACKUP_RESTORE.md` § 5, tests « 14 » et « 20 ») | existant | v2 / 7 (stockage distant) |
| P5 | Purge des lignes supprimées logiquement (croissance des tombstones) | Cadrage Lot 3 | 8 |
| P6 | `restoreBackup` ne valide aucune ligne : une sauvegarde corrompue ou modifiée à la main peut contenir des valeurs que le schéma refuse. Valider les sauvegardes avant écriture. **Traité par le correctif Backup / Restore v2 (en attente de validation)** : migration et validation stricte (structure, types, identifiants, relations) avant toute écriture, transaction unique contrôlée après écriture (`docs/BACKUP_RESTORE.md` § 2–4 ; 51 tests Local + Cloud) | Lot 3 (rapport § 8) | v2 |
| P7 | Réutiliser l'UUID d'une ligne d'autrui provoque une collision de clé (23505) : révèle l'existence d'un UUID aléatoire, sans accès aux données | Lot 3 | 7 (avec R1) |
| P8 | Une transaction longue retient la borne de récupération (`pg_snapshot_xmin`) : aucune perte, mais retard de synchronisation | Lot 3 | 4–5 — **comportement vérifié sur la vraie fonction `pull_changes` (V4.1, suite 07 S1 : une transaction en cours retient la borne, la ligne validée après elle est différée puis récupérée, aucune perte)** ; reste une propriété assumée (retard, jamais de perte) |
| P9 | Qualification du schéma sur la vraie pile Supabase. **Pile Supabase locale : qualification réussie** (étape 3b, Codespaces : SQL 1 152/1 152, HTTP 143/143, 7 migrations, `major_version = 17` aligné). **Validation sur un projet hébergé : non réalisée** (3b-4 reportée). **Lot 0 (migrations 1 à 8)** : pile Supabase locale, SQL 1 847 / 1 847, HTTP 302 / 302, PostgreSQL 17.11, 1 793 assertions identiques à la référence PG 16 ; résultats reproduits à l'identique dans le Codespace (preuves `docs/qualification/lot4-local-*`). Hébergé : toujours non réalisé (P22) | Lot 3 (étape 3b) | 3b-4 |
| P10 | Inscription impossible si le rôle `postgres` n'a pas `BYPASSRLS` (déclencheur `handle_new_user`, RLS forcée sur `profiles`). **Résolu pour la pile Supabase locale testée** (Q1 positive ; profil créé à l'inscription vérifié par la suite HTTP 143/143). **Reste ouvert : vérification sur un projet hébergé**. Lot 0 : toujours vérifié sur la pile locale (inscription de deux utilisateurs réels, profil créé, HTTP 302 / 302) ; hébergé non réalisé (P22) | Étape 3b | 3b-4 |

## Points clos

| # | Point | Clôture | Preuves |
|---|---|---|---|
| P11 | Arrondi des `double precision` dans les réponses de l'API (l'image Supabase fixe `extra_float_digits = 0`) | **Clos pour la pile Supabase locale** — étape 3b, 01/11/2026. Sur un projet hébergé, l'application des réglages de rôle de la migration 7 reste à vérifier dans le cadre de P9 | Perte localisée à la sérialisation de la réponse (écriture et stockage exacts, bits vérifiés) ; correction par la migration 7 ; **143/143 HTTP et 8/8 contrôles de précision** sur la pile locale ; mutation sans migration 7 = mêmes 3 valeurs en échec (`docs/qualification/3b-pg17-local.md` § 6) |

Archivage des preuves : `docs/LOT3B_CLOTURE.md` § 3 (les rapports bruts de l'exécution
Codespaces sont à contrôler par `scripts/check-qualification-evidence.mjs` avant ajout).

Preuves archivées dans `docs/qualification/` (à contrôler par
`node scripts/check-qualification-evidence.mjs docs/qualification <préfixe>`) :

| Préfixe | Migrations | Résultats | Origine | Référence de complétude |
|---|---|---|---|---|
| `3b-local` | 1 à 7 | SQL 1 152, HTTP 143 | étape 3b, Codespace (01/11/2026) | `scripts/qualification-reference/3b-local.json` |
| `lot4-local` | 1 à 8 | SQL 1 847, HTTP 302 | Lot 0, **Codespace** (14/11/2026, 14:58 UTC) ; mêmes signatures que la session cloud, dont les preuves ne sont pas dans le dépôt | `scripts/qualification-reference/lot4-local.json` |

Le contrôleur vérifie la complétude par rapport à ces références (empreinte épinglée ; mise à
jour volontaire : `scripts/qualification-reference/README.md`). Les rapports antérieurs à la
remédiation du Lot 0 n'indiquent ni l'environnement, ni le commit, ni l'empreinte des
migrations ; les suivants les indiquent (`scripts/qualify-supabase.sh`).

## Points ouverts ajoutés à l'étape 4.4 (décisions en attente : `docs/LOT4_PLAN.md` § 7.11)

| # | Point | Lot |
|---|---|---|
| P12 | Les suites SQL du Lot 3 (01–10) et la suite HTTP `rls.mjs` reposent sur des écritures directes d'`authenticated` et sur des invariants que la migration 8 rend faux (politiques du rôle d'écriture, 2 RPC dans `public`) : adaptation à décider (D4-9) avant la qualification 4.5 / 4.6. **Traité (Lot 0, en attente de validation)** : suites adaptées à l'état final, 1 793 / 1 793 sur PG 16, 1 847 / 1 847 et HTTP 302 / 302 sur la pile Supabase locale (`docs/LOT0_QUALIFICATION.md`) | 4.5–4.6 |
| P13 | Rôle `nexora_writer` : création et transfert de propriété des fonctions par `postgres`, `statement_timeout` d'`authenticated` et taille maximale des requêtes de la passerelle à vérifier sur la pile Supabase (D4-10, D4-12). **Vérifié sur la pile Supabase locale (Lot 0)** : rôle créé et propriété transférée par `postgres` non superutilisateur ; `statement_timeout` d'`authenticated` = 8 s, lot de 5 000 opérations appliqué en 2,2 s ; lot > 4 Mio refusé par la fonction (413). **Reste ouvert : projet hébergé** | 4.6 |
| P14 | Croissance de `private.changesets` (une ligne par lot) : purge à définir | 8 |
| P15 | Écarts `MemoryTransport` / serveur (périmètre de `changesetId`, création de profil, `changeset_pending`, codes d'erreur, **clé canonique exigée par le serveur depuis le Lot 0**) : aligner avec le transport HTTP (D4-13). **Livré en V3.3 (plan directeur V1, 19/11/2026) ; levée complète conditionnée à la suppression du mode `legacy`.** `MemoryTransport` est aligné sur le serveur par défaut (lots propres à chaque utilisateur, identité de session, profil créé à l'inscription, clés canoniques, codes d'erreur du serveur, `changeset_pending`, clés primaires globales). Suite de contrat commune `src/data/cloud/transportContract.test.ts` : **12 scénarios exécutés sur les deux transports** (`MemoryTransport` aligné ; `HttpTransport` jusqu'à un serveur PostgREST simulé), **24 / 24**. Limites de couverture : la branche « création de profil interdite » n'est pas exercée (inatteignable pour un utilisateur inscrit) ; `changeset_too_large` n'est vérifié que par les tests HTTP. **Dérogation jusqu'à V3.4** : les cinq anciennes suites (`protocol.test.ts`, `contract.test.ts`, `backup.test.ts`, `undo.test.ts`, `historicalV1.test.ts`) restent temporairement en `{ legacy: true }` (comportement d'avant V3.3, attentes inchangées), pour ne pas anticiper V3.4 — en mode aligné : 96 / 171 échecs, dont 90 `invalid_key` (identifiants fictifs non canoniques), et création du profil par `ensureUser` sans version connue. **Suppression du mode `legacy` obligatoire avant V3.5.** Conditions de levée : (1) V3.4 a fourni le chargement initial et la version du profil ; (2) les cinq anciennes suites utilisent des UUID canoniques et des horodatages valides ; (3) leurs attentes sont alignées sur les codes d'erreur du serveur ; (4) la branche `legacy` et les mécanismes historiques associés (`IsolationViolationError`, identifiants de lot globaux) sont supprimés ; (5) tous les tests passent en mode aligné **Levé en V3.4-d (plan directeur V1, 20/11/2026)** : les cinq conditions sont satisfaites — (1) chargement initial et version du profil fournis par V3.4-a et V3.4-b ; (2) UUID canoniques et horodatages valides dans les cinq suites ; (3) attentes alignées sur les codes du serveur ; (4) mode `legacy`, `apply` / `validateShape` / `resolveLegacy`, identifiants de lot globaux et `IsolationViolationError` supprimés de `MemoryTransport`, code `unknown_changeset` retiré de `CloudProtocolErrorCode` ; (5) 171 / 171 tests des cinq suites en mode aligné (assertions 444 → 448, aucune retirée). Voir la section V3.4 ci-dessous | V3.3 : livré ; **levé en V3.4-d** |

## Points ouverts ajoutés par le correctif Backup / Restore v2 (`docs/BACKUP_RESTORE.md`)

| # | Point | Lot |
|---|---|---|
| P16 | Les liens historiques orphelins (avertissements non bloquants à la restauration : règle → compte supprimé, objectif → compte lié, etc.) sont acceptés en local et par `MemoryTransport`, mais le schéma PostgreSQL les refuse (clés étrangères différées, sauf `attachment_id`) : une restauration cloud serait rejetée en bloc. À traiter avec P3 (détection / réparation) avant toute restauration vers le cloud | 7 (avec P3) |
| P17 | Sauvegardes volumineuses : pièces jointes en base64 dans le JSON (+33 %), fichier lu intégralement en mémoire (limite d'interface 100 Mo). Format d'archive (ZIP : JSON + fichiers) proposé, non implémenté | 7 |
| P18 | La sauvegarde de sécurité est téléchargée avant le remplacement ; son enregistrement effectif sur le disque ne peut pas être vérifié par le navigateur. **Atténué (en attente de validation)** : annulation immédiate, sauvegarde de sécurité conservée en mémoire de l'onglet (`docs/BACKUP_RESTORE.md` § 6.1, tests Local + Cloud, jsdom et E2E). Reste ouvert : perte de l'annulation au rechargement / à la fermeture de l'onglet (le fichier téléchargé est alors le seul recours) | atténué |
| P19 | Constat de revue A1 : le protocole `ChangeSet` (étape 4.3) transmet la ligne complète ; avec `MemoryTransport`, le `blob` des pièces jointes est transmis et stocké (préexistant, `addAttachment` compris). Le futur transport HTTP doit appliquer `toCloudRow()` / `serializeRow()` pour que le fichier ne quitte jamais l'appareil (`docs/BACKUP_RESTORE.md` § 5). **Requalifié (Lot 0)** : rattaché initialement à « 4.5–4.6 », non traité au Lot 0 car aucun transport réseau n'existe ; il relève de l'écriture du transport HTTP. **Réalisé en V3.3 (plan directeur V1, 19/11/2026)** : `HttpTransport` convertit chaque ligne par le mapping (`serializeRow()`) ; le fichier joint (`blob`, champ local) n'est jamais transmis par le transport HTTP (tests validés : contenu du fichier absent de toutes les requêtes, colonnes envoyées = colonnes SQL de `attachments`). **Ne couvre pas le stockage distant des pièces jointes**, prévu ultérieurement (V5 / migration M10, avec P23). `MemoryTransport`, double de test, conserve la ligne TS complète | transport HTTP (V3.3) : réalisé ; stockage distant : V5 / M10 |

## Points ouverts ajoutés au Lot 0 (`docs/LOT0_QUALIFICATION.md`)

| # | Point | Lot |
|---|---|---|
| P20 | Dans `apply_changeset`, toute erreur survenant pendant les écritures d'un lot (hors conflit et erreurs du protocole) est rapportée `invalid_row`, donc comme un refus définitif, y compris une erreur transitoire (ressources, verrou) ; le SQLSTATE d'origine figure dans `details.sqlstate`. Le transport HTTP devra distinguer ces cas, ou la fonction limiter `invalid_row` aux classes 22 / 23 et au refus du déclencheur. **Réalisé en V3.3 (plan directeur V1, 19/11/2026)**, côté transport (fonction serveur inchangée) : `HttpTransport` distingue les erreurs temporaires des refus définitifs — `invalid_row` dont `details.sqlstate` est passager (classes 08, 40, 53, 58 ; `55P03`, `55006`, `57014`, `57P01` à `57P03`) et HTTP 429 → `CloudTransientRejectionError` (lot refusé, rien appliqué, soumissible à nouveau) ; réseau, délai dépassé, HTTP 5xx, `changeset_pending` et réponse illisible → issue inconnue (`CloudTransportError`, lot résolu ensuite). Aucune nouvelle tentative automatique non prévue (`retry(false)`, une seule requête par appel) | transport HTTP (V3.3) : réalisé |
| P21 | **Corrigé au Lot 0 (en attente de validation)** : un lot pouvait écrire deux fois la même ligne sous deux écritures de sa clé (UUID en majuscules, date non normalisée, nombre pour une clé texte). `apply_changeset` exige désormais la forme canonique de la clé (`invalid_key`) ; 8 assertions dans la suite 11 | corrigé |
| P22 | Qualification hébergée : projet de développement **NEXORA-DEV** disponible ; niveaux 1 et 2 (lecture seule) réalisés les 17 et 18/11/2026 (`docs/LOT0_QUALIFICATION.md` § 13). Restent les écritures, les migrations et les suites ; P9, P10, P11, P13 restent ouverts | avant le Lot 1 |

## Points ouverts ajoutés par la revue contradictoire et la remédiation du Lot 0

Statuts au 14/11/2026. Ces points ne sont pas des objectifs du Lot 0 sauf mention contraire ;
ils sont consignés pour être traités dans le lot indiqué.

| # | Point | Statut | Lot |
|---|---|---|---|
| P23 | `transactions.attachment_id` n'a pas de clé étrangère (exception de la migration 4 : restauration sans pièces jointes). Conséquence : un utilisateur peut y inscrire l'identifiant d'une pièce jointe d'un autre. Sans effet tant qu'aucun fichier n'est servi ; le futur stockage de fichiers ne devra **jamais** autoriser un accès sur la seule base de cette référence (contrôle du propriétaire de la pièce jointe obligatoire) | ouvert, documenté | stockage des pièces jointes (Lot 7 du dépôt) |
| P24 | GraphQL : sur la pile Supabase locale, l'extension n'est pas activée ; les assertions GraphQL de `rls.mjs` acceptent la réponse d'erreur « extension non activée » et ne prouvent donc rien. À rendre strictes (échec ou « non applicable » explicite). GraphQL est **également désactivé sur NEXORA-DEV** (constaté le 17/11/2026) : le cas « non applicable » est nécessaire aussi sur l'hébergé | ouvert | avant le Niveau 3 (E5) |
| P25 | `service_role` conserve tous les privilèges (suppression physique et `TRUNCATE` compris) et contourne la RLS ; aucun test ne l'encadre. Sa clé ne doit jamais atteindre le frontend ni un dépôt | ouvert, risque à encadrer | qualification hébergée / Lot 8 |
| P26 | Profil PostgreSQL 17 **éphémère** (binaires du paquet npm, comme à l'étape 3b) non exécuté au Lot 0 ; PostgreSQL 17 n'est couvert que par l'image 17.11 de la pile Supabase locale | ouvert, à clarifier (exécuter ou retirer de l'étape 4.5) | Lot 0 (avant validation technique) |
| P27 | Couverture HTTP des clés étrangères composites : 6 sur 25 par l'API ; les 25 sont couvertes par la suite SQL 02 | ouvert, non bloquant | optionnel |
| P28 | Synchronisation incrémentale : aucune fonction serveur de lecture des changements n'existe (seul un prototype figure dans l'outillage de test) ; une nouvelle migration et sa qualification seront nécessaires | **levé (V4.1)** : fonction `public.pull_changes` livrée (migration 9), qualifiée sur la pile Supabase **locale** (22/11/2026) et **appliquée sur NEXORA-DEV** (23/11/2026, P52 levé) ; validation fonctionnelle sur DEV distincte (P55) — voir section V4.1 | récupération des changements (Plan directeur V1, V4.1) |
| P29 | Contrôles de sécurité par mutation (10) : **versionnés par la remédiation** (`scripts/security-mutations/`, portage vérifié identique à l'original ; 10 / 10 détectées, mêmes nombres d'échecs qu'au Lot 0). Restent : pas d'automatisation côté HTTP ; exige les binaires PostgreSQL 16 | traité, en attente de validation | Lot 0 |
| P30 | Délai d'exécution (`statement_timeout` d'`authenticated` = 8 s) : lot de 5 000 opérations appliqué en 3,09 s sur la pile locale du Codespace (2,2 s dans la session cloud) ; mesure hébergée manquante (voir P13) | partiellement traité | qualification hébergée |
| P31 | Quotas et purge : aucun quota par utilisateur ; purges des lignes supprimées (P5) et de `private.changesets` (P14) non définies | ouvert, à traiter avant l'ouverture publique | Lot 8 |

Les erreurs transitoires classées comme refus définitifs restent suivies par P20 (transport HTTP) — réalisé en V3.3, voir P20.

## Points ouverts ajoutés par la qualification hébergée (17 et 18/11/2026)

| # | Point | Statut | Lot |
|---|---|---|---|
| P32 | Déclencheur d'événement `ensure_rls` de NEXORA-DEV (`public.rls_auto_enable()`, `SECURITY DEFINER`, propriétaire `postgres`) : active la RLS, sans la forcer, sur les tables créées dans `public` uniquement ; erreurs interceptées et seulement journalisées. Compatible avec les migrations 1 à 8 (la migration 6 active et force la RLS ; `private` et `tests` non concernés) | constaté, compatible | Niveau 4 (à observer) |
| P33 | Migration 7 : `postgres` détient l'option ADMIN sur `anon`, `authenticated`, `service_role`, mais ces rôles sont réservés par `supautils` et `extra_float_digits` n'est pas dans `supautils.privileged_role_allowed_configs` ; l'hébergé a `extra_float_digits = 0` (P11 confirmé). Réussite de la migration 7 incertaine | ouvert | Niveau 4 |
| P34 | Privilèges par défaut de NEXORA-DEV plus restrictifs que la pile locale (tables créées par `postgres` : `Dxtm` seulement pour `anon`, `authenticated`, `service_role` ; fonctions et séquences réservées à `postgres`). Les migrations procèdent par `revoke all` puis par des droits explicites ; l'effet sur les assertions des suites (notamment `service_role`) reste à vérifier | ouvert | Niveau 3 |

## Plan directeur V1 — V3.3 : transport HTTP vers les fonctions d'écriture (19/11/2026)

Périmètre (ligne V3.3 du plan directeur V1) : `HttpTransport` vers `apply_changeset` et
`resolve_changeset` (P19, P20), tests de contrat communs avec `MemoryTransport` (P15).
Aucun branchement dans l'application (V3.4 et V3.5 non commencées).

| Contrôle | Résultat |
|---|---|
| Suite complète (tests simulés) | 1 669 / 1 669 |
| Contrat commun `MemoryTransport` / `HttpTransport` (P15, simulé) | 24 / 24 (12 scénarios × 2 transports) |
| Tests du transport HTTP `src/data/cloud/HttpTransport.test.ts` (simulé) | 41 / 41 |
| Défauts introduits volontairement (contrôle par mutation) | 6 / 6 détectés |
| TypeScript et build | réussis |
| **Essais réels sur NEXORA-DEV — refus uniquement** | 10 / 10 ; 13 requêtes ; les 9 appels des fonctions refusés (409, 403, 400, 401), aucune écriture ; ligne `accounts` du compte de test B relue identique (versions comprises) ; session Auth du compte B ouverte puis fermée |
| Schéma, migrations, RLS, configuration Auth | aucun changement |
| Git | aucun commit ni push à la date de cette clôture documentaire |

Rapport des essais réels (hors dépôt, sans secret) :
`/workspaces/nexora-n2/v3-3/resultats/transport-dev-20261119T122258Z.json`,
SHA-256 `04009962781f55bf49ef7f946775b58d932a9c6fbefbe91d67e7acc1d1475a6b`.

Réserves de V3.3 : **P15** (levée complète conditionnée à la suppression du mode `legacy`,
obligatoire avant V3.5) et **P35** ci-dessous.

| # | Point | Statut | Lot |
|---|---|---|---|
| P35 | **Chemin de succès non validé réellement sur NEXORA-DEV** : V3.3 n'a exécuté sur DEV que des refus (décision du 19/11/2026 : aucune donnée des comptes de test modifiée) ; le chemin de succès n'est couvert qu'en simulation et **ne doit pas être considéré comme acquis**. Critère restant : exécuter réellement un `apply_changeset` accepté ; appeler ensuite `resolve_changeset` sur le même lot ; vérifier le résultat `replayed` ; vérifier que les données persistées correspondent exactement au lot soumis | **levée (V3.7, 21/11/2026)** : lot accepté puis `replayed`, voir section V3.7 | **V3.7** (report acté en V3.5, arbitrage A6 : essai dédié sous autorisation d'écriture sur DEV) |

## Plan directeur V1 — V3.4 : chargement initial des données Cloud (19 et 20/11/2026)

Périmètre (ligne V3.4 du plan directeur V1) : lecture des tables filtrée par la RLS,
conversion par `deserializeRow`, écriture des lignes et de leurs versions dans le cache en une
seule transaction, à l'ouverture de session et au rechargement. `CloudRepository` n'est pas
branché (V3.5). Aucune modification du schéma, des migrations, de la RLS ni de l'Auth.

| Sous-étape | Contenu | Fichiers principaux |
|---|---|---|
| V3.4-a — lecture | Lecture des 18 tables sans filtre `deleted_at`, filtre sur le propriétaire, tri sur la clé, pages de 1 000 lignes avancées du nombre de lignes reçues, nombre total exact à chaque page et contre-vérification HEAD des 18 tables (preuve d'intégralité), `.retry(false)`, délai de 30 s, requêtes séquentielles ; contrôles : propriétaire, version ≥ 1, P-7 (exactement 1 profil actif, 0 ou 1 ligne de paramètres) | `src/data/cloud/CloudReader.ts`, `HttpReadSource.ts` ; `MemoryTransport.readSource` ; lecture GET / HEAD du simulateur |
| V3.4-b — chargeur | Préparation complète (utilisateur, clés, versions, totaux), puis une transaction IndexedDB sur les 18 tables métier et `serverVersions` : vidage, lignes actives, toutes les versions (clés supprimées : `deleted: true`, sans contenu) ; `meta` et la base locale `nexora` jamais touchées | `src/data/cloud/CloudLoader.ts` |
| V3.4-c — cycle de vie | Chargement déclenché sur l'identifiant de l'utilisateur ; ordre : ouverture du cache, vérification de session, purge des caches des autres utilisateurs (P-3), lecture, préparation, vérification juste avant l'écriture, écriture, revérification ; invalidation des chargements caducs ; D6 (suppression du cache à la déconnexion, au changement de compte, sur session refusée par Auth ; jamais sur panne réseau) ; écrans de chargement et d'erreur (« Réessayer », « Se déconnecter » utilisable hors ligne) ; révocation du cache supprimé par un autre onglet (`CloudCacheDB`, gestionnaire `versionchange` qui renvoie `false`) | `cloudLoadCycle.ts`, `cloudCaches.ts`, `CloudCacheDB.ts`, `useCloudData.ts`, `useCloudSession.ts` (`endedUserId`), `CloudApp.tsx`, 24 dictionnaires (5 clés, `cloud.pending` corrigé) |
| V3.4-d — P15 | Cinq suites migrées en mode aligné, mode `legacy` supprimé, `unknown_changeset` retiré du contrat, test D6 ajouté | `MemoryTransport.ts`, `transport.ts`, 5 suites, `transportContract.test.ts` |

Décisions actées pendant le cadrage et l'exécution : D-1 (versions des clés supprimées
conservées), D-2 (déclenchement avec écrans), D-3 (règles de suppression du cache), D-4 (P15 en
V3.4-d), P-1 (une requête par table sans filtre `deleted_at`), P-2 (deux écarts au texte du
plan : lecture des lignes supprimées pour leurs versions ; D6 réalisée en V3.4 au lieu de V3.2,
étendue au changement de compte et à la session invalide), P-3 (purge), P-4 (« Se déconnecter »
sur l'écran d'erreur), P-5 (réglages de lecture), P-6 (résidu accepté : base vide recréée puis
supprimée aussitôt, sans requête ni donnée), P-7 (contrôle profil / paramètres), contrôle
« version ≥ 1 » dans le lecteur, routes Auth ajoutées au simulateur de test (V3.4-c), port de
données instantané injecté dans les tests V2.5, arbitrages A1 à A3 de V3.4-d (dont l'extension
ponctuelle d'A3 au test `resetToEmpty` de `backup.test.ts`).

| Contrôle (20/11/2026) | Résultat |
|---|---|
| Suite complète (tests simulés) | 1 779 / 1 779 (58 fichiers) |
| Tests ajoutés | V3.4-a 44 ; V3.4-b 23 ; V3.4-c 41 ; V3.4-d 2 (test D6 sur les deux transports) |
| Cinq suites migrées (P15) | 171 / 171 ; assertions 444 → 448 |
| Défauts introduits volontairement | V3.4-a 12 / 12 ; V3.4-b 12 / 12 ; V3.4-c 15 / 15 ; V3.4-d 7 / 8 détectés, le 8ᵉ (D2) étant une mutation équivalente |
| TypeScript et build | réussis ; mode local fonctionnellement inchangé (différences du build limitées aux traductions, à la constante `PRIMARY_KEYS`, à deux exports et à des renommages du minificateur ; le code Cloud n'est livré que dans le module `CloudApp` chargé à la demande) |
| Essais réels sur NEXORA-DEV | aucun en V3.4 (voir P39) |
| Schéma, migrations, RLS, configuration Auth | aucun changement |
| Git | aucun commit ni push à la date de cette clôture documentaire |

Points consignés en clôture de V3.4 :

| # | Point | Statut | Lot |
|---|---|---|---|
| P36 | **D2 — mutation équivalente** (V3.4-d) : dans `MemoryTransport`, la comparaison « clé non canonique » est inatteignable, la conversion préalable par le mapping refusant déjà toute clé non canonique (UUID en minuscules exigés) ; ce refus est couvert par `transportContract.test.ts` (clé en majuscules → `invalid_key`) | acté, sans action | — |
| P37 | **Validation dans un vrai navigateur** : ordre « fin de la transaction, puis suppression » prévu par la norme IndexedDB (fake-indexeddb 6.0.0 supprime d'abord ; seul l'état final est vérifié), comportement multi-onglets (`BroadcastChannel` du SDK : testé sous jsdom avec le vrai SDK et le `BroadcastChannel` de Node, non dans un navigateur), quota IndexedDB réel (simulé), réouverture du cache après suppression | **levée (V3.7)**, une limite consignée (suppression pendant une écriture en cours non testée) | V3.7 |
| P38 | **Hypothèse H1** (preuve d'intégralité de la lecture) : aucune ligne métier n'est effacée physiquement pendant un chargement (`authenticated` sans `DELETE`, suppression logique par `apply_changeset`, clés jamais modifiées). À réexaminer avant toute purge (P5, P14, P31) ou toute suppression de compte | ouvert | avant V7 |
| P39 | **Lecture et chargement non validés sur NEXORA-DEV** : lecture seule, sans aucune écriture — distinct de **P35**, qui porte sur l'écriture (lot accepté, puis `replayed`). les essais réels en lecture seule prévus au cadrage (chargement du compte B comparé à une lecture directe, profil du compte A, isolation, conversion des 18 tables réelles, jeton falsifié, déconnexion réelle) n'ont pas été réalisés ; seule une ligne `accounts` réelle a été convertie (V3.3) | **levée (V3.7)** après la correction C1 | **V3.7**, sur autorisation (report acté en V3.5, arbitrage A6) |
| P40 | **Lecture non transactionnelle entre les 18 tables** : une modification sur place pendant un chargement laisse une version antérieure dans le cache (sans danger : l'écriture suivante est refusée par conflit) ; un instantané exact relève de V4 (M9, borne P8). Pièces jointes chargées sans fichier (`blob` local, jamais transmis) : sans effet tant qu'elles sont désactivées en mode Cloud | accepté ; **atténué par V4.2 (qualifié en local, 24/11/2026)** : la borne de récupération est prise AVANT la lecture complète, donc une version antérieure laissée par le chargement est remplacée à la synchronisation suivante (test R2) ; non vérifié sur DEV (P57) ; pièces jointes : inchangé | V4 / V5 |
| P41 | Comportements de V3.2 conservés : une déconnexion faite dans un autre onglet s'affiche « session expirée » dans les onglets restants ; un `SIGNED_IN` venu d'un autre onglet est accepté sans nouvelle vérification (le changement de compte entre onglets repose sur ce comportement). Suppression du cache en arrière-plan, bornée à 5 s ; un cache dont la suppression est bloquée est purgé à l'ouverture de session suivante. Traductions des 5 nouvelles clés et de `cloud.pending` non relues par des locuteurs natifs | comportements **constatés en vrai navigateur et acceptés (V3.7, B4)** ; traductions : ouvert | V6 |
| P42 | **SMTP personnalisé** (réserve de clôture de V2, 19/11/2026) : NEXORA-DEV exige la confirmation de l'e-mail (V2.3) et utilise le serveur d'e-mail par défaut de Supabase, limité ; l'inscription réelle d'un nouvel utilisateur requiert un SMTP personnalisé, à configurer avant l'étape 2 (confirmation de l'e-mail) du parcours de V3.7 | **levée (V3.7)** : SMTP sandbox actif, inscription réelle confirmée | avant l'étape 2 de V3.7 |

Réserves toujours ouvertes après V3.4 : **P35** (chemin de succès réel sur DEV, au plus tard
V3.5 ou V3.7), **P42** (SMTP, avant l'étape 2 du parcours V3.7), P37, P39, P41.

## Plan directeur V1 — V3.5 : branchement de `CloudRepository` et onboarding Cloud (20/11/2026)

Périmètre (ligne V3.5 du plan directeur V1) : en mode Cloud avec session,
`CloudRepository(uid, HttpTransport)` remplace le dépôt local ; l'onboarding Cloud
(`ensureUser` après le chargement) crée profil, paramètres et catégories en un seul lot ; démo,
pièces jointes et restauration désactivées en mode Cloud jusqu'à V5. Aucun accès à DEV ni à
PROD, aucune modification du schéma, des migrations, de la RLS ni de l'Auth.
`CloudRepository`, `CloudStorage`, les transports et le chargement (V3.3, V3.4) sont inchangés
(seul l'en-tête de `CloudRepository.ts` est mis à jour).

**Option O1 (décision du 20/11/2026, après l'échec du test décisif T3)** : les lectures faites
à travers `CloudRepository` sortent de la zone de suivi de Dexie (file d'appels sérialisés) ;
`useLiveQuery` ne recalculait donc jamais l'instantané. L'affichage lit désormais le cache par un
lecteur en lecture seule (`CloudSnapshotReader` : règles de `RepositoryCore.snapshot` sur
`DexieStorage(cache)`, seul `snapshot()` exposé) ; toutes les écritures passent par
`CloudRepository`. Le cache ne reçoit que le chargement initial et les lots confirmés par le
serveur : le lecteur n'affiche jamais une écriture en cours, refusée, à l'issue inconnue, ni un
lot accepté dont l'écriture dans le cache a échoué (vérifié cas par cas).

| Élément | Contenu | Fichiers principaux |
|---|---|---|
| Espace de travail | Contenu de `Root` extrait dans `Workspace` (instantané → onboarding ou application), partagé par les deux modes ; sans import Cloud | `src/app/Workspace.tsx`, `src/App.tsx` |
| Branchement | Après chargement réussi : espace de données de la session (`CloudCacheDB(uid)`, `CloudRepository(uid, HttpTransport)` derrière une garde, lecteur O1), recréé à chaque changement de compte, fermé au démontage ; erreur de l'espace contenue dans la session | `src/data/cloud/cloudWorkspace.ts`, `CloudSnapshotReader.ts`, `src/features/auth/CloudApp.tsx` |
| Capacités | Compte Cloud transmis à l'application (`AppProvider`, `Onboarding`) ; `useSnapshot` accepte le lecteur | `src/app/AppContext.tsx` |
| Désactivations (A5) | Interface : démo (accueil, paramètres), restauration, champ de pièce jointe masqués (export conservé, note `cloud.limited`) ; dépôt : `addAttachment`, `restoreBackup`, `replaceWithSnapshot` refusés (`CloudFeatureUnavailableError`) par une garde extérieure à `CloudRepository`, sans requête | `Onboarding.tsx`, `Settings.tsx`, `TransactionForm.tsx`, `cloudWorkspace.ts` |
| Compte (A4) | Section minimale : adresse et « Se déconnecter » dans les paramètres, et sur l'accueil Cloud ; section complète en V4.5 | `Settings.tsx`, `Onboarding.tsx` |
| Fin de session | États d'interface mémorisés (filtres, mois, dernier compte) effacés à la déconnexion et au changement de compte ; langue et thème conservés | `src/app/uiState.ts`, `CloudApp.tsx` |
| Erreurs (A2) | Erreurs d'écriture Cloud traduites, sans détail technique (conflit, issue inconnue, indisponibilité, session refusée, refus, cache non mis à jour, fonction indisponible) ; 8 clés dans les 24 langues, `cloud.pending` retirée | `src/components/ui/Toast.tsx`, 24 dictionnaires |
| Sélection | `effective = supabase` en mode Cloud correctement configuré ; diagnostic mis à jour | `src/data/backend.ts` |

Adaptations de tests existants : la barrière (`CloudApp`, `CloudData`, `CloudMultiTab`) reçoit
un espace factice reproduisant l'ancien écran d'attente (`src/test/cloudWorkspaceStub.ts`) ; le
parcours sans réseau de `CloudApp.test.ts` utilise un espace de données factice et vérifie
l'accueil Cloud ; le test de source de Decision Lab lit `Workspace.tsx` ; le test de sélection
attend `effective = supabase`. Le test de contrat « `CloudRepository` ne redéfinit aucune méthode
métier » est conservé tel quel (la garde de A5 a été déplacée hors de la classe pour le
respecter).

| Contrôle (20/11/2026) | Résultat |
|---|---|
| Suite complète (tests simulés) | 1 812 / 1 812 (62 fichiers) |
| Tests ajoutés | 33 : lecteur O1 10 ; parcours de bout en bout simulé (vrai SDK, serveur simulé, fake-indexeddb) 8 ; messages d'erreur et 24 langues 13 ; graphe d'imports du mode local 2 |
| T3 (rafraîchissement) | réussi : onboarding → application sans rechargement ; écriture appliquée par le serveur mais non confirmée → invisible, puis affichée après confirmation |
| Défauts introduits volontairement | 9 / 10 détectés ; le 10ᵉ (dépendance de l'effet de l'espace sur l'utilisateur) est une mutation équivalente, la clé par utilisateur recréant déjà l'espace |
| Mode local | aucun module Cloud dans le graphe statique ; bundle principal sans `apply_changeset`, `resolve_changeset` ni `nexora-cache` (code Cloud dans le seul module `CloudApp` chargé à la demande) |
| TypeScript et build | réussis |
| Essais réels sur NEXORA-DEV | aucun (P35 et P39 reportés en V3.7, arbitrage A6) |
| Git | aucun commit ni push à la date de cette clôture documentaire |

Points consignés en clôture de V3.5 :

| # | Point | Statut | Lot |
|---|---|---|---|
| P43 | **Onboarding Cloud en 4 lots** (A1, parcours inchangé) : profil + paramètres + catégories ; paramètres ; premier compte ; fin d'onboarding. Une interruption laisse un état repris par l'accueil (`ensureUser` n'écrit rien la seconde fois, testé) ; cas résiduel : compte en double si le 3ᵉ lot est accepté et le 4ᵉ échoue | accepté | — |
| P44 | **Date de création du profil** : après `ensureUser`, le cache porte la date du client, le serveur conserve la sienne (`profiles.created_at` jamais écrit par le client) ; écart corrigé au chargement suivant (A3) | accepté | — |
| P45 | **Lots volumineux** en mode Cloud (« Effacer toutes les données », « Repartir de zéro », import CSV) : un seul lot, soumis aux limites du serveur (5 000 opérations, 4 Mio) ; sans effet sur un compte récent | ouvert | V5 (P30) |
| P46 | Traductions des 8 nouvelles clés non relues par des locuteurs natifs ; comportement réel du lecteur O1 (suivi de Dexie, multi-onglets) à confirmer dans un vrai navigateur | lecteur O1 **validé en vrai navigateur (V3.7)** ; traductions : ouvert | V6 |

Réserves toujours ouvertes après V3.5 : **P35** et **P39** (V3.7, sur autorisation), **P42**
(SMTP, avant l'étape 2 du parcours V3.7), P37, P41, P45, P46.

## Plan directeur V1 — V3.7 : validation de bout en bout sur NEXORA-DEV (20 et 21/11/2026)

Périmètre (ligne V3.7 du plan directeur V1) : test de bout en bout du parcours 1 à 9 sur DEV ;
non-régression du mode local. Chaque opération sur DEV a été faite sur autorisation explicite
et bornée (lecture A3 ; écritures A4 limitées à un compte, une table et un volume maximal ;
inscriptions et lots du parcours plafonnés avant envoi par les scripts). Aucune opération sur
PROD ; aucune modification du schéma, des migrations ni de la RLS. Configuration Auth de DEV
faite par l'utilisateur dans le tableau de bord (SMTP sandbox, adresse de retour
`http://localhost:5173/**`). Outils (Playwright, Chromium) installés hors dépôt ; preuves hors
dépôt (dossier de travail V3.7 : index `LISEZMOI.txt`, empreintes `SHA256SUMS.txt`), sans
secret ni adresse e-mail.

Corrections apportées au dépôt pendant V3.7 :

| Correction | Cause constatée | Contenu | Fichiers |
|---|---|---|---|
| C1 — horodatages du serveur | Premier essai P39 sur DEV : `profiles.created_at` (`DEFAULT now()`) relu en **microsecondes**, refusé par la conversion (précision milliseconde) ; le serveur simulé ne produisait que des millisecondes (écart de simulation) | À la lecture seulement, les colonnes `timestamptz` **non modifiables par le client** sont tronquées à la milliseconde avant conversion ; les colonnes modifiables restent refusées au-delà ; serveur simulé aligné (horodatages serveur en microsecondes) ; 6 tests | `src/data/cloud/mapping.ts`, `MemoryTransport.ts`, `src/test/postgrestSimulator.ts`, `mapping.test.ts`, `CloudReader.test.ts` |
| Test smoke daté | Défaut antérieur (reproduit sur `ee8def0`) : le relevé CSV de test est daté d'octobre 2026, le test dépendait de la date du jour | Horloge du navigateur fixée au 15/10/2026 (`SMOKE_NOW` pour la changer) | `e2e/smoke.cjs` |
| Flux PKCE (P47) | Constaté sur DEV (P42) : lien de confirmation revenu avec `#access_token=…` (flux implicite, défaut du SDK) alors que le plan (V3.1, V3.2) exige PKCE | `createClient(url, clé, { auth: { flowType: 'pkce' } })` ; test (défi S256 envoyé à l'inscription) | `src/data/cloud/supabaseClient.ts`, `supabaseClient.test.ts` |
| Ordre de démarrage (P47) | Le `HashRouter` était monté (dans `App`) avant la fin de l'échange du code | Mode Cloud : `App` ne crée plus de routeur ; `CloudBoot` attend `auth.initialize()` (échange du code PKCE par le SDK), nettoie l'adresse (`code`, `error*`, fragment non-route → `#/`), puis monte le `HashRouter` et la barrière de session. Lien ouvert ailleurs (code non échangé) ou expiré / refusé : message sur l'écran de connexion (2 clés, 24 langues). Mode local : arbre inchangé | `src/App.tsx`, `src/features/auth/CloudApp.tsx`, `authCallback.ts`, `src/data/cloud/auth.ts`, 24 dictionnaires |
| Script du parcours | — | Parcours 1 à 9 dans un vrai navigateur contre DEV, sans secret (environnement) ; garde-fou avant envoi : 1 inscription, 7 lots au plus (constante), `resolve_changeset` et toute autre écriture bloqués ; comparaison des instantanés hors horodatages (`undefined` ≡ absent) | `e2e/parcours-cloud.cjs` |

| Contrôle | Résultat |
|---|---|
| Suite complète (tests simulés) | 1 834 / 1 834 (63 fichiers) ; typage et build réussis |
| Tests ajoutés en V3.7 | 22 : horodatages serveur et alignement du simulateur 6 ; PKCE 1 ; ordre de démarrage et retour de lien 15 (application entière en mode Cloud, initialisation retenue, `HashRouter` instrumenté : ordre vérifié par journal) |
| Défauts introduits volontairement | horodatages : arrondi détecté ; PKCE : option retirée détectée ; ordre de démarrage : 5 / 5 détectés (routeur avant `CloudBoot`, routeur remis dans `App`, adresse non nettoyée, message non transmis, initialisation non attendue) |
| Mode local | smoke 11 / 11 ; journal réseau : 68 requêtes, 0 hors origine, **0 vers Supabase**, 0 WebSocket ; module Cloud jamais chargé ; seule base `nexora` |
| Build | aucune clé `service_role` ; build Cloud : seule la clé publique (`anon`) |
| P39 (lecture, compte B) | API 4 / 4 : 18 tables, 27 lignes et 27 versions identiques à une lecture directe ; conversion des 18 tables réelles ; 0 ligne d'autrui ; jeton falsifié → 401 ; 0 appel de fonction d'écriture |
| Vrai navigateur, lecture (compte B) | 17 / 17 : route protégée sans session → connexion ; cache = serveur ; base `nexora` jamais créée ; rechargement et réouverture ; deux onglets (déconnexion dans l'un : retour à la connexion dans l'autre, cache supprimé en 6 ms malgré la connexion ouverte) ; reconnexion suivie par l'autre onglet ; quota observé |
| Vrai navigateur, écritures bornées (A4, compte B) | 21 / 21 : 2 lots sur `user_settings.privacy_mode` (false → true → false, version 1 → 3) ; réponse retenue 1,2 s : rien d'affiché avant confirmation alors que le serveur avait appliqué le lot ; rafraîchissement sans rechargement dans les deux onglets ; valeur initiale restaurée |
| P42 (SMTP) | inscription réelle unique ; message reçu dans le sandbox (API en lecture seule) ; adresse de retour d'abord refusée par Auth (repli sur l'URL du site) puis autorisée par l'utilisateur ; renvoi pour le même compte : 18 / 18 (confirmation, connexion, déconnexion) |
| Démarrage Cloud en vrai navigateur, sans écriture | 11 / 11 : code sans vérificateur, lien expiré, sans lien |
| **Parcours 1 à 8, 3 fois de suite** | **S2 34 / 34, S3 34 / 34, S4 étapes 1 à 8 réussies** : inscription avec défi PKCE, retour `?code=`, échange, code retiré ; onboarding (4 lots, P43) ; dépense, second compte, transfert (3 lots) ; 7 lots `applied` ; cache = serveur ; rechargement et second appareil : instantané identique (hors horodatages) ; 0 contenu de pièce jointe ; 0 envoi bloqué ; 0 erreur JavaScript |
| **Étape 9 (S4 = A, compte B)** | déconnexion de A : cache et session supprimés ; B dans le même navigateur : aucune donnée de A (4 écrans), seul le cache de B ; API avec le jeton de B : 0 ligne de A et 0 ligne d'autrui sur les 18 tables ; écriture de B sur le compte « Épargne » de A refusée (HTTP 403, `unauthorized` : ligne attribuée à un autre utilisateur) ; comptes de A inchangés (2 comptes, version 1) |
| **P35** (compte S4) | 16 / 16 : `apply_changeset` accepté (`privacy_mode` → true, version 3 → 4, seule colonne modifiée) ; `resolve_changeset` du même lot → `replayed`, résultat identique ; ligne DEV identique après le rejeu ; persistance après rechargement |
| Exécutions interrompues (non comptées) | exécution 1 : défaut d'attente du script (étape 3) ; S1 : comparaison trop stricte du script (étape 7 : champ `undefined` écrit par le client ≡ champ absent relu du serveur) ; S4 étape 9 : prédicat « clé de A » erroné (clé SQL de `accounts` = `{id}`). Aucune anomalie de l'application ; scripts corrigés |
| Git | aucun commit ni push à la date de cette clôture documentaire |

Critères du § 7 : **« SaaS Cloud fonctionnel »** atteint (parcours 1 à 8 automatisé, 3 fois de
suite ; instantané identique après rechargement ; mode local ≥ 1 512 tests, test de bout en bout
11 / 11, 0 requête vers Supabase ; 0 contenu de pièce jointe) ; **« multi-utilisateurs
sécurisé »** atteint (étape 9 interface et API ; cache de A supprimé après sa déconnexion ;
0 clé `service_role` ; aucune route sans session).

Points consignés en clôture de V3.7 :

| # | Point | Statut | Lot |
|---|---|---|---|
| P47 | **Flux PKCE absent jusqu'à V3.7** (écart à V3.1 / V3.2, constaté sur DEV) : corrigé (client PKCE, échange terminé avant le montage du `HashRouter`, adresse nettoyée, liens ouverts ailleurs ou expirés traités) ; validé en réel dans les 3 exécutions | clos | — |
| P48 | Messages de retour de lien (`auth.link.noSession`, `auth.link.invalid`) : traductions non relues par des locuteurs natifs ; le message « session non ouverte » s'affiche pour tout code sans vérificateur (y compris un code forgé), sans affirmer la confirmation ; aucun renvoi d'e-mail dans l'application (mot de passe oublié : V4.5) | ouvert ; *partie V4.5 livrée le 08/12/2026 (mot de passe oublié et réinitialisation, qualifiés sur DEV : V45-REC) ; restent la relecture des traductions et le renvoi du courriel de confirmation* | V6 |
| P49 | **Comptes de test sur NEXORA-DEV** (A6, à décider) : compte P42 (confirmé, sans données), exécution 1 (confirmé, sans données), S1 à S4 (données du parcours ; S4 : `privacy_mode` = true) ; messages du sandbox ; sessions Auth de S1 et de B restées ouvertes côté serveur (déconnexion finale non atteinte), sans effet sur les données | ouvert | décision A6 |
| P50 | Représentation dans le cache : une propriété facultative écrite par le client avec la valeur `undefined` est absente après rechargement depuis le serveur (même donnée ; aucun effet sur l'instantané) | accepté | — |
| P51 | Étape 9 : l'absence de ligne « Intrusion » chez B après la tentative refusée n'a pas été relue (le refus annule le lot entier, réponse 403) ; la tentative portait sur une ligne attribuée à A (refus par l'attribution de la ligne) | accepté | — |

Réserves toujours ouvertes après V3.7 : P38 (avant V7), P41 et P46 (traductions, V6), P45 (V5),
P48, P49 (décision A6).

*Complément P49 du 06/12/2026 (inventaire consolidé des données de test persistantes sur
NEXORA-DEV ; relevés SQL en lecture seule).* Aucune donnée de test n'a été supprimée ; la décision A6
(sort des comptes de test) reste **ouverte** et relève de l'utilisateur.
- **Comptes** : A, B, P42, R1, S1 à S4 (8, depuis V3.7) et, depuis le 06/12/2026, **`R9DEV-e84fb2`**
  (uid `a549ea6a…`, confirmé, 1 identité, 41 lignes : profil 1, réglages 1, compte 1, catégories 38 ;
  4 lots appliqués ; aucune session ouverte). Identifiants hors dépôt :
  `/workspaces/nexora-n2/r9-dev/compte/compte-r9dev.env` (mode 600). Inventaire détaillé :
  `/workspaces/nexora-n2/r9-dev/campagne/inventaire-donnees-persistantes.txt` (manifeste propre).
- **Lignes de campagnes** (relevé T5 du 05/12/2026, toutes supprimées logiquement sauf P55) :
  P55 (1 compte de S1, actif) ; P57 (3) ; P57B1 (2) ; P62-V43 (3 comptes, 1 objectif,
  1 contribution) ; T5DEV-e1afb1 (14 lignes sur 8 tables, compte S2). Lots du protocole : S2 79
  (78 appliqués, 1 abandonné), S3 7.
- **Totaux** : 254 lignes métier (dont 23 supprimées logiquement) au relevé T5 et, inchangés, au
  relevé R9 « avant » ; 295 après R9 (+41, toutes du compte `R9DEV`).
- **Sessions Auth** relevées le 06/12/2026 (avant et après R9, identiques) : A 2, B 2, R1 1, S1 1 ;
  P42, S2, S3, S4 : 0. Messages du bac à sable Mailtrap : conservés.

## Plan directeur V1 — V4.1 : récupération des changements (M9), développement et qualification locale (22/11/2026)

Périmètre (ligne V4.1 du plan directeur V1) : fonction serveur de récupération des changements
(P28), avec une borne sûre (P8) ; **qualification locale réalisée** (22/11/2026) ; **application sur
DEV réalisée le 23/11/2026** (autorisation distincte, voir « Application sur NEXORA-DEV » ci-dessous).
Décision A3 : `SECURITY INVOKER`, RLS existante. Aucun code client de synchronisation (V4.2) ; partie
locale : aucun accès à DEV ni à PROD ; aucune modification d'Auth ni de la RLS ; les migrations 1 à 8
sont inchangées.

| Élément | Contenu | Fichiers |
|---|---|---|
| Migration 9 | `public.pull_changes(p_cursor text = '0', p_bound text = null, p_after jsonb = null, p_limit integer = 1000) → jsonb` : lignes de l'utilisateur authentifié sur les 18 tables, **actives et supprimées**, telles que `curseur ≤ sync_txid < borne` ; borne `pg_snapshot_xmin(pg_current_snapshot())` au premier appel, imposée aux pages suivantes (jamais postérieure à la borne sûre) ; pages de 1 à 1 000 lignes triées par `(sync_txid, table, clé)` en collation « C », reprise par `next` ; `xid8` en texte ; clés SQL de la liste blanche de la migration 8. `SECURITY INVOKER`, `STABLE`, `search_path` vide, propriétaire `nexora_writer`, `EXECUTE` à `authenticated` seulement ; aucun accès à `private`, aucune écriture. Refus `PT403 unauthorized` (sans utilisateur) et `PT400 invalid_pull` (paramètre invalide). Réponse : `{ bound, rows: [{ table, key, row }], next }` ; `next` nul → nouveau curseur = `bound` | `supabase/migrations/20261101000900_pull_changes.sql` |
| Suites SQL | `07_sync.sql` : les 16 scénarios (transactions concurrentes, annulations, suppressions, entrelacements aléatoires) exécutés contre la **vraie fonction** sous le rôle `authenticated`, par pages de 3 (assertions préfixées « M9 ») ; nouvelle suite `12_pull_changes.sql` (51 assertions : catalogue, accès, 16 refus de paramètres, couverture des 18 tables = lecture directe sous la RLS, isolation, suppression logique et réactivation, pagination de 2 500 lignes dont 1 500 d'une même transaction, modification et insertion pendant la pagination sans perte, lecture seule) ; `01_catalog.sql` et `P1_supabase_platform.sql` : inventaire **exact** des trois fonctions publiques ; `08_lifecycle.sql` (non modifiée) contrôle automatiquement la nouvelle fonction (5 assertions : droits, propriétaire, `search_path`) | `supabase/db-tests/` |
| Suite HTTP | 18 assertions « M9 » avec de vrais jetons GoTrue (18 tables, isolation, pages de 97 = pages de 1 000, récupération incrémentale d'une création et d'une suppression, refus anon, jeton falsifié et paramètres invalides) | `supabase/db-tests/http/rls.mjs` |
| Serveur simulé | `MemoryTransport.pull` et route `/rpc/pull_changes` : même contrat ; un `sync_txid` croissant par lot accepté (auparavant égal à la version). **Non modélisé** : transactions en cours retenant la borne (qualifié seulement sur PostgreSQL, suites 07 et 12) | `src/data/cloud/MemoryTransport.ts`, `src/test/postgrestSimulator.ts`, `src/data/cloud/pullChanges.sim.test.ts` (15 tests) |
| Outillage de qualification | Comparateur : option `--declared` (écarts déclarés, contrôle exact : écart non déclaré, déclaration périmée ou remplacement absent → échec ; sans l'option, comportement inchangé) ; script de qualification : transmet la liste des écarts déclarés ; contrôleur de preuves : préfixe `v41-local` (9 migrations, traçabilité exigée), référence épinglée | `supabase/db-tests/compare-results.mjs`, `scripts/qualify-supabase.sh`, `scripts/check-qualification-evidence.mjs` (+ tests), `scripts/qualification-reference/` |

**Critère « Backend DEV opérationnel » (§ 7 du plan directeur), actualisé** : le texte du plan
(« `authenticated` : lecture + exécution des 2 RPC uniquement ») est conservé tel quel ; depuis la
migration 9, prévue par le plan (V4.1), la lecture se lit **« lecture + exécution des 3 RPC
uniquement »** : `apply_changeset` et `resolve_changeset` (écriture, `SECURITY DEFINER`) et
`pull_changes` (lecture seule, `SECURITY INVOKER`), vérifiées par l'inventaire exact des suites 01
et P1. Sur NEXORA-DEV, depuis l'application de la migration 9 (23/11/2026), les 3 RPC applicatives
sont présentes : `apply_changeset`, `pull_changes`, `resolve_changeset` ; le schéma `public` de DEV
contient en outre `rls_auto_enable()`, fonction de la **plateforme** préexistante (déclencheur
`ensure_rls`, P32), qui n'est pas une RPC applicative de NEXORA ; ses droits ne relèvent pas de la
migration 9 : ACL par défaut constatée le 18/11/2026 (preuves V2.1 / V2.2, donc privilège PostgreSQL
`EXECUTE` accordé à `PUBLIC`), non revérifiée depuis. Ce privilège ne dit rien, à lui seul, de
l'invocation directe de la fonction (fonction de déclencheur d'événement) ni de son exposition comme
RPC par PostgREST : aucun de ces deux points n'a été vérifié, et ce constat ne fait pas d'elle une
quatrième RPC utilisable. La formule « 3 RPC uniquement » s'applique aux RPC applicatives de NEXORA ;
le cas de cette fonction de plateforme relève de P32.

**Qualification locale** (`EVIDENCE=v41-local bash scripts/qualify-supabase.sh local`, GitHub
Codespaces, pile recréée puis détruite : 0 conteneur, 0 volume restants ; CLI Supabase 2.122.0 ;
code testé : commit `a56fe36` + modifications non commitées de V4.1 ; empreinte des migrations
`385ced586c63efd2…` ; preuves `docs/qualification/v41-local-*`, référence
`scripts/qualification-reference/v41-local.json`, empreinte `e21d3f237f32d94e…`) :

| Résultat | Valeur |
|---|---|
| **Obtenu sur PostgreSQL 17.11** (pile Supabase locale), 9 migrations | SQL **1 905 / 1 905** (01 : 809, 02 : 402, 03 : 34, 04 : 122, 05 : 10, 06 : 28, 07 : 16, 08 : 83, 09 : 15, 10 : 17, 11 : 266, 12 : 51, P1 : 52) ; HTTP **320 / 320** ; précision 4 / 4 ; chaîne numérique exacte 4 / 4 ; codes de sortie 0 / 0 / 0 |
| Comparaison avec la référence PostgreSQL 16 (`baseline/pg16.json`, **inchangée**, 1 793 assertions) | identiques : **1 776** · régressions : **0** |
| **Écarts déclarés** par rapport à PostgreSQL 16 (`baseline/pg16-declared-deltas.json`) | **17** assertions remplacées : les 16 de `07_sync.sql` (même scénario, vraie fonction, préfixe « M9 ») et l'inventaire des fonctions de `01_catalog.sql` (étendu à `pull_changes`) |
| **Non requalifiées sur PostgreSQL 16** | les 17 remplacements ci-dessus et les **129** assertions sans référence PG16 : **75 apportées par V4.1** (12 : 51 ; 07 : 16 et 01 : 1, remplacements ; 08 : 5 et P1 : 2, ajoutées automatiquement par les boucles de ces suites sur les fonctions de `public` — droits, propriétaire, `search_path` de `pull_changes`) et **54 déjà sans référence PG16 au Lot 0** (P1 : 50, propre à la plateforme Supabase ; 10 : 4). La fonction `pull_changes` n'a **jamais** été exécutée sur PostgreSQL 16 (binaires absents du Codespace ; option A du 22/11/2026) |
| Contrôleur de preuves | « propres, cohérents et complets » pour `v41-local` ; 22 / 22 tests du contrôleur ; références `3b-local` et `lot4-local` toujours acceptées |
| Défauts introduits volontairement | fonction SQL : 6 / 7 détectés (borne `xmax`, borne haute retirée, lignes supprimées exclues, reprise sans clé de tri, `SECURITY DEFINER`, curseur ignoré) ; le 7ᵉ (filtre utilisateur explicite retiré) est équivalent : la RLS seule garantit l'isolation, le filtre ne sert qu'aux index ; serveur simulé : 4 / 4 |
| Suite applicative | `npm run check` : 64 fichiers, **1 849 / 1 849** tests, typage et build réussis |
| Essais sur NEXORA-DEV | aucun pendant la qualification locale (application sur DEV le 23/11/2026 : voir ci-dessous) |
| Git | aucun commit ni push à la date de cette clôture documentaire |

Points consignés en clôture de V4.1 (partie locale) :

| # | Point | Statut | Lot |
|---|---|---|---|
| P52 | **Migration 9 non appliquée sur NEXORA-DEV** : application (`db push`), comparaison des migrations entre local et DEV, contrôles en lecture seule de `pull_changes` (inventaire des 3 fonctions, isolation, pagination). Sur DEV, les privilèges par défaut diffèrent de la pile locale (P34) : propriétaire et droits de la fonction à vérifier | **levé (23/11/2026)** pour l'application et les contrôles en lecture seule de la structure : migration 9 appliquée sur DEV par le mécanisme atomique qualifié, `COMMIT` confirmé, constat APPLIQUÉ, inventaire des 3 RPC applicatives, propriétaire et droits conformes (voir « Application sur NEXORA-DEV ») ; **isolation et pagination non vérifiées sur DEV**, reportées en P55 | V4.1 (partie DEV) |
| P53 | **Qualification PostgreSQL 16 non refaite** : 17 écarts déclarés et 129 assertions sans référence PG16 (dont 75 apportées par V4.1) ; référence `pg16.json` non régénérée (binaires absents). Seule la pile Supabase locale (PostgreSQL 17.11, version de la plateforme) qualifie la migration 9 | accepté (option A), à reconsidérer à la qualification complète | V6 (E5) |
| P54 | Prototype `tests.pull` conservé dans l'outillage de test (`_setup.sql`) mais plus appelé par les suites | accepté, sans effet | — |

**Application sur NEXORA-DEV (23/11/2026, autorisation explicite)** — projet `nmrjwyfloqnypaawlqxd`,
pooler en mode session, TLS `verify-full` (certificat épinglé). Méthode : application **atomique** dérivée
de la procédure V2.2 (une seule transaction : contrôle de l'état de départ, migration 9 telle quelle, ligne
d'historique identique à celle de Supabase CLI 2.122.0, contrôles, `COMMIT` conditionné), qualifiée au
préalable sur une pile locale jetable partant des migrations 1 à 8 (30 / 30 : nominal, erreur dans la
transaction, contrôle faux, interruption du client, refus avant connexion et avant `BEGIN`, relance
refusée ; état final identique à `supabase db push` du CLI 2.122.0, `migration list` Local = Remote).
Scripts et preuves hors dépôt : `/workspaces/nexora-n2/v4-1/` (manifeste des scripts `ca239a79…`,
manifeste des preuves DEV `resultats/SHA256SUMS-DEV-M9` `2a666f25…`).

| Contrôle sur DEV | Résultat |
|---|---|
| Préflight en lecture seule, juste avant (transaction `READ ONLY` vérifiée par le serveur) | 8 migrations (1 à 8, historique identique à V2.2), `pull_changes` absente, empreintes identiques au préflight du 23/11/2026 00:13 (`resultats/preflight-avant-application-20261123T184013Z.txt`) |
| Application (`run-m9.sh --appliquer`, profil `nexora-dev`) | pré-contrôle INITIAL-CONFORME ; 7 déclencheurs d'événements, tous autorisés ; **18 / 18 contrôles transactionnels vrais** ; **un seul `COMMIT`, confirmé par le serveur** ; constat en lecture seule **APPLIQUÉ** ; code 0 ; aucune relance (`resultats/dev-20261123T184029Z-appliquer/`) |
| Historique | **9 migrations** ; ligne `20261101000900` identique à la référence CLI (`md5` de la ligne `067bd23d…`) ; lignes 1 à 8 inchangées |
| `pull_changes` | fonction unique, signature `(p_cursor text, p_bound text, p_after jsonb, p_limit integer)`, retour `jsonb` ; `SECURITY INVOKER`, `STABLE`, `search_path` vide ; propriétaire `nexora_writer` ; ACL exacte `{nexora_writer=X/nexora_writer,authenticated=X/nexora_writer}` (ni `anon`, ni `service_role`, ni `PUBLIC`) |
| Empreintes avant / après (session distincte en lecture seule) | politiques RLS (108) `fed8d71f…` = `fed8d71f…` ; RLS activée et forcée (18 tables) `2b167013…` = `2b167013…` ; droits des tables `b32d17e3…` = `b32d17e3…` ; fonctions : 7 → 8 (seule `pull_changes` ajoutée, les 7 autres vérifiées inchangées dans la transaction) (`resultats/preflight-apres-application-20261123T184050Z.txt`) |
| Appels de contrôle minimaux (lecture seule, aucune donnée métier lue ; **ne valent pas validation fonctionnelle**, voir P55) | identité inexistante : borne renvoyée, 0 ligne, `next` nul ; `authenticated` sans utilisateur : `unauthorized` ; `anon` : `permission denied` (`resultats/verification-fonctionnelle-20261123T184050Z.txt`) |
| Auth, politiques RLS, données métier, PROD | non modifiés ; aucun accès à PROD |

Point consigné après l'application sur DEV :

| # | Point | Statut | Lot |
|---|---|---|---|
| P55 | **Validation fonctionnelle de `pull_changes` sur NEXORA-DEV non réalisée** : isolation entre utilisateurs réels, pagination et scénarios multi-utilisateurs complets ne sont qualifiés qu'en **local** (suites 07 et 12, suite HTTP) ; sur DEV, seuls la structure, les droits et des appels sans données ont été vérifiés. Une validation sur DEV exige des appels sous l'identité de comptes de test (lecture de leurs données) : autorisation distincte | **levé (23/11/2026)** : campagne C1 + C2 + C3 sur DEV, 88 / 88 contrôles (voir « Validation fonctionnelle sur NEXORA-DEV ») ; **réserve** : pagination au-delà de 1 000 lignes non exercée sur DEV (qualifiée en local ; plafond de 1 000 lignes par page vérifié sur DEV par le refus de la limite 1 001) | hors plan directeur (non prévue explicitement : V4.1 = « qualification locale, puis application sur DEV ») ; campagne réalisée après l'application de M9 sur DEV et avant V4.2, sur autorisation explicite de chaque volet (C1, C2, C3) |

**Validation fonctionnelle sur NEXORA-DEV (P55, 23/11/2026, autorisation explicite pour chaque volet)** —
comptes **fictifs** uniquement (8 utilisateurs, tous confirmés, domaines `example`), identifiés par
l'empreinte de leur adresse ; aucune adresse, aucun mot de passe, aucun jeton ni aucune valeur métier dans
les preuves. Scripts et preuves hors dépôt : `/workspaces/nexora-n2/v4-1/p55/` (manifeste `SHA256SUMS`,
29 fichiers, `aeee4885…`).

| Volet | Méthode | Résultat |
|---|---|---|
| **C1** — lecture seule, 8 comptes | pooler épinglé, transactions `READ ONLY` (vérifiées par le serveur) puis annulées ; identité de chaque compte simulée comme PostgREST (rôle `authenticated` et revendications du jeton), RLS de la plateforme | **57 / 57** : récupération complète égale, table par table (18 tables), à la lecture sous RLS et au décompte administrateur ; partition **230 = 230** lignes sans doublon ; 0 ligne étrangère, y compris page par page ; pages de 1, 3 et 7 identiques à une page de 1 000 (même borne, même ordre strict, aucun doublon) ; récupération incrémentale vide ; refus `PT403`, `42501` et `PT400 invalid_pull` (9 paramètres invalides, limite 1 001 comprise) ; accès HTTP anonyme refusé (401). Contrôle négatif du détecteur de fuite : 45 / 45 lignes signalées. Aucune écriture |
| **C2** — chemin HTTP réel, comptes A et B | connexion par mot de passe (GoTrue), jeton réel, `/rest/v1/rpc/pull_changes`, lectures REST du même jeton, déconnexion `scope=local` | **14 / 14** : récupération complète égale aux lectures REST (A : 21 lignes, B : 27) ; pages de 3 identiques à une page de 1 000 ; isolation croisée (0 ligne de l'autre compte, par la fonction et par REST avec filtre explicite) ; refus (paramètres invalides : 400 `invalid_pull` ; jeton modifié : 401 ; sans jeton : 401 `42501`) ; session révoquée (204, puis 403 `session_not_found` sur `/auth/v1/user`). Écritures : Auth seulement (2 sessions créées puis révoquées, `last_sign_in_at`) |
| **C3** — écritures de test, compte S1 | connexion réelle de S1, **5 lots** `apply_changeset` (plafond imposé par le script ; `resolve_changeset` bloqué) sur **une** ligne `accounts` préfixée `P55-` | **17 / 17** : création, modification, suppression logique et réactivation, chacune renvoyée **seule** par la récupération incrémentale suivante, dans la version attendue (1 à 5) et avec `deleted_at` renseigné puis remis à nul ; la ligne supprimée figure dans la récupération complète ; **modification pendant une pagination par pages de 3** : la ligne, présente dans l'intervalle avant la modification, en sort (15 pages, 45 lignes, borne constante, autres lignes identiques et dans le même ordre) et revient dans sa dernière version à la récupération suivante (aucune perte) ; aucun retard de borne observé |
| Avant / après (sessions distinctes en lecture seule) | empreintes du schéma et des données | politiques `fed8d71f…`, RLS des tables `2b167013…`, droits des tables `b32d17e3…`, fonctions `96786c3f…` : **inchangées** ; historique : 9 migrations ; empreinte des versions **par compte** (8 comptes, S1 compris) hors ligne P55 : **inchangée** ; seule différence : la ligne P55 (`accounts` 14 → 15, total 230 → 231) ; 8 utilisateurs, 6 sessions (sessions préexistantes de A, B et S1 non touchées ; voir P49) ; aucun accès à PROD |

Reste sur DEV : la ligne de test `P55-…` du compte S1 (`accounts`, active, version 5). L'effacement
physique n'existe pas dans le schéma ; une suppression logique demanderait un lot supplémentaire, non
autorisé. Elle relève du sort des comptes de test sur DEV (P49, décision A6).

Point consigné pendant la validation fonctionnelle :

| # | Point | Statut | Lot |
|---|---|---|---|
| P56 | **Jeton d'accès accepté après la déconnexion** (constat C2, 23/11/2026) : après `logout` (`scope=local`, HTTP 204), GoTrue refuse l'ancien jeton (`/auth/v1/user` : 403 `session_not_found`), mais **PostgREST l'accepte encore** (`/rpc/pull_changes` : HTTP 200) jusqu'à son expiration, car il ne vérifie que la signature. Comportement normal de Supabase ; durée de vie du jeton d'accès sur DEV non vérifiée (1 heure par défaut). La révocation supprime la session et ses jetons de renouvellement, pas le jeton d'accès déjà émis | **atténué côté application (V4.5, 08/12/2026)** : session vérifiée auprès de l'Auth avant chaque écriture et chaque page de `pull_changes` (fenêtre de fraîcheur 5 s) ; session refusée → aucun envoi, déconnexion locale et suppression du cache. Le jeton reste accepté par PostgREST en requête directe jusqu'à son expiration : **contrôle côté serveur ouvert** | V4.5 (fait, côté application) ; **V6.2** (côté serveur) |

État global : **V4.1** : migration M9 appliquée sur DEV, contrôles après application conformes,
**validation fonctionnelle sur DEV réalisée (P55 levé, réserve > 1 000 lignes)** ;
**V4.2** : non commencée à cette date (développée et qualifiée en local le 24/11/2026 : voir la
section V4.2 ci-dessous).

Réserves toujours ouvertes après V4.1 : P56 (jeton d'accès après déconnexion), P53, P8 (propriété
assumée), P40 (lecture non transactionnelle du chargement complet, inchangée : décision A2-b), P38,
P41, P45, P46, P48, P49.

## Plan directeur V1 — V4.2 : synchronisation incrémentale, développement et qualification locale (24/11/2026)

Périmètre (ligne V4.2 du plan directeur V1 et cadrage V4 consolidé) : récupération des changements par
`pull_changes` (M9) au retour au premier plan, au retour du réseau et toutes les 60 s (D7 ; période
ramenée à **50 s** par la décision R1 du 24/11/2026, voir ci-dessous) ;
suppressions propagées ; curseur pris **avant** le chargement complet (A2-b) ; règle de la version
la plus haute, y compris pour `applyConfirmed` (R1) ; application dans la file des opérations de
`CloudRepository` (A5) ; arrêt à la déconnexion et au changement de compte. **Développement et
qualification en local uniquement** : aucun accès à DEV ni à PROD ; aucune migration ; aucune
modification d'Auth ni de la RLS. Hors périmètre, inchangés : interface de conflit (V4.3), hors ligne
et indicateur (V4.4), compte (V4.5) ; lot non confirmé toujours résolu avant l'écriture suivante.

Décisions prises au lancement (24/11/2026) :
- **D1** : les valeurs renvoyées par `pull_changes` sont comparées à la lecture REST dans la suite
  HTTP locale (requalification, nouveau jeu de preuves `v42-local`) ;
- **D2** : minuterie périodique sans condition de visibilité (le navigateur la ralentit seul dans un
  onglet masqué) ; aucune synchronisation supplémentaire à l'ouverture de l'espace ;
- **D3** : en cas d'erreur (`unauthorized`, `invalid_pull`…), cycle abandonné sans écriture ni
  avancée du curseur ; aucune action sur la session, aucun rechargement, aucun message (indicateur :
  V4.4) ; reprise au déclencheur suivant, ou par le chargement complet d'un rechargement de page.
- **R1** (24/11/2026, préparation de P57) : période de la minuterie ramenée de 60 s à **50 s**. Mesure
  sur la pile locale (essai à blanc P57) : une création confirmée juste après la borne d'une
  synchronisation n'apparaît qu'à la suivante, soit la période plus le traitement (requête,
  application, affichage ; 37 à 56 ms en local) ; avec 60 s, le seuil strict « ≤ 60 s » du § 7 n'est
  donc pas garanti (59 899 et 59 910 ms mesurés, marge due au seul délai d'écriture). Avec 50 s, il
  l'est tant que ce traitement ne dépasse pas 10 s. Même déclencheur (aucun ajout, D2 respecté) ;
  coût : environ 20 % de requêtes `pull_changes` en plus par onglet ouvert.

| Élément | Contenu | Fichiers |
|---|---|---|
| Version la plus haute (R1) | Une clé n'est écrite dans le cache que si la version reçue est **strictement** supérieure à celle connue (ou si la clé est inconnue) ; règle commune à `applyConfirmed` (lot confirmé ou résolu `replayed`) et à la synchronisation ; aucune fusion : la clé est écrite ou laissée entière | `src/data/cloud/CloudCacheDB.ts` (`isNewerVersion`), `src/data/cloud/CloudStorage.ts` |
| Curseur | Cache `nexora-cache-<uid>` en **version 3** : table annexe `syncState` (un enregistrement, curseur `xid8` en texte). Écrit par le chargement complet dans la **même** transaction que les données ; il **remplace** le curseur précédent (jamais un maximum : les données viennent toutes de cette lecture). Absent → aucune synchronisation | `src/data/cloud/CloudCacheDB.ts`, `src/data/cloud/CloudLoader.ts` |
| Borne avant le chargement (A2-b) | `readPullBound` : une page d'une ligne de `pull_changes` depuis `'0'`, AVANT les 36 lectures (un chargement envoie désormais 37 requêtes) ; session vérifiée avant l'envoi. Le client V4.2 exige donc la migration 9 sur le serveur (P58) | `src/data/cloud/CloudReader.ts`, `src/data/cloud/cloudLoadCycle.ts` |
| Source de récupération | `CloudReadSource.pull` : `POST /rest/v1/rpc/pull_changes` (une seule tentative, délai de 30 s ; erreurs classées comme les lectures : `rejected` / `PT400` pour `invalid_pull`) ; même contrat sur le serveur simulé | `src/data/cloud/HttpReadSource.ts`, `src/data/cloud/MemoryTransport.ts` |
| Moteur `CloudSync` | 1. curseur lu ; 2. toutes les pages de `[curseur, borne)` récupérées **hors** de la file (session vérifiée avant chaque requête) ; 3. contrôles en mémoire (forme, borne constante, progression, table connue, conversion stricte, **propriétaire = utilisateur**, version ≥ 1, `curseur ≤ sync_txid < borne`, une ligne par clé) ; 4. **dans** la file des opérations : dernière vérification (synchronisation d'actualité, cache non révoqué, session inchangée) puis **une** transaction Dexie (lignes actives écrites, lignes supprimées retirées, versions, curseur porté au maximum de lui-même et de la borne). Une seule synchronisation à la fois par instance (une demande pendant un cycle = une relance). Déclencheurs : `online`, `visibilitychange` (visible), minuterie de 50 s (R1) ; `stop()` définitif | `src/data/cloud/CloudSync.ts` |
| File partagée (A5) | File des opérations injectée dans `CloudRepository` et partagée avec `CloudSync` ; aucune méthode ajoutée au dépôt (test de contrat inchangé) | `src/data/cloud/CloudRepository.ts` |
| Branchement | L'espace de travail de la session crée et démarre la synchronisation sur son cache ; `close()` l'arrête PUIS ferme le cache (aucune réouverture automatique) : aucune écriture après une déconnexion ou un changement de compte | `src/data/cloud/cloudWorkspace.ts`, `src/features/auth/CloudApp.tsx` |
| Suite HTTP (D1) | 4 assertions « M9 » : valeurs de `pull_changes` identiques, colonne par colonne, à une lecture REST **complète** (paginée) des 18 tables pour A et pour B (6 030 lignes) ; flottants exacts (0.1 + 0.2, 1/3, 10.86, 4.123456789012345) | `supabase/db-tests/http/rls.mjs` |
| Outillage de qualification | Préfixe `v42-local` (9 migrations, 4 contrôles de précision, traçabilité exigée) ; référence `v42-local.json` = `v41-local.json` + les 4 assertions HTTP ci-dessus (aucune retirée ni renommée ; SQL, catégories et migrations identiques), empreinte épinglée `7cd227a6a76f887e…` | `scripts/check-qualification-evidence.mjs` (+ tests), `scripts/qualification-reference/` |

**Tests applicatifs** (`npm run check` : 65 fichiers, **1 881 / 1 881** tests, typage et build réussis ;
32 tests ajoutés) :
- version la plus haute (2 tests, contrôle négatif : sans la règle, ils échouent) ;
- moteur (`CloudSync.test.ts`, 23 tests) : création, modification, suppression, réactivation ;
  modification pendant le chargement (R2) ; 2 500 changements (3 pages, une transaction) ;
  réapplication sans effet ; R1 de bout en bout ; application après l'écriture en cours (R3) ; une
  seule synchronisation à la fois ; arrêt pendant la récupération, session changée, sans session
  (R6) ; ligne d'un autre utilisateur refusée ; réseau, `invalid_pull`, réponse illisible, quota
  (rien n'est écrit, curseur inchangé) ; deux onglets sur un même cache (curseur jamais en
  arrière) ; chargement complet qui remplace le curseur ; déclencheurs ;
- application réelle avec le vrai SDK (`CloudWorkspace.test.ts`, 4 tests) : création, modification et
  suppression faites ailleurs, affichées **sans rechargement** (aucune nouvelle lecture de table) ;
  retour au premier plan puis écriture sans conflit ; déconnexion (synchronisation arrêtée, cache
  jamais recréé) ; changement de compte (seules des requêtes du nouveau compte) ;
- source HTTP (3 tests) : forme de l'appel, refus `PT400`, 401, 503, réseau ;
- tests existants adaptés : 37 requêtes par chargement au lieu de 36 ; cache en version 3.

**Qualification locale** (`EVIDENCE=v42-local bash scripts/qualify-supabase.sh local`, GitHub
Codespaces, pile recréée puis détruite ; CLI Supabase 2.122.0 ; code testé : commit `f2a5fe6` +
modifications non commitées de V4.2 ; empreinte des migrations `385ced586c63efd2…`, inchangée ;
preuves `docs/qualification/v42-local-*`) : SQL **1 905 / 1 905** ; HTTP **324 / 324** ; précision
4 / 4 ; identiques à PostgreSQL 16 : 1 776, 17 écarts déclarés, 0 régression ; contrôleur de preuves :
« propres, cohérents et complets ». Une première exécution avait signalé un écart sur
`exchange_rates` pour B : défaut du **test** (comparaison à une lecture REST d'une seule requête,
plafonnée à 1 000 lignes par la pile), corrigé par une lecture complète paginée ; aucun écart de
valeur réel.

Points consignés en V4.2 :

| # | Point | Statut | Lot |
|---|---|---|---|
| P57 | **Recette de V4.2 sur NEXORA-DEV non réalisée** : critères du § 7 (« une création sur A apparaît sur B (ouvert) en ≤ 60 s sans rechargement », « suppressions propagées ») vérifiés seulement en local (serveur simulé, vrai SDK) ; la recette exige des écritures sur un compte de test, avec deux navigateurs : autorisation distincte | **recette réalisée sur DEV (01/12/2026)** : 18 PASS, 0 FAIL, 1 NON TESTÉ (voir « Recette fonctionnelle sur NEXORA-DEV ») ; la seule réserve, **B1 (retour au premier plan réel)**, NON TESTÉE le 01/12, est **qualifiée sur DEV le 04/12/2026 : PASS, 22 / 22** (voir « Qualification réelle de B1 ») ; **levé (04/12/2026)** | V4.2 (recette sur DEV) |
| P58 | **Contraintes de déploiement du client V4.2** : (a) **la migration 9 (M9, `pull_changes`) doit être appliquée AVANT le déploiement du client V4.2** sur tout environnement : chaque chargement complet commence par un appel à `pull_changes` (borne, A2-b) ; sans la fonction, ce chargement échoue et l'espace Cloud reste inaccessible (écran d'échec du chargement — conséquence déduite du code, non testée contre un serveur sans M9). NEXORA-DEV est conforme (M9 appliquée le 23/11/2026) ; à respecter pour la production. (b) Onglets d'anciennes versions pendant un déploiement (**déduction, non testée**) : le cache passe en version 3 ; un onglet resté sur l'ancien code (version 2) serait fermé par la montée de version et ne pourrait plus lire son cache avant d'être rechargé (le cache est jetable : un rechargement suffit) | accepté, à documenter pour la mise en production | V7 |
| P59 | **Recul momentané de versions par un chargement complet dans un autre onglet** (comportement de V3, inchangé) : le chargement remplace tout le cache par sa propre lecture ; corrigé à la synchronisation suivante, puisque le curseur est remis à la borne de ce chargement | accepté | — |

État global à la date de la partie locale : **V4.2** : développée et qualifiée en local (24/11/2026),
recette sur DEV non réalisée (P57) ; **V4.3** : non commencée (situation actualisée ci-dessous).

Réserves toujours ouvertes après la partie locale de V4.2 : P57 (recette sur DEV), P56, P53, P8
(propriété assumée), P40 (atténué), P58, P38, P41, P45, P46, P48, P49.

**Recette fonctionnelle sur NEXORA-DEV (P57, 01/12/2026, autorisation explicite)** — client V4.2 du
commit `85f4705` (période de 50 s, R1), construit hors dépôt et servi sur `localhost` (build vérifié
identique, octet pour octet, à une reconstruction depuis `85f4705`) ; deux contextes Chromium
indépendants (deux « appareils ») sous Xvfb ; compte **S2** dans les deux, **S3** pour le changement
de compte. Script de recette hors dépôt, avec garde-fous appliqués avant tout envoi : au plus 3
connexions ; au plus 8 lots `apply_changeset`, du seul compte S2, sur la seule table `accounts`, sur
les seules lignes `P57-<marque>-…` créées par la campagne ; `resolve_changeset` et toute autre
écriture bloqués. Préparation : essais à blanc complets sur la pile Supabase locale (dernier : 18
PASS, 0 FAIL, 1 NON TESTÉ), puis investigation en lecture seule de S2 et S3 (comptes de test créés
par le parcours V3.7 le 21/11/2026, 45 lignes chacun, sans session ni activité depuis). Scripts et
preuves hors dépôt : `/workspaces/nexora-n2/p57/` (manifeste `SHA256SUMS`, 47 fichiers,
`5369b224…`) ; aucun jeton, mot de passe ni adresse dans les preuves.

| Scénario | Verdict | Latence (seuil 60 000 ms) | Requête | Application au cache | Affichage |
|---|---|---|---|---|---|
| A1 — création sur A, apparition sur B par la **seule minuterie**, phase la plus défavorable (création confirmée juste après une synchronisation de B) | PASS | **49 859 ms** (intervalle mesuré 49 998 ms) | 86 ms | ≤ 29 ms | ≈ 0 |
| A2 — modification sur A, `online` sur B | PASS | 353 ms | 94 ms | ≤ 18 ms | 60 ms |
| A3 — suppression sur A, propagée à B (version supprimée dans le cache, ligne absente) | PASS | 350 ms | 76 ms | ≤ 83 ms | 17 ms |
| B1 — création sur B, propagée à A (évènement réel `online`) | PASS | 270 ms | 41 ms | ≤ 38 ms | 7 ms |
| **B1 — retour au premier plan RÉEL (`visibilitychange` émis par le navigateur)** | **NON TESTÉ** le 01/12/2026 ; **qualifié le 04/12/2026 : PASS** (voir « Qualification réelle de B1 ») | le 01/12 : aucun changement réel de visibilité possible dans l'environnement (Xvfb, Chromium piloté : onglet voisin, réduction de fenêtre, émulation du focus essayés) ; aucun navigateur de bureau. Un évènement **simulé** déclenche bien une synchronisation : chemin applicatif seulement, **ne valide pas** le comportement du navigateur | | | |
| C1 — synchronisation interrompue (requête coupée) puis reprise | PASS / PASS | curseur inchangé pendant la coupure (1690 → 1690), puis 1690 → 1695 ; rattrapage en 222 ms | 42 ms | ≤ 28 ms | ≈ 0 |
| E2 — suppression sur B, propagée à A | PASS | 253 ms | 39 ms | ≤ 36 ms | 8 ms |
| Sans rechargement ; absence de doublons et de pertes ; aucune donnée étrangère dans les caches ; versions des caches = serveur (E1) | PASS ×4 | 0 rechargement ; synchronisation par `pull_changes` uniquement (aucune nouvelle lecture de table) | | | |
| D1 — réponse de synchronisation retenue, déconnexion, puis libération | PASS | cache de S2 supprimé et jamais recréé | | | |
| D2 — changement de compte S2 → S3 dans B, écriture de S2 sur A | PASS | B : requêtes avec le seul jeton de S3, seul le cache de S3, aucune ligne ni version de S2 | | | |
| Lignes résiduelles ; D3 — après fermeture de l'espace ; garde-fous | PASS ×3 | 3 lignes `P57` supprimées logiquement ; 0 synchronisation après déconnexion ; 0 requête bloquée | | | |

Mesures : « requête » = envoi → réponse de `pull_changes` ; « application au cache » = réponse →
version présente dans le cache (borne haute) ; « affichage » = version dans le cache → nom affiché
(résolution ≈ 25 ms, d'où des valeurs voisines de 0).

Écritures sur DEV : 3 connexions (S2 ×2, S3 ×1) et 3 déconnexions (`scope=local`) ; **8 lots**, tous
`applied`, tous sur `accounts` de S2 (créer, renommer, supprimer `P57-1` ; créer `P57-2` (B),
renommer (A), supprimer (B) ; créer et supprimer `P57-3`) ; aucune autre écriture, aucun effacement
physique.

| Contrôle après exécution (lecture seule, comparé à l'état juste avant) | Résultat |
|---|---|
| Données hors lignes de test | **inchangées** : 230 lignes, empreinte `fb6c2b54…` identique ; empreintes des 8 comptes identiques (dont les 45 lignes d'origine de S2 et les données de S3) |
| Lignes de test | 3 lignes `P57-cda5ee-1b`, `-2b`, `-3`, propriétaire S2, **toutes supprimées logiquement** (`accounts` : 15 → 18 lignes) ; ligne P55 de S1 inchangée |
| Sessions de la campagne | **révoquées** : S2 et S3 sans session ni jeton de renouvellement actif |
| Sessions préexistantes des autres comptes | **intactes** : A (2), B (2), R1 (1), S1 (1), même empreinte par compte ; total 6, empreinte globale identique |
| Auth | seul changement : `last_sign_in_at` de S2 et S3 (01/12/2026) ; 8 utilisateurs |
| Schéma | empreintes des politiques, de la RLS des tables, des droits et des fonctions inchangées ; 9 migrations ; aucune session `nexora-v41` restante |

Données résiduelles sur DEV : les 3 comptes `P57-cda5ee-…` de S2, supprimés logiquement (sort des
comptes de test : P49, décision A6) ; `last_sign_in_at` de S2 et S3 ; entrées éventuelles du journal
d'Auth (non vérifiées).

Bilan de V4.2 sur DEV :
- **validé sur DEV** : propagation entre deux appareils en ≤ 60 s sans rechargement (création,
  modification, suppression, dans les deux sens), déclencheurs « retour du réseau » (`online`) et
  minuterie de 50 s, absence de doublons et de pertes, cohérence des versions, suppressions logiques
  propagées, curseur inchangé sur interruption et reprise, isolation (aucune donnée étrangère,
  changement de compte), aucune écriture tardive après déconnexion, arrêt de la synchronisation à la
  fermeture de l'espace ;
- **reste à vérifier** : le déclencheur « retour au premier plan » dans un **vrai navigateur**
  (B1, NON TESTÉ : couvert par les tests unitaires et un évènement simulé seulement) ; la
  pagination au-delà de 1 000 lignes sur DEV (réserve de P55, qualifiée en local).

État global : **V4.2** : développée, qualifiée en local, commitée et poussée (`f9be4db`, `85f4705`),
recette sur DEV réalisée (18 PASS, 0 FAIL, 1 NON TESTÉ) ; **P57 reste ouvert pour la seule réserve
B1** ; **V4.3** : non commencée.

Réserves toujours ouvertes après la recette de V4.2 : P57 (B1 réel uniquement), P56, P53, P8
(propriété assumée), P40 (atténué), P58, P38, P41, P45, P46, P48, P49.

## Plan directeur V1 — V4.3 : conflits (R3), développement et qualification locale (01/12/2026)

Périmètre (ligne V4.3 du plan directeur V1 et cadrage V4 consolidé) : un conflit de version entraîne
le **rechargement des lignes concernées**, la **mise à jour du cache** et un **message** à
l'utilisateur, **sans fusion automatique**, sans perte silencieuse. Développement et qualification
**en local uniquement** : aucun accès à DEV ni à PROD ; aucune migration ; aucune modification du
serveur, d'Auth ni de la RLS ; décisions de V4.2 (synchronisation, changement de compte) inchangées.
V4.4 (hors ligne) et V4.5 (compte) non commencées. La réserve B1 de V4.2 (P57) reste ouverte.

Détection : un conflit est détecté **à l'écriture**, par le contrôle de version optimiste de
`apply_changeset` (migration 8 : refus `version_conflict`, rien d'appliqué, lot entier refusé), qui
devient `CloudConflictError` côté client avec la liste des lignes en conflit (table, clé, version
attendue, version serveur, suppression). La récupération des changements (`pull_changes`) ne produit
jamais de conflit : elle applique la version la plus haute (V4.2, R1).

| Élément | Contenu | Fichiers |
|---|---|---|
| Traitement du conflit | Enveloppe `reloadOnConflict`, **extérieure** au dépôt (comme la garde V5 `guardUnsupported` ; contrat de `CloudRepository` inchangé) : toute méthode rejetée par un `CloudConflictError` attend le rechargement, puis rejette **la même erreur**, marquée `reloaded`. Le rechargement s'exécute après la fin de l'opération refusée (même file d'opérations) : il ne peut pas la croiser. Aucune nouvelle tentative automatique | `src/data/cloud/cloudWorkspace.ts` |
| Rechargement des lignes | `CloudSync.reloadAfterConflict` : une récupération des changements (mécanisme V4.2 : mêmes contrôles d'isolation, de session et de version, même file), puis vérification **clé par clé** que le cache contient la version serveur constatée par le conflit (ou plus récente). `true` **uniquement** si : la liste des conflits est complète et chaque entrée exploitable (table synchronisée, clé, version serveur entière ≥ 1) (m1) ; la session est celle de l'utilisateur de l'espace au départ **et** juste avant de conclure, et la récupération n'a pas été abandonnée pour cause de session (m2) ; l'espace n'est ni fermé ni révoqué ; l'attente ne dépasse pas 10 s (au-delà : la synchronisation se poursuit) ; chaque ligne est à jour dans le cache. Sinon `false` | `src/data/cloud/CloudSync.ts` |
| Erreur | `CloudConflictError.reloaded` : `true` (lignes rechargées), `false` (rechargement non confirmé), `null` (non tenté, ex. sans synchronisation). `CloudConflictError.complete` (m1) : faux dès qu'une entrée de la réponse du serveur est illisible, d'une table inconnue ou inexploitable, ou que la liste est absente ou vide (`HttpTransport.parseConflicts`) ; le refus reste un conflit | `src/data/cloud/transport.ts`, `src/data/cloud/HttpTransport.ts` |
| Message | `reloaded = true` → nouvelle clé `cloud.write.conflictReloaded` (« … rien n'a été enregistré. Les données à jour viennent d'être rechargées : rouvrez l'élément pour repartir de la version à jour, puis recommencez si nécessaire. ») ; sinon message existant `cloud.write.conflict` (recharger la page). Sans détail technique. 24 langues | `src/components/ui/Toast.tsx`, `src/i18n/locales/*.ts` |
| Formulaires d'édition (correction de la revue, M1) | Un formulaire qui **édite un élément existant** à partir d'une copie complète est **fermé** sur conflit (`isCloudConflict`) : recommencé tel quel, il réécrirait les autres champs avec leurs anciennes valeurs, par-dessus les changements faits ailleurs. Concernés : comptes (enregistrement et suppression), dettes, objectifs, actifs du patrimoine, récurrences, catégories, budgets existants, opérations (modification et suppression). Formulaires de création pure (versements, contributions, valorisations, taux, liaisons) et réglages enregistrés champ par champ : inchangés (aucune copie périmée) | `src/components/ui/Toast.tsx`, `src/pages/{Accounts,Budgets,Debts,Goals,NetWorth,Recurring,Settings}.tsx`, `src/features/transactions/TransactionForm.tsx` |

Règles : aucune fusion (chaque ligne est remplacée entière par la version du serveur, règle de la
version la plus haute) ; rien n'est enregistré par l'écriture refusée (lot entier refusé, y compris
ses autres lignes) ; le formulaire d'édition est fermé (la saisie non enregistrée est abandonnée
**visiblement**, jamais réécrite en silence) ; un nouvel essai est une décision explicite de
l'utilisateur, qui rouvre l'élément dans sa version rechargée ; une ligne supprimée ailleurs disparaît du cache et ne peut pas être réactivée
par un nouvel essai (refus métier « introuvable », aucune écriture).

**Tests applicatifs** (`npm run check` : 66 fichiers, **1 904 / 1 904** tests, typage et build réussis ;
23 tests ajoutés depuis V4.2) :
- `src/data/cloud/conflicts.test.ts` (18 tests, espace de travail réel, serveur simulé, deux ou trois
  appareils) : modification concurrente (refus entier, rechargement, cache = version serveur entière,
  aucune donnée de B conservée, message, nouvel essai réussi) ; après rechargement le nouvel essai
  réussit, **sans** rechargement (synchronisation arrêtée) il reproduit le conflit ; suppression sur A / modification sur B (ligne retirée du cache, aucune
  réactivation) ; modification sur A / suppression sur B (rien supprimé) ; lot de plusieurs lignes
  dont une seule périmée (contribution à un objectif : lot entier refusé, contribution non créée,
  montant non fusionné, nouvel essai enregistré une seule fois) ; récupération en échec, bloquée
  (attente bornée), espace fermé, ligne non vérifiable → message de repli ; autres erreurs
  inchangées (réseau, règle métier, élément introuvable : même erreur, même message, aucun
  rechargement) ; attente bornée : à travers l'enveloppe, l'erreur est rendue après le délai **réel**
  de 10 s (entre 10 et 13 s), avec le message de repli ; **m1** : liste partielle (la ligne listée est
  rechargée mais `reloaded = false`), entrées inexploitables (table inconnue, clé vide, version non
  entière ou nulle) ; **m2** : session d'un autre utilisateur au départ (aucune récupération),
  pendant la récupération, au seul moment de l'écriture puis revenue, ou juste avant de conclure →
  `false` ; isolation (aucune ligne d'un autre compte). **Contrôle négatif** : sans l'enveloppe,
  8 des 11 tests d'origine échouent ;
- `src/data/cloud/HttpTransport.test.ts` (+1 test, m1) : entrée non objet, table inconnue, clé absente
  ou inexploitable, liste vide ou absente → `complete = false` ; réponse valide → `complete = true` ;
- `src/components/ui/errorMessage.test.ts` (+2 cas de message, +1 test `isCloudConflict`, clé présente
  dans les 24 langues) ;
- `src/features/auth/CloudWorkspace.test.ts` (+1, application réelle, vrai SDK) : formulaire ouvert,
  **autre champ** (couleur) modifié ailleurs, enregistrement du nom → message « données rechargées »,
  serveur inchangé, **formulaire fermé**, cache à jour sans rechargement de page ; rouvert puis
  enregistré : nom de B **et** couleur choisie ailleurs conservée. **Contrôle négatif** : sans la
  fermeture du formulaire, le test échoue.

**Qualification en navigateur réel** (pile Supabase **locale** : PostgreSQL 17.11, PostgREST,
GoTrue ; deux contextes Chromium, même compte ; appareil B maintenu périmé jusqu'au conflit, seul le
rechargement consécutif au conflit est autorisé ; client construit depuis `c6dca3c` + modifications
V4.3 non commitées après corrections de la revue (M1, m1, m2), empreinte du diff `e7f3eae5…` ;
scripts et preuves hors dépôt : `/workspaces/nexora-n2/v4-3/`, manifeste `SHA256SUMS`, 26 fichiers,
`45c1202b…`) :
**17 / 17** — A change la **couleur**, B (périmé) modifie le **nom** : détection (HTTP 409
`version_conflict`), serveur inchangé et ligne identique à celle de A (aucune fusion), message
« données rechargées » affiché en 144 ms, **formulaire fermé**, cache à jour sans rechargement de
page ; rouvert puis enregistré : nom de B **et couleur de A conservée** (aucun écrasement) ;
suppression ailleurs : formulaire fermé, compte retiré de B, aucune réactivation ; modification
ailleurs contre suppression : formulaire fermé, rien supprimé ; isolation ; non-régression V4.2.
**Non-régression V4.2 en navigateur réel** : recette P57 rejouée sur la pile locale avec le client
V4.3 corrigé : 18 PASS, 0 FAIL, 1 NON TESTÉ (B1 réel, réserve connue) ; A1 49 942 ms. Les cas m1
(réponse du serveur partiellement illisible) et m2 (changement de session au milieu du rechargement)
ne sont pas reproductibles en navigateur contre un serveur conforme : ils sont qualifiés par les tests
applicatifs (transport HTTP réel du SDK et serveur simulé), avec contrôles négatifs.

**Corrections de la revue critique (02/12/2026)** :
- **M1** (formulaire resté ouvert) : voir P60 ;
- **m1** (liste de conflits incomplète) : une entrée illisible, inconnue ou inexploitable rend la
  liste incomplète ; le rechargement est quand même lancé (il met le cache à jour), mais jamais déclaré
  réussi. Contrôles négatifs : liste toujours déclarée complète → le test HTTP échoue ; drapeau ignoré
  → 2 tests échouent ; validation des entrées retirée → 1 test échoue ;
- **m2** (session pendant le rechargement) : session vérifiée au départ et juste avant de conclure,
  récupération abandonnée pour cause de session → `false`. Contrôles négatifs : contrôle final retiré
  → 1 test échoue ; récupération abandonnée ignorée → 1 test échoue ; ancien comportement (aucun
  contrôle de session) → 4 tests échouent ;
- délai réel de 10 s à travers l'enveloppe : délai retiré → le test échoue (attente illimitée).
Pile locale détruite après les essais (0 conteneur, 0 volume). Serveur inchangé : les preuves de
qualification `v41-local` et `v42-local` restent « propres, cohérents et complets » ; aucune
requalification SQL/HTTP nécessaire.

Points consignés en V4.3 :

| # | Point | Statut | Lot |
|---|---|---|---|
| P60 | **Nouvel essai depuis un formulaire d'édition resté ouvert après un conflit** (relevé par la revue critique de V4.3, défaut M1) : le formulaire contient une copie complète de l'élément prise à son ouverture ; recommencé tel quel après le rechargement, il aurait réécrit **les autres champs** avec leurs anciennes valeurs, par-dessus les changements faits ailleurs, sans que l'utilisateur le voie (avant V4.3, le même essai reproduisait le conflit) | **corrigé** : les formulaires d'édition d'un élément existant sont fermés sur conflit ; l'utilisateur rouvre l'élément dans sa version rechargée. Vérifié de bout en bout pour les comptes (test d'interface avec contrôle négatif ; navigateur réel K1) ; autres formulaires : même correction, vérifiée par revue de code | V4.3 |
| P61 | Traductions de la clé `cloud.write.conflictReloaded` (23 langues) non relues par des locuteurs natifs (comme P41, P48) | ouvert | V6 |
| P62 | **Recette de V4.3 sur NEXORA-DEV non réalisée** : conflits qualifiés seulement en local (tests applicatifs, navigateur réel contre la pile Supabase locale). Une recette sur DEV exigerait des écritures sur un compte de test, deux navigateurs : autorisation distincte | **levé (03/12/2026)** : recette réalisée sur DEV, 22 / 22 (voir « Recette fonctionnelle de V4.3 sur NEXORA-DEV ») | V4.3 (recette sur DEV) |
| P63 | **Formulaire d'opération resté ouvert pendant la suppression de l'opération ailleurs** (relevé pendant la correction de la revue de V4.3) : le formulaire retrouve l'opération modifiée dans les données **en direct** (`TransactionForm.tsx`, `editing`) ; si la synchronisation la supprime (sans conflit) pendant que le formulaire reste ouvert, l'enregistrement pourrait **créer une nouvelle opération** au lieu d'échouer. **Déduction issue de la lecture du code, non testée** ; risque préexistant (depuis la synchronisation incrémentale de V4.2), **hors périmètre de V4.3**, non corrigé ; à confirmer par un test avant toute décision. **Qualifié le 05/12/2026 : non reproduit** (voir « Qualification de P63 »). Dès que l'opération disparaît des données, le formulaire est remplacé par le dialogue « Opération introuvable », qui n'a aucun bouton d'enregistrement (`TransactionForm.tsx:250`). Un clic forcé sur le formulaire encore affiché, après l'application de la suppression, échoue avec « Élément introuvable » : aucune écriture, aucune création | **qualifié : non reproduit** (durcissement facultatif à décider) | décision séparée |
| T5 | **Écrasement silencieux après synchronisation** (constat voisin de P63, relevé pendant sa qualification le 05/12/2026 ; **distinct de P63**) : un formulaire d'édition ouvert pendant que la synchronisation V4.2 actualise l'élément réécrivait sa copie complète, prise à l'ouverture, à partir de la version actualisée du cache : écriture acceptée (HTTP 200), changement fait ailleurs perdu sans avertissement | **corrigé, qualifié en local puis sur NEXORA-DEV** (05/12/2026, voir « Qualification DEV de T5 » ; réserves : Chromium seulement, budgets des mois suivants non couverts) : le formulaire retient la version serveur lue à son ouverture et le **serveur** (`apply_changeset`, inchangé) refuse le lot entier si l'élément a changé ; traitement V4.3 ensuite (voir « Correction de T5 ») | correction T5 |

État global à la date de la partie locale : **V4.3** : développée et qualifiée en local (01/12/2026),
recette sur DEV non réalisée (P62) ; **V4.4** : non commencée (situation actualisée ci-dessous).

Réserves toujours ouvertes après la partie locale de V4.3 : P62, P57 (B1 réel), P61, P63 (à qualifier),
P56, P53, P8 (propriété assumée), P40 (atténué), P58, P38, P41, P45, P46, P48, P49.

**Recette fonctionnelle de V4.3 sur NEXORA-DEV (P62, 03/12/2026, autorisation explicite)** — client
V4.3 du commit `13ca2965ad9a2763d55d37e019e63d8480a722a4`, construit hors dépôt et servi sur
`localhost` (build vérifié identique, octet pour octet, à une reconstruction depuis ce commit ;
arbre `bace648f…`) ; trois contextes Chromium : **A** et **B** = compte de test **S2** (deux
« appareils », B maintenu périmé jusqu'au conflit), **C** = compte de test **S3** (isolation). Script
de recette hors dépôt (`p62.cjs`, `beb3af08…`), essai à blanc complet sur la pile Supabase locale au
préalable (22 / 22) ; garde-fous appliqués avant tout envoi : au plus 3 connexions, 20 envois
`apply_changeset` (compte S2 seul, tables `accounts`, `savings_goals`, `goal_contributions`, lignes
`P62-V43-<marque>-` ou contributions d'un objectif de la campagne, ou suppression d'une ligne de la
campagne), 2 `resolve_changeset` ; S3 en lecture seule ; toute autre écriture bloquée. Préfixe de la
campagne : `P62-V43-98f989`. Scripts et preuves hors dépôt : `/workspaces/nexora-n2/p62/` (manifeste
`SHA256SUMS`, 30 fichiers, `a7c05b64…`) ; aucun jeton, mot de passe ni adresse dans les preuves.

| Scénario | Verdict | Résultats (navigateurs **et** données persistées sur le serveur) |
|---|---|---|
| K1 — A change la couleur, B (formulaire resté ouvert) change le nom | PASS | lot de B refusé (HTTP 409 `version_conflict`, version attendue 1) ; serveur inchangé (version 2, nom d'origine, couleur de A) ; cache de B actualisé ; message « rouvrez l'élément » en 68 ms ; formulaire de B fermé ; rouvert : version à jour (nom enregistré sur le serveur, couleur de A sélectionnée) ; nouvel essai explicite : version 3, **nom de B et couleur de A conservée** |
| K2 — A modifie, B (périmé) supprime | PASS | suppression refusée (409) ; formulaire fermé ; B affiche la version de A ; serveur : rien supprimé, version inchangée |
| K3 — A supprime, B (formulaire resté ouvert) modifie | PASS | modification refusée (409) ; formulaire fermé ; élément retiré de B (liste et cache) ; serveur : toujours supprimé, version inchangée, **aucune réactivation ni modification** |
| K4 — lot de plusieurs lignes (contribution = objectif + nouvelle contribution) | PASS | lot de 2 lignes refusé en entier (409) ; objectif inchangé (montant épargné 0, nom de A) ; contribution **non créée** ; nouvel essai : une seule contribution, montant épargné 0 → 50,00, nom de A conservé |
| K5 — isolation | PASS | 11 récupérations de B, toutes avec le jeton de S2 ; cache de B : uniquement S2 ; S3 : aucune donnée de la campagne, cache uniquement à lui |
| K6 — erreurs autres qu'un conflit | PASS | erreur métier (nom vide) : aucun lot, aucun message de conflit, formulaire conservé ; réseau coupé : message « non confirmé », formulaire conservé, serveur inchangé ; retour du réseau : lot à l'issue inconnue résolu (`abandoned`), puis un seul enregistrement (version 3 → 4) |
| Nettoyage, sans rechargement, garde-fous | PASS | 3 comptes, 1 objectif, 1 contribution supprimés logiquement ; 0 rechargement de page ; 0 requête bloquée ; 18 envois `apply_changeset` (dont 4 conflits), 1 résolution, 3 connexions |

| Contrôle (lecture seule, juste avant et après la campagne) | Résultat |
|---|---|
| Données hors campagne | **inchangées** : 230 lignes, empreinte `fb6c2b54…` ; empreintes des 8 comptes identiques (dont les 45 lignes d'origine de S2 et S3) |
| Données de la campagne | 3 comptes `P62-V43-98f989-…`, 1 objectif et 1 contribution, propriétaire S2, **tous supprimés logiquement** ; lots du protocole de S2 : 15 → 30 (14 appliqués, 1 abandonné, celui de K6) ; aucun effacement physique |
| Sessions | sessions de la campagne révoquées (S2 et S3 : 0 session, 0 jeton actif) ; **sessions préexistantes intactes** (A, B, R1, S1 ; empreinte globale `327d8606…` identique) ; seul changement : `last_sign_in_at` de S2 et S3 (03/12/2026) |
| Schéma | politiques, RLS des tables, droits et fonctions inchangés ; 9 migrations ; 8 utilisateurs ; aucune session `nexora-v41` restante ; aucun accès à PROD |

Données résiduelles sur DEV : les 3 comptes, l'objectif et la contribution `P62-V43-98f989-…` de S2,
supprimés logiquement ; un lot `abandoned` de S2 dans `private.changesets` ; `last_sign_in_at` de S2
et S3 ; entrées éventuelles du journal d'Auth (non vérifiées). Sort des comptes de test : P49.

État global à la date de la recette de V4.3 : **V4.3** : développée, qualifiée en local, commitée et
poussée (`13ca296`), **recettée sur DEV (P62 levé, 22 / 22)** ; **V4.2** : P57 ouvert pour la seule
réserve B1 ; **V4.4** : non commencée (situation actualisée ci-dessous).

Réserves toujours ouvertes après la recette de V4.3 : P57 (B1 réel), P61 (traductions), P63 (à
qualifier), P56, P53, P8 (propriété assumée), P40 (atténué), P58, P38, P41, P45, P46, P48, P49.

### Qualification réelle de B1 — retour au premier plan (P57, 04/12/2026)

Réserve B1 de P57 : vérifier, dans un vrai navigateur, que la synchronisation reprend quand
l'application revient au premier plan, avec un **vrai** changement de visibilité (et non un évènement
simulé). Qualification seulement : aucune modification du code.

**Moyen d'obtenir un vrai changement de visibilité.** Le 01/12, toutes les tentatives passaient par un
Chromium **lancé et piloté par Playwright**, et aucune n'avait changé la visibilité. Sondes du
04/12, sans réseau :
- Chromium **lancé directement** (sans Playwright ni ses options), piloté en CDP brut, deux onglets
  dans la **même fenêtre**. Quand l'onglet voisin devient actif, l'onglet de l'application passe à
  `hidden` ; quand il est réactivé, il repasse à `visible`. Les deux évènements `visibilitychange`
  sont émis par le navigateur (`isTrusted: true`), alors qu'un évènement témoin simulé a
  `isTrusted: false`.
- Le même navigateur **rattaché à Playwright** (`connectOverCDP`), même avec l'émulation du focus
  désactivée, ne change plus de visibilité.

C'est donc le pilotage par Playwright qui empêchait le test du 01/12. **Moyen retenu :** l'appareil
observé (B) est un Chromium 159 lancé directement et piloté en CDP brut ; le changement d'onglet est
commandé au navigateur (`Target.createTarget` / `Target.activateTarget`, équivalent à un clic sur
l'onglet, sans souris physique).

**Protocole.**
- **Client :** celui de P62, construit hors dépôt depuis `13ca296` et servi sur `localhost` (arbre
  `bace648f…` vérifié juste avant l'exécution). Le code des déclencheurs (`CloudSync.start`) et la
  période de 50 s sont identiques à ceux de `85f4705`, le commit recetté par P57.
- **Appareils :** B (observé) et A (écrivain, Chromium piloté par Playwright), tous deux sur le
  compte **S2** de NEXORA-DEV.
- **Garde-fous de P62, appliqués avant tout envoi :**
  - au plus 2 connexions ;
  - au plus 10 lots `apply_changeset`, de A seulement, sur `accounts` seulement, sur les seules lignes
    `P57B1-<marque>-…` ;
  - aucune écriture possible depuis B (interception CDP `Fetch`) ;
  - `resolve_changeset` et toute autre écriture bloqués.
- **Essai à blanc :** complet sur la pile Supabase locale, 22 / 22.
- **Phases :** chacune commence 1,5 s après une synchronisation de B déclenchée par la minuterie.
  - **V0, témoin :** arrière-plan d'environ 20 s, sans modification.
  - **V1 :** arrière-plan d'environ 23 s, pendant lequel A crée X1 et renomme X0 (version 2).
  - **V2 :** arrière-plan d'environ 23 s, pendant lequel A supprime X1 et renomme X0 (version 3).
  - **V3 :** arrière-plan d'environ 74 s, plus long qu'une période, pendant lequel A renomme X0
    (version 4).
  - **Nettoyage :** suppression logique de X0, B au premier plan.

**Résultats sur NEXORA-DEV, client `13ca296` : 22 PASS, 0 FAIL.**

| Phase | Arrière-plan réel | Reprise au retour au premier plan | Application sans rechargement | Période suivante (R1) |
|---|---|---|---|---|
| V0 (témoin) | `hidden` puis `visible`, `isTrusted`, 20,5 s | `pull_changes` **19 ms** après l'évènement `visible`, HTTP 200, 0 ligne | cache inchangé ; 0 rechargement | 50 000 ms |
| V1 (création et modification) | 23,5 s ; **aucune requête de B** pendant l'arrière-plan ; cache de B encore à l'état antérieur juste avant le retour | **20 ms**, HTTP 200, 2 lignes (X1 v1, X0 v2) | affiché **177 ms** après le retour ; 0 rechargement, 0 navigation | 50 000 ms ; synchronisation suivante : 0 ligne (aucun doublon) |
| V2 (suppression et modification) | 23,5 s ; aucune requête de B | **12 ms**, HTTP 200, 2 lignes (X1 v2 supprimée, X0 v3) | X1 retiré, X0 v3 affiché **176 ms** après le retour ; 0 rechargement | 50 000 ms ; 0 ligne |
| V3 (arrière-plan long) | 73,6 s ; **la minuterie continue en arrière-plan** : une synchronisation 49,3 s après le masquage applique X0 v4 | **12 ms**, HTTP 200, 0 ligne (déjà à jour) | état v4 confirmé **130 ms** après le retour ; 0 rechargement | 49 189 ms après la synchronisation faite en arrière-plan |

Mesures : 12 cycles de synchronisation de B, dont 4 déclenchés par le retour au premier plan, chacun
entre 12 et 20 ms après l'évènement `visible` et entre 22 et 25 s après la dernière synchronisation de
la minuterie. **Ce n'est donc pas la minuterie qui les déclenche.** Écarts mesurés de la minuterie :
49 995, 50 000, 50 000, 50 000, **50 811** (en arrière-plan ; déduction non vérifiée : regroupement des
minuteries d'un onglet masqué par Chromium), 49 189 et 50 000 ms. Au premier plan, une création sur A apparaît sur B en
44 495 ms, et la suppression finale en 49 405 ms : les deux respectent le seuil de 60 s.

| Contrôle (lecture seule, juste avant et après) | Résultat |
|---|---|
| Intégrité | serveur : 2 lignes `P57B1-078a9c-…` (aucun doublon) ; X0 en version 5 et X1 en version 2, **toutes deux supprimées logiquement** ; cache de B identique au serveur ; empreinte du cache de B **hors campagne inchangée** (aucune perte) |
| Données hors campagne | **inchangées** : 230 lignes, `fb6c2b54…` ; empreintes des 8 comptes identiques |
| Écritures | 7 lots, tous `applied` (lots du protocole de S2 : 30 → 37) ; 2 connexions ; **0 requête bloquée** ; aucun effacement physique |
| Sessions | sessions de la campagne révoquées : S2 sans session ni jeton actif ; sessions préexistantes intactes (empreinte globale `327d8606…`) ; seul changement : `last_sign_in_at` de S2 (04/12/2026) |
| Schéma | politiques, RLS, droits et fonctions inchangés ; 9 migrations ; aucun accès à PROD |

Limites :
- Le changement d'onglet est commandé par le protocole du navigateur, non par un clic physique.
- La réduction de fenêtre et le changement d'application du système d'exploitation ne sont pas
  couverts (aucun gestionnaire de fenêtres sous Xvfb).
- Seul Chromium a été testé.

Côté navigateur, ces trois chemins aboutissent au même évènement `visibilitychange`, que le
déclencheur écoute. Il s'agit d'une **déduction non testée**.

Données résiduelles sur DEV :
- les 2 comptes `P57B1-078a9c-…` de S2, supprimés logiquement ;
- `last_sign_in_at` de S2 ;
- les entrées éventuelles du journal d'Auth, non vérifiées.

Le sort des comptes de test relève de P49. Scripts et preuves sont conservés hors dépôt, dans
`/workspaces/nexora-n2/p57-b1/` (manifeste `SHA256SUMS` de 20 fichiers, `bc0505b1…`) ; ils ne
contiennent aucun jeton, mot de passe ni adresse.

État global : **V4.2** : recettée sur DEV, **P57 levé** (B1 qualifié le 04/12/2026) ; **V4.3** :
recettée sur DEV (P62 levé) ; **V4.4** : non commencée.

Réserves toujours ouvertes à la date de la qualification de B1 : P61 (traductions), P63 (à
qualifier), P56, P53, P8 (propriété assumée), P40 (atténué), P58, P38, P41, P45, P46, P48, P49.

### Qualification de P63 — opération supprimée ailleurs pendant son édition (05/12/2026)

Qualification seulement : aucune modification du code.

**Environnement.**
- Pile Supabase **locale** : vrai Postgres, vraies fonctions `apply_changeset` et `pull_changes`.
- Client construit hors dépôt depuis `13ca296` (arbre `34a29c12…`).
- Compte fictif local, deux appareils indépendants : deux contextes Chromium, avec des caches
  distincts.
- Synchronisation de B déclenchée par l'évènement réel `online`. Pour les cas « B pas encore
  synchronisé », les récupérations de B sont retenues.
- État du serveur lu en SQL (`READ ONLY`).
- Deux exécutions complètes, aux résultats identiques : 11 PASS, 0 FAIL, 1 constat.

| Cas | Résultat (B = appareil dont le formulaire est ouvert) |
|---|---|
| T1 — P63 : formulaire ouvert et montant modifié sur B, suppression sur A, synchronisation de B | le formulaire est remplacé par « Opération introuvable » : 0 bouton d'enregistrement, 0 champ ; touche Entrée sans effet ; **0 lot envoyé par B** ; serveur : opération supprimée (version 2), aucune ligne créée |
| T2 — suppression sur A, puis enregistrement sur B pas encore synchronisé | lot de B refusé (409 `version_conflict`, version attendue 1, aucune création) ; données rechargées, formulaire fermé, opération retirée ; serveur : toujours supprimée, version et montant inchangés, **aucune réactivation** |
| T3 — formulaire fermé puis rouvert autour de la suppression | la saisie non enregistrée est abandonnée à la fermeture ; formulaire rouvert puis synchronisation : « Opération introuvable » ; l'opération ne peut plus être ouverte depuis la liste ; 0 lot |
| T4 — virement (2 lignes) supprimé sur A pendant son édition sur B | « Opération introuvable », 0 lot ; les 2 lignes sont supprimées sur le serveur (version 2) |
| T6 — course forcée : clic sur « Enregistrer » dès que la suppression est appliquée au cache, avant le nouveau rendu | la course est atteinte (formulaire encore affiché au moment du clic) ; `updateTransaction` échoue avec « Élément introuvable » ; **0 lot** ; aucune ligne créée |
| Bilan | **0 création envoyée par B**, sur l'ensemble des cas ; nombre de lignes du serveur inchangé |

Mécanisme :
- `editing` est relu dans les données en direct. Quand il devient indéfini en mode édition, le
  composant affiche le dialogue « introuvable » au lieu du formulaire (contrôle placé avant tout
  le reste). `createTransaction` n'est donc plus atteignable.
- Un gestionnaire resté d'un rendu antérieur appelle `updateTransaction`. Celle-ci exige que la
  ligne soit présente dans le cache (`own`), sinon elle échoue.
- Un enregistrement envoyé avant la synchronisation est refusé par le serveur : la suppression a
  incrémenté la version.

La protection repose donc sur la structure du rendu, et non sur un contrôle explicite dans
`save()`. Durcissement facultatif, à décider : refuser l'enregistrement si le mode est « édition »
et que `editing` est absent, et ajouter un test de non-régression.

Limites :
- pile locale seulement, sans exécution sur DEV ;
- Chromium seulement ;
- dans T6, le clic est déclenché par programme pour forcer l'ordre des évènements ;
- les autres points d'entrée (tableau de bord, détail d'un compte) ouvrent le même composant :
  même comportement par déduction, non testé.

**Constat voisin, hors scénario P63 : écrasement silencieux après synchronisation (T5).**
1. B ouvre une opération.
2. A en modifie le libellé ; la synchronisation met à jour le cache de B.
3. Le formulaire de B reste ouvert avec l'**ancien** libellé.
4. B change le montant et enregistre : HTTP 200, sans conflit, car la version attendue est la
   version fraîchement synchronisée (2).
5. Sur le serveur, en version 3, le montant de B est enregistré, mais le **libellé de A est perdu
   sans avertissement**.

Le défaut est reproduit deux fois. Sa cause : la copie complète prise à l'ouverture du formulaire
est réécrite, et la synchronisation de V4.2 a rafraîchi la version attendue entre-temps, si bien que
le contrôle de conflit de V4.3 ne se déclenche pas. Les autres formulaires d'édition par copie
complète (comptes, par exemple : `updateAccount` reçoit tout le formulaire) suivent le même schéma :
**déduction non testée**. Ce constat est à inscrire et à traiter par une décision séparée.

Scripts et preuves sont conservés hors dépôt, dans `/workspaces/nexora-n2/p63/` (manifeste
`SHA256SUMS` de 11 fichiers, `eb6a4fba…`). La pile locale a été détruite après les essais.

Réserves toujours ouvertes : P61 (traductions), P63 (non reproduit ; durcissement facultatif à
décider), écrasement silencieux après synchronisation (constat voisin de P63, à inscrire), P56,
P53, P8 (propriété assumée), P40 (atténué), P58, P38, P41, P45, P46, P48, P49.

### Correction de T5 — écrasement silencieux après synchronisation (05/12/2026)

Correction distincte de P63 : P63 (opération **supprimée** ailleurs pendant son édition) reste
« qualifié : non reproduit », sans modification. T5 concerne un élément **modifié** ailleurs
pendant qu'un formulaire d'édition est ouvert. Développement et qualification **en local
uniquement** : aucune opération sur DEV ni sur PROD, aucune migration, aucune modification du
schéma, de la RLS ou d'Auth. Rien n'est commité.

**Diagnostic.**
- Un formulaire d'édition travaille sur une copie complète de l'élément, prise à son ouverture.
- Pendant qu'il reste ouvert, la synchronisation V4.2 peut actualiser la ligne et sa version dans
  le cache (`serverVersions`).
- À l'enregistrement, `CloudStorage` envoyait comme version attendue la version **du cache**, donc
  déjà actualisée : le serveur acceptait, et la copie réécrivait les champs changés ailleurs.
- Le contrôle de conflit de V4.3 ne se déclenchait pas : il ne protège que l'écart entre le cache
  et le serveur, pas l'écart entre la copie du formulaire et le cache.

**Contrat serveur : aucune modification nécessaire (fait vérifié dans les fonctions et par les
essais).** `apply_changeset` vérifie déjà toutes les opérations d'un lot avant toute écriture
(version attendue = version courante, ligne non supprimée pour une suppression). Au moindre
écart, il refuse le lot entier (409 `version_conflict`). Il suffisait que le client envoie la
**bonne** version attendue : celle de l'ouverture du formulaire.

**Correction (client).**
- `src/domain/types.ts` : `DataSnapshot.versions`, version serveur de chaque ligne (mode Cloud
  seulement).
- `src/data/cloud/CloudSnapshotReader.ts` : versions lues dans la **même transaction** Dexie que
  les lignes affichées (copie et version cohérentes).
- `src/data/baseVersions.ts` (nouveau) : `baseVersionsOf` (versions de la copie, à l'ouverture)
  et `withBaseVersions` (vue du dépôt qui part de ces versions). En mode local, aucune version :
  le dépôt est rendu inchangé, et le module ne charge aucun module Cloud
  (`app/localBundle.test.ts`).
- `src/data/cloud/CloudStorage.ts` : `runOperation(fn, bases)` fixe les versions de référence
  avant toute lecture de l'opération ; une version de référence invalide (table inconnue ou
  locale, version non entière ou < 1, clé invalide) fait refuser l'opération sans aucun envoi.
- `src/data/cloud/CloudRepository.ts` : la vue passe par la même file d'opérations.
- `src/data/cloud/cloudWorkspace.ts` : la vue reste soumise à la garde V3.5
  (`guardUnsupported`) et au traitement des conflits V4.3 (`reloadOnConflict`).
- Aucune fusion, aucune nouvelle tentative automatique : après le refus, V4.3 recharge,
  informe, ferme le formulaire ; l'utilisateur rouvre l'élément.

**Périmètre, formulaire par formulaire.**

| Formulaire | Écriture protégée | Remarque |
|---|---|---|
| Comptes (`Accounts.tsx`) | modification (`updateAccount`) et suppression depuis le formulaire (`deleteAccount`) | copie complète |
| Opérations et virements (`TransactionForm.tsx`) | modification (`updateTransaction`) et suppression (`deleteTransactions`) | **toutes** les lignes du groupe (2 pour un virement) : un seul lot, refusé en entier |
| Dettes (`Debts.tsx`) | modification (`updateDebt`) | charge utile complète |
| Objectifs (`Goals.tsx`) | modification (`saveGoal` avec identifiant) | copie complète, dont `savedAmount` |
| Récurrences (`Recurring.tsx`) | modification (`saveRecurringRule` avec identifiant) | copie complète |
| Actifs (`NetWorth.tsx`) | modification (`saveAsset` avec identifiant) | copie partielle (nom, type, devise, compte lié, notes) |
| Catégories (`Settings.tsx`) | modification (`updateCategory`) | correctif de 4 champs (nom, icône, couleur, nature) |
| Budgets (`Budgets.tsx`) | modification du budget existant du mois affiché (`setBudget`) | les mois suivants, quand l'utilisateur choisit de propager, partent de la version du cache (non protégés) |

Non modifiés, avec justification (**déduction issue de la lecture du code**) :
- formulaires de **création** : aucune copie d'un élément existant ; le serveur refuse déjà une
  création sur une ligne existante ;
- réglages champ par champ (profil, préférences), archivage et réactivation, réordonnancement des
  catégories, suppressions lancées depuis une liste après confirmation (dettes, objectifs,
  récurrences, catégories, actifs), versements, paiements et valorisations : chaque écriture part
  des données affichées **au moment du clic**, sans copie conservée.

**Tests (tous exécutés).**
- `src/data/cloud/baseVersions.test.ts` (nouveau, 10 tests). Espace de travail Cloud réel,
  serveur simulé au même contrat que `apply_changeset` et `pull_changes`. Couverture :
  - comptes : refus 409 (attendue v1, constatée v2), données de A intactes sur le serveur,
    rechargement et message V4.3 ; réouverture puis enregistrement → v3, avec le nom de B et la
    couleur de A ;
  - témoin sans version de référence : accepté, couleur de A écrasée (preuve du défaut) ;
  - absence de faux conflit ;
  - versions du lecteur égales à `serverVersions` ;
  - virement : A ne modifie **que** la ligne d'arrivée → lot entier refusé, ligne de départ non
    écrite ; réouverture → les 2 lignes ensemble ; témoin avec la seule ligne de départ
    protégée : la note de A est perdue ;
  - suppression refusée ;
  - version de référence invalide : 0 lot envoyé ;
  - garde V3.5 maintenue sur la vue ;
  - mode local inchangé ;
  - forme canonique des clés identique à celle du transport.
- `src/features/auth/CloudWorkspace.test.ts`, nouveau bloc « T5 » : 9 tests d'interface, vrai
  SDK, serveur simulé. Pour chacun des 8 formulaires, plus le virement :
  1. formulaire ouvert, A modifie un **autre** champ ;
  2. la synchronisation actualise le cache de B **pendant** que le formulaire est ouvert
     (vérifié) ;
  3. B enregistre → 1 lot envoyé et refusé par le serveur, données de A conservées (version et
     champ de B inchangés), message « données rechargées », formulaire fermé ;
  4. réouverture et nouvel enregistrement → accepté, avec le changement de B **et** celui de A.

**Contrôles négatifs** (chaque protection retirée, tests relancés, fichier restauré à
l'identique, empreinte vérifiée) :

| Protection retirée | Effet |
|---|---|
| versions de référence non appliquées dans `runOperation` | 3 tests du dépôt + 9 / 9 tests d'interface échouent |
| versions absentes de l'instantané (lecteur) | 4 + 9 / 9 échouent |
| vue hors traitement V4.3 (`reloadOnConflict`) | 1 + 9 / 9 échouent |
| vue hors garde V3.5 | 1 test échoue |
| capture retirée (comptes) ; `withBaseVersions` retiré, formulaire par formulaire (comptes, opérations, dettes, objectifs, récurrences, actifs, catégories, budgets) | le ou les tests du formulaire concerné échouent (opérations : 2, opération et virement) |

**Non-régression.** `npm run check` : typage, 1 923 / 1 923 tests (1 904 avant T5, plus 19), et
construction. Un premier passage a révélé un import d'un module Cloud dans
`baseVersions.ts`, qui violait la règle V3.5 « le mode local ne charge aucun module Cloud ». Il
a été corrigé avant le passage final.

**Qualification en navigateur réel (pile Supabase locale).**
- Vrai Postgres, vraies fonctions.
- Client construit hors dépôt depuis l'arbre de travail (HEAD `13ca296` plus les modifications
  T5).
- Comptes fictifs locaux ; deux contextes Chromium.
- Synchronisation déclenchée par l'évènement réel `online`.
- Vérité serveur lue en SQL `READ ONLY`.

| Cas | Résultat |
|---|---|
| T5-op : opération, libellé changé sur A et synchronisé, montant changé sur B | **409** (attendue 1) ; serveur v2 : libellé de A, montant inchangé ; message, formulaire fermé ; rouvert avec le libellé de A → 200 (attendue 2), v3 : libellé de A **et** montant de B |
| T5-vir : virement modifié sur A et synchronisé pendant l'édition sur B | **409**, lot de 2 opérations (attendue 1 / 1) ; les 2 lignes restent en v2 avec le libellé de A, montant inchangé : rien d'appliqué partiellement |
| T5-cpt : compte, description changée sur A et synchronisée, nom changé sur B | **409** ; serveur : description de A, nom inchangé ; rouvert avec la description de A → 200, nom de B **et** description de A |
| Non-régression P63 (T1 à T4, T6) et V4.3 (T2 : conflit sans synchronisation préalable) | identique à la qualification de P63 ; **0 création** envoyée par B |

- Essais 2 à 5 : 20 PASS / 20 chacun.
- Essai 1 : 19 PASS, **1 FAIL**, sur T2, contrôle d'**affichage** seulement. Le refus 409, le
  rechargement, la fermeture du formulaire, le retrait du cache et l'état du serveur étaient tous
  conformes. Mais l'opération supprimée figurait encore dans le texte de la page **à l'instant
  exact** où elle quittait le cache : le contrôle était immédiat, sans attente.
  - Le script mesure désormais aussi le délai de retrait de l'affichage. Essais 2 à 5 : opération
    déjà retirée de l'affichage à ce moment-là, aucun emplacement restant.
  - **Non reproduit, cause non vérifiée.** Hypothèse non vérifiée : un rendu en retard ; la
    lecture supplémentaire de `serverVersions` par instantané peut y contribuer.

Pile locale détruite après les essais (0 conteneur, 0 volume). Aucun identifiant ni aucune clé
dans les résultats (analyse faite). Scripts et preuves conservés hors dépôt, dans
`/workspaces/nexora-n2/t5/` (manifeste `SHA256SUMS` de 16 fichiers, `f505338b…`).

**Limites et réserves.**
- Qualification locale seulement : aucune recette sur DEV (elle exigerait une autorisation
  distincte), Chromium seulement.
- En navigateur réel : comptes, opérations et virements seulement. Les autres formulaires sont
  couverts par les tests d'interface (jsdom, serveur simulé au même contrat), pas en navigateur.
- Atomicité d'un virement dont **une seule** ligne a changé : prouvée avec le serveur simulé
  (dépôt et interface). En navigateur, l'interface ne permet de modifier que les deux lignes
  ensemble ; le refus portait sur le lot entier de 2 opérations.
- Coût : chaque instantané lit désormais toute la table `serverVersions` (une entrée par ligne
  synchronisée). Effet sur de gros volumes **non mesuré**.
- Ligne sans version connue à l'ouverture (écriture locale pas encore confirmée) : aucune version
  de référence, retour au comportement V4.3 (version du cache). **Déduction, non testée.**
- Autres points d'entrée du formulaire d'opération (tableau de bord, détail d'un compte) : même
  composant, donc même protection. **Déduction, non testée.**
- Comportement antérieur, hors T5 et identique en mode local : à l'enregistrement d'un virement,
  la ligne d'arrivée est reconstruite à partir de la saisie. Un champ propre à cette ligne (sa
  note), que le formulaire n'affiche pas, est réécrit lors d'un enregistrement **volontaire**
  fait après réouverture.

Réserves toujours ouvertes :
- T5 : corrigé, qualifié en local puis sur NEXORA-DEV (réserves ci-dessous) ;
- P61 (traductions) ;
- P63 (non reproduit ; durcissement facultatif à décider) ;
- P56, P53 ;
- P8 (propriété assumée) ;
- P40 (atténué) ;
- P58, P38, P41, P45, P46, P48, P49.

### Qualification DEV de T5 — vrai serveur, vrai navigateur (05/12/2026)

But : vérifier sur NEXORA-DEV, avec deux contextes indépendants, que la correction T5 (commit
`af67edd`) empêche l'écrasement silencieux. Aucune modification de code, de schéma, de migration,
de fonction SQL, de RLS ou d'Auth. Aucun accès à PROD.

**Client de recette.**
- Construit hors dépôt depuis un `git archive` de `af67eddb8347ab9105fb284b8de7d2f1730e1340`
  (330 fichiers, identiques à l'arbre du commit) ; aucune modification non commitée.
- Construction DEV reproductible (deux constructions identiques, empreinte `4f2353205b7dd673`) ;
  clé anonyme identique à celle de P62 (vérifiée sans affichage).

**Garde-fous** (repris de P57 et P62, appliqués par le navigateur de test avant tout envoi).
- Seules l'application locale et l'API DEV sont joignables ; au plus 2 connexions par mot de
  passe ; un seul compte de test existant (S2), ouvert dans deux contextes Chromium (A et B).
- `apply_changeset` : au plus 60 lots, uniquement le compte de test, uniquement 8 tables (comptes,
  catégories, opérations, budgets, objectifs, récurrences, dettes, actifs), uniquement des lignes
  de la campagne (marque unique `T5DEV-<6 hex>`). B ne crée jamais rien.
- `resolve_changeset`, `DELETE` REST et toute autre écriture : bloqués ; un blocage arrête la
  campagne, le nettoyage logique est tenté dans tous les cas.
- Relevés SQL en `READ ONLY` uniquement (transaction annulée), lanceur refusant tout autre script.

**Répétition locale** (pile Supabase locale, vraies fonctions SQL, comptes fictifs, mêmes deux
contextes) : essais 1 et 2 arrêtés proprement sur des sélecteurs d'interface (corrigés dans le
script de test, aucune requête bloquée) ; essais 3 et 4 complets, 61 PASS / 0 FAIL chacun, 52 lots,
13 / 13 lignes supprimées logiquement ; lignes locales préexistantes, schéma et sessions inchangés.

**Campagne DEV** (05/12/2026, 22:25 à 22:27 UTC, marque `T5DEV-e1afb1`) : **61 PASS / 0 FAIL**,
52 lots (A : 33 HTTP 200 ; B : 9 HTTP 200 et 10 HTTP 409), 2 connexions, 0 requête bloquée,
2 déconnexions.

| Scénario | Résultat sur DEV |
|---|---|
| T5-A : compte, description changée sur A, nom changé sur B | A : 200 (v1 → v2). B, formulaire ouvert pendant la synchronisation : **409** (attendue 1) ; serveur v2, description de A, nom inchangé ; message, formulaire fermé ; rouvert avec la valeur de A → 200 (attendue 2), v3 avec les deux changements |
| T5-B1 : opération supprimée par A, B non synchronisé | A : 200 (supprimée, v2). B : **409** (attendue 1) ; serveur toujours supprimé, v2, montant inchangé : **aucune réactivation** ; message, formulaire fermé, opération retirée du cache de B |
| T5-B2 : opération supprimée par A, B synchronisé | « Opération introuvable », aucun bouton d'enregistrement, **0 lot** envoyé par B |
| T5-C : virement (2 lignes), libellé changé sur A, montant sur B | **409** sur le lot de 2 opérations (attendue 1 / 1) ; les 2 lignes restent en v2, libellé de A, montant inchangé : **aucune écriture partielle** ; rouvert → 200, v3 / v3 |
| T5-D : opération, dette, objectif, récurrence, actif, catégorie, budget du mois affiché | même déroulé que T5-A pour chacun : 200 pour A, **409** pour B (attendue = version d'ouverture), valeur de A conservée, champ de B inchangé, message et fermeture, puis 200 après réouverture avec les deux changements |
| T5-E : non-régression | 12 créations par l'interface, toutes 200 ; aucune création par B ; aucun écrasement ; intégrité ci-dessous |

**Vérification serveur** (SQL `READ ONLY`, avant / après).
- Schéma (politiques, RLS, droits, fonctions, 9 migrations) : identique.
- Données hors campagne : 230 lignes, empreinte `fb6c2b54…` **inchangée** ; empreintes des
  8 comptes inchangées (S2 `5e9582f79c7e96fb`).
- Sessions : identiques (8 utilisateurs, 6 sessions, `327d8606…`) ; S2 revenu à 0 session ; seule
  sa date de dernière connexion a changé.
- Lots de S2 : 37 → 79 (+42 appliqués = 52 envoyés − 10 refusés) : les lots refusés ne laissent
  aucune trace côté serveur.

**Données résiduelles sur DEV** (compte S2, marque `T5DEV-e1afb1`) : 13 lignes, **toutes supprimées
logiquement** (2 comptes, 1 catégorie, 1 dette, 1 objectif, 1 récurrence, 1 actif, 1 budget de
décembre 2026, 5 opérations dont les 2 lignes du virement) ; aucune échéance, évaluation ni
remboursement créé ; aucun effacement physique. Elles sont exclues des empreintes de référence
par le préfixe `T5DEV-`.

Scripts et preuves hors dépôt, dans `/workspaces/nexora-n2/t5dev/` (manifeste `SHA256SUMS` de
207 fichiers, `d458a5f0…`). Aucun identifiant, jeton ni adresse dans les résultats.

**Limites et réserves maintenues.**
- Chromium seulement ; un seul compte, deux contextes du même navigateur de test.
- Budgets : seul le mois affiché est protégé et testé ; les budgets des mois suivants ne sont
  **pas** couverts.
- Coût de la lecture de `serverVersions` à chaque instantané : non mesuré sur gros volumes.
- Échec d'affichage de l'essai local 1 (qualification locale du 05/12) : non reproduit, cause non
  vérifiée.
- Note de la ligne d'arrivée d'un virement réécrite lors d'un enregistrement volontaire :
  comportement antérieur, inchangé.
- Ligne sans version connue à l'ouverture et autres points d'entrée du formulaire d'opération :
  déductions, non testées sur DEV.

## Plan directeur V1 — V4.4 : fonctionnement hors ligne, développement et qualification locale (06/12/2026)

Périmètre (ligne V4.4 du plan directeur V1, D4 ; décisions V4.0 A1, A1-a, A1-b, A1-c' = C0, A1-d,
R5) : lecture depuis le cache, écritures refusées avec un message clair, lot en attente résolu au
retour du réseau, indicateur d'état. Développement et qualification **en local uniquement** (tests
applicatifs, Chromium réel sur la pile Supabase locale) : aucun accès à DEV ni à PROD ; aucune
migration ; aucune modification du schéma, d'Auth, de la RLS ni des fonctions SQL ; décisions V4.0
et plan directeur inchangés. V4.5 non commencée.

### Architecture

| Élément | Contenu | Fichiers |
|---|---|---|
| Décision d'accès hors ligne (A1, A1-a, A1-b) | Accordé seulement si : session présente dans le stockage du SDK **au format de la version figée 2.119.0** (jetons non vides, `expires_at` numérique, `user.id` UUID ; tout autre format → refus) ; enregistrement d'accès du **même** utilisateur ; dernière vérification réussie (`getUser` **puis** chargement complet) datant de **7 jours au plus** ; dates valides, non futures ; recul d'horloge ≤ **5 min** (date la plus avancée vue, mémorisée) ; cache présent, au schéma attendu, avec **marqueur de chargement complet** du même utilisateur. Le contrôle du cache ouvre IndexedDB sans version et annule toute création : une base absente n'est jamais créée. L'enregistrement ne contient **aucun jeton** : version, utilisateur, deux dates | `src/data/cloud/offlineAccess.ts` |
| Marqueur de chargement complet | Écrit dans **la même transaction** que le chargement complet (`syncState`, clé `load` : utilisateur, date, curseur) ; aucun changement de schéma IndexedDB | `src/data/cloud/CloudCacheDB.ts`, `src/data/cloud/CloudLoader.ts`, `src/data/cloud/CloudSync.ts` (typage) |
| Clé de session du SDK | Calculée pour 2.119.0 (`sb-<hôte>-auth-token`) **et** comparée à celle du client réel au démarrage ; divergence → aucun mode hors ligne | `src/features/auth/CloudApp.tsx` (`offlinePortFor`) |
| État de session `offline` | Vérification impossible **pour cause de réseau ou de délai** (jamais pour une session refusée) → décision d'accès ; accordé → `offline` (consultation seule), refusé → écran d'erreur (`auth.err.offlineRefused`, ou message réseau si aucun enregistrement). Jeton d'accès expiré hors ligne (SDK : `INITIAL_SESSION` sans session mais session conservée) → même décision. Retour du réseau (`online`), renouvellement du jeton ou « Réessayer » → vérification complète. Session terminée pendant cette vérification (révoquée pendant la coupure, SIGNED_OUT du SDK) → cache et enregistrement de l'utilisateur hors ligne supprimés, message « session expirée » (correction de la qualification finale) | `src/features/auth/useCloudSession.ts` |
| Démarrage après le délai d'initialisation | Hors ligne avec un jeton d'accès expiré (dernier renouvellement > 1 h), le SDK 2.119.0 réessaie le renouvellement pendant ~25 s (limite interne de 30 s) ; quand **la même** initialisation se termine, `CloudBoot` poursuit le démarrage **sans clic** (routeur toujours monté **après** la fin de l'initialisation : ordre V3.7 inchangé ; aucune initialisation relancée). **Assainissement :** navigateur hors ligne (`navigator.onLine` faux) → l'écran d'attente « Vérification de la session… » reste affiché jusqu'à **45 s** (`OFFLINE_BOOT_TIMEOUT_MS`) au lieu de l'écran trompeur « le service ne répond pas » à 15 s ; en ligne, délai de 15 s inchangé | `src/features/auth/CloudApp.tsx` (`CloudBoot`) |
| Démarrage hors ligne immédiat (06/12/2026) | Le démarrage n'attend plus l'initialisation du SDK quand **les trois** conditions sont réunies : adresse **déjà propre** (`isPristineHref` : aucun retour de lien et nettoyage V3.7 sans effet — revue du 06/12/2026), session du SDK stockée, absence de réseau **constatée**. Constat : navigateur hors ligne (`navigator.onLine` faux) → immédiat ; sinon, si l'initialisation dure plus de 1,5 s, une requête de joignabilité `GET <service>/auth/v1/health` **sans en-tête, jeton ni cookie** (`no-cors`, `credentials: 'omit'`) : échec réseau → injoignable ; toute réponse → joignable ; délai (3 s) → rien de conclu, attente du SDK comme avant. Constat fait → `CloudBoot` monte routeur et barrière, qui prend **la même décision d'accès hors ligne** (`offline.evaluate`, mêmes règles A1) : accordé → espace hors ligne (consultation seule, aucun `HttpTransport`), refusé → écran de refus. Le SDK poursuit son initialisation en arrière-plan, inchangé ; sa fin ne remonte rien. Une vérification aboutie (`getUser`) l'emporte toujours ; un renouvellement réussi (`TOKEN_REFRESHED`) ou le retour du réseau (`online`) relance la vérification complète (ordre D). La session initiale du **même** utilisateur lue dans le stockage n'est pas une preuve de retour du réseau (ignorée) ; celle d'un autre utilisateur → vérification complète. Déconnexion hors ligne : attente bornée à 45 s (le SDK ne l'exécute qu'après son initialisation) | `src/data/cloud/networkCheck.ts`, `CloudApp.tsx` (`CloudBoot`, `CloudGate`), `src/features/auth/useCloudSession.ts`, `src/data/cloud/auth.ts` (`OFFLINE_BOOT_TIMEOUT_MS`) |
| Coquille hors ligne (A, assainissement) | Service worker produit **au build Cloud seulement** (`VITE_DATA_BACKEND=supabase` ; le build local de la production Netlify n'en contient aucun), enregistré par `CloudApp` en production seulement. Navigation : **réseau d'abord**, coquille en cache si le réseau échoue ; fichiers du build (liste et empreinte calculées au build) : cache d'abord ; **même origine, GET seulement** : aucune requête vers l'API interceptée ni mise en cache, aucune donnée d'utilisateur dans ce cache. Aucun `skipWaiting` ; à l'activation, seuls les anciens caches `nexora-shell-*` sont supprimés. Échec d'enregistrement : sans autre conséquence que l'absence de démarrage à froid hors ligne | `src/data/cloud/appShellWorker.ts`, `vite.config.ts`, `CloudApp.tsx` |
| Espace hors ligne de démarrage | `openOfflineWorkspace` : cache + lecteur d'instantané + règles de **lecture** communes ; toute autre méthode → `CloudOfflineError` avant toute lecture ou écriture. N'importe **ni** `CloudRepository`, **ni** `HttpTransport`, ni `CloudStorage`, ni `CloudSync`, ni la source HTTP, ni le SDK | `src/data/cloud/offlineWorkspace.ts`, `OfflineWorkspaceView` dans `CloudApp.tsx` |
| Transport paresseux | `HttpTransport` créé par une **fabrique**, à l'ouverture d'un espace **en ligne** seulement | `cloudWorkspace.ts`, `CloudApp.tsx` |
| Perte du réseau en session | Phase de connectivité `online` / `offline` / `reconnecting` : hors de `online`, toute méthode non lecture est refusée (`CloudOfflineError`) **avant** le dépôt (aucun appel, aucune écriture locale, aucune file) ; synchronisation suspendue. Écriture d'issue inconnue (réponse perdue, service injoignable), que le navigateur se déclare en ligne **ou non** → phase `offline` (consultation seule) ; navigateur en ligne → reconnexion complète immédiate (ordre D ci-dessous), sinon au retour du réseau (correction R5 du 06/12/2026, voir « Revue finale ») | `src/data/cloud/cloudWorkspace.ts` (`refuseWhenOffline`, `createConnectivity`), `src/data/cloud/CloudSync.ts` (`setPaused`, déclencheur `online` délégué) |
| Reconnexion (ordre D) | 1-2. `getUser` + identité (`verifySessionUser` ; refusée → déconnexion locale) ; 3. chargement complet (même cycle qu'au démarrage, dans la file des opérations) ; enregistrement d'accès renouvelé ; 4. récupération incrémentale ; 5. lot à l'issue inconnue résolu (R5) ; **ensuite seulement** écritures acceptées. Une seule reconnexion à la fois ; tout échec laisse l'espace en consultation seule. Retour après démarrage hors ligne : vérification, chargement complet, puis récupération immédiate à l'ouverture de l'espace en ligne | `cloudWorkspace.ts`, `src/data/cloud/auth.ts`, `CloudApp.tsx` |
| R5 | Le lot reste **en mémoire** (`CloudStorage`) ; jamais renvoyé : seule sa résolution (`resolve_changeset`) est demandée, par un symbole du dépôt (`RESOLVE_UNCONFIRMED`, aucune méthode métier ajoutée), dans la même file ; issue `none` / `applied` / `abandoned` ; application au cache gardée par la version la plus haute (aucune double application) | `src/data/cloud/CloudRepository.ts`, `src/data/cloud/CloudStorage.ts` |
| Déconnexion hors ligne (C0) | Le SDK supprime la session locale **avant** la tentative de révocation (vérifié dans le code 2.119.0). Si la révocation échoue faute de réseau **et** que plus aucune session n'est présente dans le stockage → déconnexion réussie, message exact « Déconnecté de cet appareil ; révocation sur le serveur impossible hors ligne. » ; enregistrement et cache supprimés ; aucun jeton conservé, aucune nouvelle tentative. Session encore présente ou refus non réseau → échec signalé | `useCloudSession.ts`, `CloudApp.tsx` |
| Persistance (A1-d) | `navigator.storage.persist()` demandé une fois par page après le premier chargement réussi (et à l'ouverture hors ligne) ; refus ou API absente → information masquable, cache utilisable tant qu'il existe | `src/data/cloud/storagePersistence.ts`, `src/features/auth/CloudStatus.tsx` |
| Indicateurs et messages | Bandeau : « non vérifié depuis le … », hors ligne, reconnexion, service injoignable, mise à jour échouée, « Réessayer » ; écriture refusée → `cloud.offline.write` (toast, y compris pour une écriture non traitée par l'écran) ; 10 clés dans les 24 langues (traductions non relues par des locuteurs natifs) | `CloudStatus.tsx`, `src/components/ui/Toast.tsx`, `src/i18n/locales/*.ts` |
| Écritures d'un clic (assainissement) | Les sept écritures Cloud qui ne traitaient pas l'échec affichent le message traduit habituel (`errorMessage` : `cloud.offline.write`, `cloud.write.unconfirmed`, …) : langue, réactivation de catégorie, suppression de taux, suppression d'évaluation, trois actions de notification. Aucun réessai, aucune file ; en ligne, comportement inchangé. Langue : en cas d'échec, l'interface **ne change pas** de langue (`LanguageSelect` n'applique la langue qu'après l'enregistrement) | `src/pages/Settings.tsx`, `src/pages/NetWorth.tsx`, `src/components/layout/AppShell.tsx`, `src/components/ui/LanguageSelect.tsx` |

Exceptions aux décisions antérieures, conformes à V4.0 : accès sans vérification serveur
(consultation seule, A1) ; lecture du stockage interne du SDK (A1-b) ; le cache n'est plus supprimé
lors d'une coupure (il ne l'était déjà pas, D-3) mais l'est toujours à la fin de session.

### Tests applicatifs

`npm run check` après la revue ciblée V3.7 : **75 fichiers, 2 079 / 2 079 tests**, typage et build
réussis (`CloudBoot.test.ts` 22 → 28, `CloudApp.test.ts` +2 ; module Cloud 314,31 kB, 85,89 kB
compressé ; build local sans `sw.js`).
`npm run check` après le démarrage hors ligne immédiat : **75 fichiers, 2 071 / 2 071 tests**, typage
et build réussis (+1 fichier `networkCheck.test.ts` (4) ; `CloudBoot.test.ts` 18 → 22 ; `CloudOffline.test.ts`
38 → 44 ; `CloudApp.test.ts` +2 ; détail dans « Démarrage hors ligne immédiat »).
`npm run check` après l'assainissement des réserves : **74 fichiers, 2 055 / 2 055 tests**, typage et
build réussis (+1 fichier `appShellWorker.test.ts` (5), `CloudOffline.test.ts` 28 → 38,
`CloudBoot.test.ts` +2 ; détail dans « Assainissement des réserves »). Avant l'assainissement, après
la correction R5 : **73 fichiers, 2 038 / 2 038 tests**, typage et build réussis (T5 : 67 fichiers,
1 923 tests ; +6 fichiers, +115 tests, dont 4 du correctif « Mode confidentialité », 4 du
correctif « Thème » et 4 de la correction R5 ; un test existant adapté au marqueur : `CloudLoader.test.ts`,
deux ajouts dans `syncState`, même transaction). Suites V4.1, V4.2, V4.3 et T5 comprises, inchangées
et réussies.

**Effectifs finaux des fichiers de tests V4.4** (code final, `check-revue-v37.txt`) :

| Fichier | Tests | Statut Git |
|---|---|---|
| `src/data/cloud/offlineAccess.test.ts` | 48 | nouveau |
| `src/data/cloud/cloudConnectivity.test.ts` | 17 | nouveau |
| `src/data/cloud/offlineWorkspace.test.ts` | 11 | nouveau |
| `src/data/cloud/appShellWorker.test.ts` | 5 | nouveau |
| `src/data/cloud/storagePersistence.test.ts` | 5 | nouveau |
| `src/data/cloud/networkCheck.test.ts` | 4 | nouveau |
| `src/features/auth/CloudOffline.test.ts` | 45 (44 avant la qualification finale) | nouveau |
| `src/features/auth/CloudOfflineWiring.test.ts` | 5 | nouveau |
| `src/features/auth/CloudBoot.test.ts` | 28 | modifié |
| `src/features/auth/CloudApp.test.ts` | 25 | modifié |
| `src/data/cloud/CloudLoader.test.ts` | 23 | modifié (marqueur) |

Les effectifs cités dans la liste ci-dessous (par exemple `CloudOffline.test.ts` (28)) sont ceux
de la date de la correction R5 ; les ajouts ultérieurs sont détaillés dans chaque sous-section.
- `offlineAccess.test.ts` (48) : A1-b avec le **vrai SDK** (versions installées et déclarées 2.119.0,
  clé de stockage du client réel, session écrite par `setSession`, supprimée par la déconnexion locale
  **même quand la révocation échoue faute de réseau**) ; 11 formats incompatibles ; matrice des dates
  (bornes 7 j et 5 min incluses) ; enregistrement ; cache (absent et non créé, marqueur absent,
  d'un autre utilisateur, date ou curseur invalides, autre schéma, fabrique défaillante) ; décision
  complète ;
- `storagePersistence.test.ts` (5) ; `offlineWorkspace.test.ts` (11 : graphe des imports, lectures,
  toutes les méthodes d'écriture refusées, cache inchangé) ;
- `cloudConnectivity.test.ts` (17) : garde hors ligne, ordre exact de la reconnexion, arrêts à chaque
  étape en échec, concurrence, fermeture ; R5 appliqué (une seule application serveur, jamais
  renvoyé), abandonné, résolution impossible puis réussie ; comportement V4.3 inchangé sans
  connectivité ; **+4 (correction R5, navigateur toujours « en ligne »)** : lot appliqué → consultation
  seule, reconnexion automatique `verify` → `load` → `pull` → **puis** `resolve`, une seule
  application ; lot perdu → « abandonné » après vérification ; session refusée → aucune résolution,
  aucune écriture, lot jamais renvoyé ; service injoignable → consultation seule, rien résolu, puis
  appliqué une seule fois. Ces 4 tests échouent sur le code d'avant la correction (4 / 4) ;
- `CloudOffline.test.ts` (28, interface réelle, vrai SDK, serveur simulé ; dont 4 pour le correctif
  « Mode confidentialité » et 4 pour le correctif « Thème », voir ci-dessous) et
  `CloudOfflineWiring.test.ts` (5, câblage de **production**, constructeurs de `HttpTransport` et
  `CloudRepository` instrumentés : 0 / 0 hors ligne, 1 / 1 au retour) ;
- `CloudBoot.test.ts` (+1) : initialisation terminée après le délai → démarrage poursuivi sans clic,
  routeur monté après la fin, une seule initialisation ;
- **mutations** : 18 mutations des contrôles (fenêtre, horloge, date future, utilisateur, marqueur,
  écritures hors ligne, import interdit, garde, vérification de session, ordre R5, récupération,
  renvoi du lot, enregistrement non supprimé, C0 ×2, transport immédiat, clé du SDK, refus → accès),
  plus 1 sur `CloudBoot` (fin tardive de l'initialisation ignorée), 1 sur le bouton « Mode
  confidentialité » et 1 sur le bouton « Thème » (échec non traité) : **21 / 21 détectées** (code
  de la correction R5, non rejouées depuis). Mutations ultérieures : assainissement 1, démarrage
  hors ligne immédiat 5, revue V3.7 2 ; total **29 mutations, toutes détectées** (voir
  « Consolidation finale »).

### Qualification en navigateur réel

Chromium (Playwright 1.65.1), pile Supabase **locale** (`supabase start`), application construite
pour cette pile ; un compte **fictif créé sur la pile locale uniquement**. La coquille de
l'application est servie depuis le disque (interception), la coupure réseau est réelle
(`setOffline` + abandon des requêtes vers l'API) ; options Chromium désactivant les contrôles
« réseau privé » (artefact du banc : coquille interceptée, API sur 127.0.0.1). IndexedDB, stockage et
SDK réels. Chaque campagne qualifie **le build sur lequel elle a été exécutée**, pas le code final :
la chronologie complète figure dans « Consolidation finale » (fin de section). Le tableau ci-dessous
reprend la campagne du code après la correction R5 (`run8`, build identique octet pour octet à
celui qualifié dans la copie isolée) : **64 PASS / 0 FAIL**, dont « aucune erreur JavaScript non
interceptée dans la page » ; section R5 remplacée par les scénarios A à D (voir « Correction R5 »).
Exécutions précédentes : 40 PASS / 1 FAIL avant le correctif « Mode confidentialité », 43 / 0 après,
47 / 0 après le correctif « Thème » ; version candidate R5 dans la copie isolée : 64 / 0 à deux
reprises. Campagnes ultérieures (`run9` à `run13`) : voir l'assainissement et le démarrage hors
ligne immédiat. **Aucune campagne navigateur n'a été exécutée sur le code final** (après la revue
ciblée V3.7). *Mise à jour : qualification navigateur du code final faite ensuite (`run17` à
`run21`, build `CloudApp-B69f0210.js`), voir « Qualification navigateur finale ».*

| Item | Résultat navigateur |
|---|---|
| 1, 7 | Démarrage hors ligne : consultation seule, bandeau « non vérifié depuis », données lues dans IndexedDB ; seule requête tentée : `GET /auth/v1/user` (aucune requête de données) |
| 1 bis | Jeton d'accès expiré (+2 h) : accès accordé, **après ~26 s** (avant l'assainissement : écran d'attente 15 s, puis « le service ne répond pas » jusqu'à la fin de l'initialisation du SDK, puis espace hors ligne sans clic ; après : 25,7 s, écran d'attente maintenu — l'absence de l'écran d'erreur est vérifiée par `CloudBoot.test.ts`, le banc navigateur ne la contrôle pas ; **après le démarrage hors ligne immédiat : 0,3 s**) |
| 2 | Horloge +8 jours : refus (~26 s, même cause ; **après le démarrage hors ligne immédiat : 0,3 s**) |
| 3, 4, 4 bis, 5 (×2), 6 (×3) | Autre utilisateur, marqueur absent, aucun enregistrement, cache supprimé (et **non recréé**), session du SDK incompatible, date future, recul de 10 min, date invalide : refus en **0,3 s** |
| 8, 9 | Écriture refusée avec message ; cache IndexedDB et serveur inchangés ; aucune requête d'écriture ni de récupération |
| 10 | Ordre au retour : `getUser`, puis chargement complet, puis récupération incrémentale ; enregistrement renouvelé |
| En session | Perte du réseau → bandeau « consultation seule », écriture refusée, aucun lot envoyé |
| 11, 12 | Navigateur « en ligne » : dans la fenêtre de reconnexion qui résout le lot, `getUser` → `pull` → lectures (18 / 18 tables) → `pull` → `resolve`, un seul `resolve`, un seul lot. A (appliqué, réponse perdue) : version +1 une seule fois, rejeu → « replayed » ; B (perdu avant le serveur) : « abandonné », rejeu refusé (409) ; C (session révoquée) : déconnexion locale, aucun chargement ni `resolve` ; D (service injoignable puis retour) : résolu une seule fois. Écritures refusées pendant la reconnexion ; reconnexion ultérieure sans lot : ni `resolve` ni envoi ; cache = serveur |
| 13 | Déconnexion hors ligne immédiate, message exact ; session du SDK, enregistrement et cache supprimés ; une seule tentative de révocation, aucune après le retour du réseau ; session serveur toujours active (limite C0) ; nouveau démarrage hors ligne impossible |
| 14 | Chromium réel : `persisted()` = false → information affichée ; API forcée : refus → information masquable, application utilisable ; accord → aucune information |

**Correctif autorisé — bouton « Mode confidentialité » (défaut antérieur à V4.4).** Cause : le
bouton de la barre supérieure (`AppShell.tsx`, `TopBar`) appelait `repo.updateSettings(...)` sans
traiter le rejet de la promesse. Hors ligne, le refus (`CloudOfflineError`) n'était signalé que par
le filet global `OfflineWriteNotifier` (rejet non géré du navigateur) ; une écriture à l'issue
inconnue (scénarios R5) produisait une erreur JavaScript non interceptée, sans message. Correction :
le bouton intercepte l'échec et affiche le message traduit habituel (`errorMessage` :
`cloud.offline.write` hors ligne, `cloud.write.unconfirmed` pour une issue inconnue) ; rien n'est
réessayé ni mis en file ; en ligne, comportement inchangé. Le filet global est conservé. Tests
(`CloudOffline.test.ts`, +4) : démarrage hors ligne et perte du réseau en session (message, mode
inchangé, aucun lot, cache inchangé), issue inconnue (message « non confirmée »), en ligne (mode
basculé, un seul lot, aucun message d'erreur) ; chacun vérifie l'absence de rejet non intercepté.
Mutation (correctif retiré) : 3 tests en échec, le test en ligne réussit. Navigateur : R5-a et R5-b →
message « non confirmée », 0 erreur JavaScript. Non traité (hors du périmètre autorisé) : le bouton
voisin « Thème » avait la même construction (traité par le correctif suivant).

**Correctif autorisé — bouton « Thème » (même défaut).** Cause identique : `repo.updateSettings`
appelé sans traiter le rejet ; une issue inconnue (R5) produisait une erreur JavaScript non
interceptée, sans message ; les refus hors ligne n'étaient signalés que par le filet global.
Correction (`AppShell.tsx`, `TopBar`, sans autre changement) : même traitement que le bouton « Mode
confidentialité » (`errorMessage` + message d'erreur existant) ; aucun réessai, aucune file, aucun
mécanisme ajouté ; en ligne, comportement inchangé. Tests (`CloudOffline.test.ts`, +4) : démarrage
hors ligne (message unique, thème inchangé dans le cache, aucune requête), perte du réseau en
session (message, aucun lot, thème serveur inchangé), issue inconnue (message « non confirmée »), en
ligne (thème basculé côté serveur, un seul lot, aucun message d'erreur) ; absence de rejet non
intercepté vérifiée dans chacun. Mutation (correctif du seul bouton « Thème » retiré) : les 3 tests
d'erreur « Thème » échouent ; les tests « Mode confidentialité » et le test en ligne réussissent.
Navigateur (4 contrôles) : en ligne, thème basculé côté serveur (`dark` → `light`), un lot, aucune
alerte ; hors ligne en session, message « consultation seule », aucun lot, serveur inchangé ; issue
inconnue (réponse perdue), message « non confirmée », 0 erreur JavaScript ; au retour, lot résolu,
appliqué une seule fois (version +1), jamais renvoyé. Le bouton « Thème » est masqué sous 640 px
(inchangé) : la vérification navigateur est faite en largeur de bureau.

**Qualification après l'assainissement des réserves (06/12/2026, pile locale, Chromium).**
1. Campagne complète rejouée sur le nouveau build : **64 PASS / 0 FAIL** (items 1 bis 25,7 s et 2
   25,8 s : durées inchangées, voir « Assainissement des réserves »). Le banc bloque désormais les
   service workers (`serviceWorkers: 'block'`) : sa coquille reste servie par interception, comme
   avant.
2. **Démarrage à froid réel** (nouveau banc, `v44-demarrage-froid.cjs`) : coquille servie par un
   **vrai serveur HTTP** (en-têtes de cache de `netlify.toml`), sans interception ; un compte fictif
   créé sur la pile **locale**. Résultat : **10 PASS / 0 FAIL**.
   - En ligne : service worker actif (portée « / ») ; cache de coquille de 84 fichiers, tous de la
     même origine, aucune URL de l'API.
   - Coupure réelle : **serveur arrêté et navigateur hors ligne**. L'application est chargée depuis
     la coquille en 0,3 s, en consultation seule (« non vérifié depuis »), avec les données lues dans
     IndexedDB. L'écriture est refusée avec message ; seule requête tentée : `GET /auth/v1/user`.
   - Retour du réseau : reconnexion, puis navigation servie **par le serveur** (réseau d'abord,
     compteur côté serveur).
   - Aucune erreur JavaScript non interceptée.

Défauts du banc corrigés pendant la qualification : l'horloge simulée de Playwright s'applique à tout
le contexte (elle est remise à l'heure réelle après chaque cas) ; attente du rendu de l'espace
(module chargé à la demande). Défaut **produit** révélé et corrigé : sans la poursuite du démarrage
après le délai, un démarrage hors ligne avec jeton expiré restait bloqué sur l'écran d'erreur.

### Limites et réserves

État **après l'assainissement des réserves** du 06/12/2026 ; le classement complet (corrigé,
transféré, limite acceptée, ouvert) figure dans « Assainissement des réserves » ci-dessous.

- ~~Aucun service worker ni cache HTTP de l'application~~ — **corrigé** par l'assainissement
  (coquille hors ligne des builds Cloud ; démarrage à froid sans réseau qualifié dans Chromium).
  Constat d'origine : un démarrage à froid d'un vrai navigateur sans réseau ne pouvait pas charger
  l'application elle-même ; le mode hors ligne ne servait que si la coquille était disponible.
- Jeton de rafraîchissement déjà copié : une déconnexion hors ligne ne révoque pas la session côté
  serveur ; un jeton copié auparavant reste utilisable jusqu'à son expiration (C0, limite acceptée).
- Horloge locale : contrôle de cohérence, **pas** une barrière de sécurité (un recul progressif ou
  une modification des deux dates n'est pas détectable localement).
- Cache IndexedDB en clair ; Safari peut évincer le stockage après 7 jours sans visite (persistance
  non garantie) : la consultation hors ligne est alors refusée proprement.
- Hors ligne, le SDK peut tenter des renouvellements de jeton (appels Auth, pas de données).
- ~~Démarrage hors ligne lent avec un jeton d'accès expiré (~26 s)~~ — **corrigé** le 06/12/2026
  (« Démarrage hors ligne immédiat ») : 0,3 s navigateur hors ligne, 1,8 s navigateur « en ligne »
  avec service injoignable (Chromium, pile locale). Reste : une **déconnexion** demandée pendant les
  ~25 s de nouvelles tentatives du SDK attend leur fin (25,3 s mesurées, bornée à 45 s), le SDK
  n'exécutant la déconnexion qu'après son initialisation.
- Pièces jointes, restauration et démo : toujours indisponibles en mode Cloud (V5).
- Traductions des 10 nouveaux messages non relues par des locuteurs natifs (comme P61).
- Taille du module Cloud (chargé à la demande) : 297,95 → 312,04 kB (80,77 → 85,05 kB compressé ;
  correction R5 : +0,01 kB ; assainissement : 312,44 kB, 85,21 kB compressé) ;
  module principal 405,95 → 407,15 kB (+0,34 kB compressé : messages, nom d'erreur, correctifs des
  deux boutons ; assainissement : 407,25 kB, 127,01 kB compressé, build de `npm run check`) ;
  script de la coquille `sw.js` : 4,02 kB, **build Cloud seulement** (absent du build local de
  `npm run check`, vérifié). Le mode local ne charge aucun code hors ligne. **Tailles finales**
  (code final, build de `npm run check`) : module Cloud **314,31 kB** (85,89 kB compressé), module
  principal **407,25 kB** (127,01 kB compressé), aucun `sw.js`.

### Revue finale V4.4 — verdict et réserves consolidées (06/12/2026)

Revue consolidée du diff V4.4 (fichiers suivis et non suivis) : **VALIDÉ SOUS RÉSERVES**, aucune
anomalie bloquante. Contrôles de la revue (**état à la date de la revue, avant la correction R5** ;
après la correction : 2 038 / 2 038 et 64 PASS / 0 FAIL, voir « Correction R5 ») : `npm run check`
2 034 / 2 034 ; reconstruction du code alors actuel **identique octet pour octet** à la version
qualifiée en navigateur (47 PASS / 0 FAIL) ;
aucun changement hors de `src/` et `docs/` (ni migration, ni schéma, ni Auth, ni RLS, ni
dépendance) ; aucun contrôle existant supprimé. V4.4 clôturée sous réserves. *État ultérieur :
l'assainissement a ajouté `vite.config.ts` (production de la coquille hors ligne, builds Cloud
seulement) ; toujours ni migration, ni schéma, ni Auth, ni RLS, ni dépendance.*

**R5 sans passage hors ligne — écart partiel avec D et F, CORRIGÉ (changement autorisé le
06/12/2026, voir « Correction R5 » ci-dessous).** Constat de la revue, avant correction : quand l'issue d'une écriture est inconnue alors que le navigateur reste « en ligne »
(`navigator.onLine` vrai : réponse perdue, coupure courte non signalée), l'espace reste en phase
`online` et le lot est résolu au début de l'écriture suivante par le mécanisme V4.3 conservé
(`CloudStorage.transaction` / `runOperation`), **sans `getUser` préalable** ni chargement complet.
Constaté par test (code inchangé) : journal `commit, resolve, commit` ; lot appliqué → résolu
« appliqué », une seule application ; lot perdu → « abandonné », rien appliqué ; session révoquée
(vérification qui répondrait « refusée ») → résolution ET nouvelle écriture acceptées, la
vérification de session n'étant jamais demandée sur ce chemin. Aucune double application dans tous
les cas : le lot n'est jamais renvoyé ; `apply_changeset` est idempotent par identifiant de lot
(empreinte contrôlée) ; `resolve_changeset` rend « replayed » pour un lot appliqué et marque
définitivement « abandoned » un lot inconnu (un envoi tardif est alors refusé). Côté serveur,
PostgREST accepte un jeton d'accès encore valide après révocation de la session (constat P56). Le
chemin hors ligne → en ligne (événement `offline` puis `online`, ou issue inconnue alors que le
navigateur se déclare hors ligne) respecte, lui, l'ordre D (`getUser` → chargement → récupération →
résolution).

**Correction R5 (autorisée le 06/12/2026, qualifiée d'abord dans une copie isolée).** Changement
unique, `cloudWorkspace.ts` (`onWriteError` de la connectivité) : toute écriture à l'issue inconnue
fait passer l'espace en consultation seule, **que le navigateur se déclare en ligne ou non** ; s'il
est en ligne, la reconnexion complète démarre aussitôt (`getUser` → chargement complet → récupération
incrémentale → résolution du lot), sinon au retour du réseau. Le lot n'est donc plus résolu au début
de l'écriture suivante sans vérification de session. Inchangés : mécanisme serveur V4.3
(`apply_changeset`, `resolve_changeset`), migrations, schéma, Auth, RLS ; lot toujours conservé en
mémoire et jamais renvoyé (F) ; les autres écritures sans traitement d'erreur (tableau ci-dessous)
ne sont pas corrigées. Tests : +4 dans `cloudConnectivity.test.ts` (voir « Tests applicatifs »).
Navigateur (Chromium, pile locale, banc dont l'instrumentation découpe le journal en **fenêtres de
reconnexion** ouvertes chacune par `GET /auth/v1/user`, avec l'identifiant de lot lu dans chaque
requête) : dans la fenêtre qui résout le lot, ordre strict `getUser` → `pull` → lectures des 18
tables → `pull` → `resolve`, un seul `resolve` et un seul lot ; les reconnexions ultérieures sans
lot en attente (coupure puis retour) rechargent sans résolution ni envoi. Scénarios : A — lot
appliqué, réponse perdue (version +1 une seule fois ; rejeu explicite → « replayed ») ; B — lot non
appliqué (« abandonné » ; rejeu explicite refusé, 409 `changeset_abandoned`) ; C — session révoquée
pendant l'attente de `getUser` (déconnexion locale, **aucun** chargement, pull ni `resolve` ; après
reconnexion de l'utilisateur, rien rejoué ; constat P56 : PostgREST acceptait encore le jeton
révoqué) ; D — service injoignable avec navigateur « en ligne » (bandeau « Service injoignable »,
« Réessayer » en échec propre, puis résolution au retour du réseau, une seule application). Toute
écriture tentée pendant la reconnexion (avant la vérification, pendant la résolution) ou pendant
l'indisponibilité est refusée, sans lot envoyé, serveur et cache inchangés ; l'écriture suivant les
résolutions n'envoie qu'un **nouveau** lot. Limites du banc : Chromium seulement ; pannes simulées
par interception (pas de vraie coupure TCP/DNS) ; `navigator.onLine` piloté par le banc ; blocages
de `getUser` et `resolve` de quelques secondes (dépassement du délai de 15 s couvert par les tests
unitaires seulement) ; révocation par `logout` global sur la pile **locale** ; rejeux faits hors
application (preuve de l'idempotence serveur) ; un compte fictif local par campagne.

**Autres écritures sans traitement explicite des erreurs : huit appels (défauts connus, antérieurs
à V4.4, non corrigés, à traiter dans une mission distincte).** *État ultérieur : sept corrigés par
l'assainissement des réserves ; `removeAttachment` transféré à V5.3 (voir « Assainissement des
réserves »). Constat d'origine conservé ci-dessous.* Même construction que les anciens boutons « Mode
confidentialité » et « Thème » : la promesse de `repo.<méthode>(...)` n'est pas traitée. Hors ligne,
le refus reste signalé par le filet global `OfflineWriteNotifier` ; une issue inconnue (ou tout autre
échec) produit une erreur JavaScript non interceptée, sans message :

| Emplacement | Écriture |
|---|---|
| `src/pages/Settings.tsx:205` | `updateSettings` (choix de la langue) |
| `src/pages/Settings.tsx:382` | `updateCategory` (réactivation d'une catégorie) |
| `src/pages/Settings.tsx:467` | `deleteRate` (suppression d'un taux de change) |
| `src/pages/NetWorth.tsx:204` | `deleteValuation` (suppression d'une évaluation) |
| `src/features/transactions/TransactionForm.tsx:468` | `removeAttachment` (retrait d'une pièce jointe ; succès seul traité) |
| `src/components/layout/AppShell.tsx:127, 140, 148` | `setNotificationState` (tout marquer lu, marquer lu, masquer) |

**Navigateurs non qualifiés.** La qualification en navigateur réel a été faite avec **Chromium
seulement** (Playwright 1.65.1). **Firefox et Safari (WebKit) ne sont pas qualifiés** : IndexedDB,
`navigator.storage.persist()`, événements `online` / `offline` et éviction du stockage n'y ont pas été
vérifiés. Le bouton « Thème » étant masqué sous 640 px, sa vérification navigateur a été faite en
largeur de bureau.

**Réserves maintenues — préparation de la clôture (06/12/2026).** *Liste historique, état avant
l'assainissement ; état actuel de chaque réserve : « Assainissement des réserves » ci-dessous.*
Liste exhaustive, établie après la correction R5 ; elle reprend toutes les réserves de la revue finale (aucune retirée, aucune déclarée
résolue) et les classe. **Toutes sont non bloquantes pour la clôture de V4.4** ; aucune n'est levée.
1. **R9 du cadrage V4.0 — parcours V3.7 non relancé sur NEXORA-DEV** alors que V4.4 modifie
   `CloudApp` et `useCloudSession`. Volet local satisfait (`CloudBoot.test.ts` et tests V3 réussis).
   **Arbitrage du 06/12/2026 : report accepté** à une qualification ultérieure ; aucun accès à DEV
   ni test sur DEV en V4.4. Réserve **non résolue**, non bloquante pour la clôture.
2. **Service worker absent** : un démarrage à froid d'un vrai navigateur sans réseau ne peut pas
   charger l'application (voir « Limites et réserves ») ; l'ajouter sort du périmètre V4.4 (évolution
   à arbitrer).
3. **Démarrage hors ligne avec jeton d'accès expiré** : ~26 s, dont ~10 s d'écran « le service ne
   répond pas » (nouvelles tentatives du SDK pendant `initialize()`) ; le raccourcir toucherait l'ordre
   de démarrage V3.7 (évolution à arbitrer).
4. **Firefox et Safari (WebKit) non qualifiés** : qualification navigateur faite avec Chromium seul.
5. **Huit écritures sans traitement explicite des erreurs** (tableau ci-dessus) : défauts connus, à
   traiter dans une mission distincte.
6. **Lot à l'issue inconnue oublié au rechargement de page** (risque R5 du cadrage V4.0, décision F :
   lot en mémoire seulement) : s'il avait été appliqué, le chargement complet le montre ; si
   l'utilisateur ressaisit l'opération avant ce chargement, un **doublon métier** est possible (nouvel
   identifiant de lot). Risque résiduel accepté par le cadrage ; **non testé** en V4.4.
7. **P56** : PostgREST accepte un jeton d'accès révoqué jusqu'à son expiration (constaté de nouveau
   sur la pile locale, scénario C de la correction R5 ; la correction empêche l'application d'en
   profiter pour résoudre un lot).
8. **C0** : un jeton de rafraîchissement déjà copié n'est pas révoqué par une déconnexion hors ligne
   (limite acceptée par la décision C0).
9. **Horloge locale** : contrôle de cohérence, pas une barrière de sécurité.
10. **Stockage** : cache IndexedDB en clair ; persistance non garantie (éviction possible, notamment
    par Safari après 7 jours sans visite) ; la consultation hors ligne est alors refusée proprement.
11. **Renouvellements de jeton** que le SDK peut tenter hors ligne (appels Auth, sans données).
12. **Traductions** des 10 nouveaux messages non relues par des locuteurs natifs.
13. **Pièces jointes, restauration et démo** indisponibles en mode Cloud (V5).
14. **Limites du banc navigateur** : coquille servie depuis le disque ; pannes simulées par
    interception (pas de vraie coupure TCP/DNS) ; `navigator.onLine` piloté par le banc ; blocages de
    `getUser` et `resolve` de quelques secondes ; comptes fictifs sur la pile locale.

### Assainissement des réserves V4.4 (06/12/2026)

Chacune des 14 réserves ci-dessus a été examinée : origine, impact réel, périmètre au regard du plan
directeur V1 (ligne V4.4 : lecture depuis le cache, écritures refusées avec un message clair, lot en
attente résolu au retour du réseau, indicateur d'état ; décisions V4.0 A à F). Travail **local
uniquement** : aucun accès à DEV ni à PROD ; aucune modification de Supabase, du schéma, des
migrations, d'Auth, de la RLS ou des fonctions SQL ; décisions V4.0 et plan directeur inchangés ;
aucun contrôle existant supprimé ; V4.5 non commencée.

**A. Corrigées en V4.4** (relevaient directement du périmètre V4.4).

| Réserve | Origine et impact | Correction | Vérification |
|---|---|---|---|
| 2 — Service worker absent | Décision V4.0 A (démarrage hors ligne) **non tenue** dans un vrai navigateur : sans réseau, l'application elle-même ne se chargeait pas ; le contrôle d'accès hors ligne n'était jamais atteint hors du banc | Coquille hors ligne (voir « Architecture ») : builds **Cloud** seulement, même origine, réseau d'abord pour les navigations, aucune requête d'API interceptée, aucune donnée d'utilisateur dans le cache | `appShellWorker.test.ts` (5) ; démarrage à froid réel, Chromium, serveur arrêté et navigateur hors ligne : **10 / 10** |
| 3 (partie) — Écran « le service ne répond pas » au démarrage hors ligne | Message trompeur pendant ~10 s à chaque démarrage hors ligne avec jeton expiré (cas courant), alors que le démarrage aboutit | Navigateur hors ligne : écran d'attente maintenu jusqu'à 45 s ; en ligne, inchangé (15 s). Ordre V3.7 inchangé, une seule initialisation | `CloudBoot.test.ts` (+2 : aucun écran d'erreur à 16 s et 30 s, routeur monté après la fin de l'initialisation ; initialisation bloquée → écran d'erreur à 46 s) |
| 5 — Écritures sans traitement des erreurs (7 sur 8) | Défaut antérieur à V4.4, mais rendu **atteignable par V4.4** (refus hors ligne, issue inconnue R5) : erreur JavaScript non interceptée, sans message ; la langue changeait même si l'enregistrement échouait | Même traitement que les boutons « Mode confidentialité » et « Thème » (message traduit, aucun réessai, aucune file) | `CloudOffline.test.ts` (+8 : issue inconnue → « non confirmée », une seule application, aucun rejet non intercepté ; langue inchangée ; langue hors ligne en session → message unique, aucun lot). Mutation (les 7 traitements retirés ensemble) : les **8 tests ciblés en échec** (10 en tout, les 2 tests de rechargement R5 aussi) |
| 6 — Lot à l'issue inconnue oublié au rechargement | Risque R5 du cadrage, **non testé** jusque-là. Le comportement relève de la décision F (lot en mémoire seulement) et n'est pas modifié | Aucune modification de code (décision F) : risque désormais **testé** | `CloudOffline.test.ts` (+2) : lot appliqué, réponse perdue, rechargement → données présentes, aucun envoi ni résolution ; lot perdu avant le serveur → rien appliqué, rien renvoyé, l'écriture suivante a un **nouvel** identifiant. Le doublon métier par ressaisie reste le risque résiduel **accepté** par F |

**B. Transférées à une phase ultérieure** (ne relèvent pas de V4.4 ; traçabilité conservée).

| Réserve | Phase | Justification |
|---|---|---|
| 1 — R9 : parcours V3.7 non relancé sur NEXORA-DEV | Prochaine qualification sur NEXORA-DEV, à la clôture de la phase V4 (après V4.5), **sur autorisation d'accès** | Arbitrage du 06/12/2026 (report accepté). **Non résolue** ; volet local satisfait (`CloudBoot.test.ts`, tests V3). Hors du travail local de V4.4 |
| 4 — Firefox et Safari (WebKit) non qualifiés | **V6.3** (tests de bout en bout complets : multi-appareils dont un vrai mobile, hors ligne) | Le plan directeur place la matrice navigateurs et appareils en V6.3 ; V4.4 est qualifiée dans Chromium, comme les phases précédentes |
| 5 (partie) — `removeAttachment` (`TransactionForm.tsx:468`) | **V5.3** (pièces jointes) | Écriture des pièces jointes, **inatteignable en mode Cloud** (écran masqué jusqu'à V5, décision V3.5) ; à traiter avec le branchement des pièces jointes |
| 7 — P56 : jeton d'accès révoqué accepté par PostgREST | Point **P56** du registre (sécurité du compte V4.5, puis qualification de sécurité **V6.2**) | Comportement de Supabase, pas de V4.4 ; la correction R5 empêche déjà l'application d'en profiter pour résoudre un lot |
| 12 — Traductions non relues | Point **P61** du registre (**V6** ; relecture des 24 langues en V6.3) | Même nature que P41, P48, P61 ; aucun défaut fonctionnel |
| 13 — Pièces jointes, restauration, démo indisponibles en Cloud | **V5** (V5.1 restauration, V5.3 pièces jointes) | Désactivation prévue par le plan directeur (V3.5) « jusqu'à V5 » ; ce n'est pas un défaut de V4.4 |
| 14 — Limites du banc (pannes simulées, `navigator.onLine` piloté, comptes fictifs locaux) | **V6.3** (hors ligne sur vrais appareils et vrais réseaux) | Limites de méthode d'une qualification locale. Atténuée : la coquille n'est plus servie depuis le disque dans le nouveau banc de démarrage à froid (vrai serveur HTTP, vraie coupure) |

**C. Limites acceptées par les décisions V4.0** (ce ne sont pas des problèmes V4.4 non résolus ;
conservées pour information).
- 8 — C0 : un jeton de rafraîchissement déjà copié n'est pas révoqué par une déconnexion hors ligne
  (décision E / C0).
- 9 — Horloge locale : contrôle de cohérence, pas une barrière de sécurité (décision A : recul
  ≤ 5 min).
- 10 — Cache IndexedDB en clair, persistance non garantie (décision B ; information affichée en cas
  de refus, consultation refusée proprement si le cache est évincé).
- 11 — Renouvellements de jeton tentés par le SDK hors ligne : appels Auth sans données
  (SDK figé, décision B).

**D. Restent réellement ouvertes.**
- ~~3 (partie) — Durée du démarrage hors ligne avec jeton d'accès expiré : ~26 s~~ — **corrigé** le
  06/12/2026 sans modifier la décision B (voir « Démarrage hors ligne immédiat » ci-dessous).
  Constat d'origine conservé : 25,7 s mesurées après l'assainissement, dues aux nouvelles tentatives
  de renouvellement du SDK 2.119.0 pendant `initialize()`.
- 1 — R9 reste **non résolue** tant que la qualification sur NEXORA-DEV n'a pas eu lieu (voir B).
  *Mise à jour du 06/12/2026 : levée pour V4.4, à rejouer après V4.5 (« Qualification R9 sur NEXORA-DEV — exécution »).*

**Bilan.** Sur 14 réserves : 4 corrigées ou testées (2, 5 pour 7 écritures sur 8, 6, et l'écran
trompeur de 3) ; 7 transférées avec leur phase (1, 4, `removeAttachment`, 7, 12, 13, 14) ; 4 limites
acceptées par V4.0 (8 à 11) ; ouvertes : la durée de 3, et R9 jusqu'à sa qualification sur DEV.
*Mise à jour du 06/12/2026 : la durée de 3 est corrigée (démarrage hors ligne immédiat) ; seule R9
reste ouverte. Classement définitif : « Consolidation finale » ci-dessous.*

### Démarrage hors ligne immédiat (06/12/2026)

**Analyse (code du SDK 2.119.0 installé).** Avec un jeton d'accès expiré, `initialize()` appelle
`_recoverAndRefresh` → `_callRefreshToken` → `_refreshAccessToken`, qui réessaie avec un recul
exponentiel (200, 400, 800 ms…) tant que la tentative suivante tient dans
`AUTO_REFRESH_TICK_DURATION_MS` (30 s) : ~25 s hors ligne. Tout appel au SDK (`getUser`, `signOut`,
session initiale d'`onAuthStateChange`) attend cette fin. La lenteur ne venait donc pas d'un
contrôle de NEXORA mais de l'**attente** de cette initialisation par `CloudBoot` (ordre V3.7),
alors que la décision d'accès hors ligne (A1-b) ne dépend que du stockage du SDK, de
l'enregistrement d'accès et du cache, lisibles sans le SDK.

**Solution (aucune décision antérieure modifiée).** Dissocier le démarrage de l'initialisation
distante **seulement** quand rien ne peut être obtenu du service :
1. Conditions cumulatives : adresse **déjà propre** (sans retour de lien et que le nettoyage V3.7
   ne modifierait pas — condition resserrée par la revue ciblée ; version initiale : « sans retour
   de lien »), session du SDK stockée, absence de réseau **constatée**. Le constat se fait par `navigator.onLine === false`, ou par une requête de
   joignabilité sans identifiant qui échoue (voir « Architecture »). Une réponse quelconque ou un
   délai ne vaut jamais constat.
2. `CloudBoot` monte alors la barrière ; celle-ci prend **la décision d'accès hors ligne existante**
   (`offline.evaluate`), inchangée : mêmes contrôles d'utilisateur, de fenêtre de 7 jours, d'horloge,
   de cache et de marqueur. La consultation reste en lecture seule (`openOfflineWorkspace` : ni
   `HttpTransport`, ni `CloudRepository`, ni écriture).
3. Le SDK poursuit son initialisation sans intervention. Aucune authentification n'est simulée ;
   NEXORA ne lit ni ne modifie aucun jeton. Le retour du réseau suit le chemin existant :
   renouvellement par le SDK ou événement `online`, puis vérification complète `getUser` →
   chargement complet → récupération incrémentale.

**Conformité.**
- **Décision B** (SDK figé) : aucune modification du SDK, de sa version ni de ses options.
- **V3.7** : voir « Revue ciblée : démarrage anticipé et ordre V3.7 » ci-dessous. Cette revue a
  resserré la condition (adresse déjà propre) et ajouté une garde (la décision anticipée ne
  devance jamais une vérification en cours).
- **A1 / A1-b / C0 / D** : même décision d'accès, même ordre de reconnexion. La déconnexion hors
  ligne reste celle du SDK (C0) ; une vérification aboutie l'emporte toujours.
- **Mélange de comptes** : la décision rattache déjà session, enregistrement et cache au même
  utilisateur. Une session initiale d'un **autre** utilisateur relance la vérification complète.

**Tests (75 fichiers, 2 071 / 2 071 — code d'avant la revue ciblée V3.7 ; code final : 2 079).**
- `networkCheck.test.ts` (4) : requête sans en-tête ni corps ; seul un échec réseau vaut constat ;
  pas de requête si plus nécessaire ; constat partagé.
- `CloudBoot.test.ts` (+4) : barrière montée avant la fin de l'initialisation, sans remontage, sans
  écran d'erreur à 46 s, une seule initialisation ; `?code=` → aucun démarrage anticipé, routeur
  après l'échange ; constat absent ou tardif → V3.7 inchangé.
- `CloudOffline.test.ts` (+6, vrai SDK 2.119.0 avec `autoRefreshToken`, jeton expiré, simulateur
  complété par `POST /auth/v1/token`) :
  - consultation seule en moins de 2 s, initialisation encore en cours, seules des tentatives de
    renouvellement ; retour du réseau → renouvellement, `getUser`, chargement, espace en ligne ;
  - refus immédiat ;
  - constat par requête de joignabilité (une seule requête) ;
  - jeton non expiré : une seule décision, aucune boucle ;
  - en ligne : aucune requête de joignabilité ;
  - renouvellement abouti sans événement `online` → vérification complète.
- `CloudApp.test.ts` (+2) : session initiale reçue après la décision. Même utilisateur → aucune
  nouvelle vérification ; autre utilisateur → vérification complète.
- **Mutations : 5 / 5 détectées** (la 3ᵉ ne l'était pas au premier lot : test `CloudApp.test.ts`
  ajouté, puis mutation rejouée et détectée ; sorties dans `consolidation/`) :
  - décision immédiate retirée de la barrière ;
  - garde du retour de lien retirée ;
  - session initiale du même utilisateur non ignorée ;
  - démarrage anticipé retiré de `CloudBoot` ;
  - écran d'erreur du délai réaffiché malgré le démarrage anticipé.

**Navigateur réel (Chromium, pile Supabase locale, comptes fictifs locaux).** Build du code
**d'avant la revue ciblée V3.7** (module `CloudApp-DghpVyIW.js`) ; non rejoué sur le code final.

Nouveau banc `v44-demarrage-immediat.cjs` : **13 PASS / 0 FAIL**. Le jeton est expiré via
`expires_at` de la session du SDK, sans horloge simulée.
- **A. Navigateur hors ligne** :
  - consultation seule en **0,3 s** (avant : ~26 s) ;
  - seules requêtes : `POST /auth/v1/token`, les tentatives du SDK ;
  - aucun écran « le service ne répond pas » ;
  - après les ~30 s du SDK, espace conservé sans erreur.
- **B. Navigateur « en ligne », service injoignable** : **1,8 s**, avec une seule requête
  `GET /auth/v1/health`.
- **C. Refus (vérification > 7 jours)** : 0,3 s.
- **D. Retour du réseau pendant les tentatives du SDK** : renouvellement réussi, puis `getUser`,
  puis chargement ; espace en ligne en 0,8 s.
- **E. Déconnexion pendant les tentatives du SDK** : C0 exact, session et enregistrement supprimés,
  après **25,3 s**.
- **F. En ligne avec jeton expiré** : inchangé (0,6 s), aucune requête de joignabilité.
- Aucune erreur JavaScript non interceptée.

Non-régressions :
- campagne complète **64 PASS / 0 FAIL**, items 1 bis et 2 désormais en **0,3 s** ;
- démarrage à froid réel (coquille hors ligne) **10 / 10**.

**Taille.**
- Module Cloud : 312,44 → 314,16 kB (85,21 → 85,85 kB compressé) ; après la revue ciblée
  V3.7 : 314,31 kB (85,89 kB compressé).
- Module principal inchangé (407,25 kB).
- Build local : aucun `sw.js`, aucun code hors ligne chargé.

**Limites restantes (constatées, non masquées).**
- Une déconnexion demandée **pendant** les ~25 s de nouvelles tentatives du SDK attend leur fin :
  c'est le SDK qui supprime la session (C0) ; l'attente est bornée à 45 s. Y remédier exigerait de
  supprimer la session hors du SDK, contraire à la décision C0 : **non fait**.
- Navigateur « en ligne » mais service injoignable : ~1,8 s (délai de 1,5 s avant la requête de
  joignabilité, pour ne pas en envoyer lors d'un démarrage en ligne normal). Une requête qui ne
  répond pas dans les 3 s ne conclut rien : le démarrage attend alors le SDK, comme avant.
- Comme pour le reste de V4.4 : Chromium seulement (Firefox et Safari en V6.3).

### Revue ciblée : démarrage anticipé et ordre V3.7 (06/12/2026)

**Garanties de V3.7** (correction P47, plan directeur V3.2 : « échange du code PKCE avant le rendu
du HashRouter ») :
- G1 — tout échange d'URL par le SDK (code PKCE, jetons ou erreur du flux implicite) est **terminé**
  avant le montage du routeur ;
- G2 — l'adresse est **nettoyée** avant le routeur (`code`, `error*`, fragment hors route → `#/`) :
  le routeur n'interprète jamais un paramètre d'authentification ;
- G3 — le message de retour de lien est transmis à l'écran de connexion ;
- G4 — aucune route sans décision de la barrière de session (un seul point de contrôle).

**Ordre initial** (toujours appliqué hors du cas ci-dessous) :
1. lecture de l'adresse ;
2. `auth.initialize()` attendue ;
3. nettoyage de l'adresse ;
4. `HashRouter`, puis `CloudGate` ;
5. abonnement (session initiale), `getUser`, chargement, puis espace en ligne. Variante : décision
   hors ligne, puis espace hors ligne.

**Ordre anticipé** (seulement si l'adresse est déjà propre, une session du SDK est stockée et
l'absence de réseau est constatée) :
1. lecture de l'adresse ;
2. `auth.initialize()` lancée ;
3. constat de l'absence de réseau ;
4. `HashRouter`, puis `CloudGate` ;
5. abonnement, sans session émise par le SDK avant la fin de l'initialisation ;
6. décision d'accès hors ligne existante, puis espace hors ligne ou écran de refus ;
7. fin de l'initialisation : nettoyage sans effet (adresse déjà propre), aucun remontage.

**Constats de la revue (code du SDK 2.119.0 installé).**
- **Écart 1, corrigé.** La condition initiale (`readAuthCallback(...).kind === 'none'`) ne couvrait
  pas tout ce que V3.7 nettoie. Un fragment hors route (`#foo`) passait, et surtout `#code=…` :
  `parseParametersFromURL` du SDK lit aussi le fragment, et `_isPKCECallback` y trouve `code`. Le
  routeur pouvait alors voir une adresse non nettoyée, et le nettoyage avait lieu après son montage.
  - Correction : `isPristineHref`, qui exige aucun retour de lien **et** un nettoyage V3.7 sans
    effet ; contrôlée au lancement et au moment du montage.
  - Conséquence : dans le cas anticipé, le routeur voit exactement l'adresse que V3.7 lui aurait
    donnée, et le SDK n'a aucun échange d'URL à faire.
- **Écart 2, corrigé** (garantie V4.4 « une session refusée n'ouvre jamais l'accès hors ligne »). Si
  la session initiale arrivait pendant l'évaluation anticipée, la décision hors ligne pouvait
  devancer la vérification `getUser` en cours.
  - Effet possible : affichage transitoire du cache si le constat « pas de réseau » était faux et la
    session refusée.
  - Correction : la décision anticipée est abandonnée dès qu'une vérification a commencé ; cette
    vérification décide seule.
- **Course examinée, sans risque.** Avec un jeton non expiré, `_recoverAndRefresh` émet `SIGNED_IN`
  pendant l'initialisation. Cet événement est mis en file, puis distribué aux abonnés présents à la
  fin. La barrière, montée plus tôt, le reçoit alors qu'elle ne le recevait pas avant.
  - Effet : une seule nouvelle vérification, puis de nouveau hors ligne, sans boucle (test).
  - Coût : un remontage de l'espace hors ligne ; aucune donnée ni route supplémentaire.

**Scénarios.**

| Scénario | Résultat |
|---|---|
| PKCE `?code=` (retour de lien) | Aucun démarrage anticipé ; ordre V3.7 intact ; code retiré avant le routeur (test existant + test ciblé) |
| `#code=`, jetons ou erreur dans le fragment, erreur dans la requête | Aucun démarrage anticipé ; routeur après la fin, adresse nettoyée (4 tests ciblés) |
| Retour OAuth | NEXORA n'utilise pas de fournisseur OAuth ; un retour se ferait par `?code=` ou `error*` : exclu comme ci-dessus |
| Session existante, jeton valide, réseau présent | Initialisation rapide : le constat n'est plus nécessaire (`stillNeeded`) ; aucune requête de joignabilité ; ordre V3.7 (tests, banc F) |
| Session existante, jeton valide, réseau absent | Même décision qu'avant ; une seule décision, aucune boucle (tests) |
| Session expirée, réseau absent | Démarrage anticipé ; décision d'accès inchangée (banc A, C) |
| Session expirée, réseau présent | Renouvellement par le SDK puis ordre V3.7 normal (banc F) |
| Changement de compte | Session initiale ou `SIGNED_IN` d'un autre utilisateur → vérification complète ; `SIGNED_OUT` → session terminée, cache supprimé (chemin existant) |
| Initialisation différée ou bloquée | Pas d'écran de délai après le montage anticipé ; fin tardive sans remontage ; retour du réseau pendant l'initialisation → reprise normale (tests, banc D) |

**Accès protégé avant les conditions requises : aucun.**
- Le routeur ne contient que `CloudGate`. Tant qu'elle n'a pas décidé, elle n'affiche que l'écran
  d'attente.
- Elle ne rend une route que dans deux cas :
  - `signedIn` vérifié par `getUser` **et** chargement réussi ;
  - `offline`, accordé par la même décision A1 que l'ordre initial.
- L'écran de connexion n'apparaît qu'après la fin de l'initialisation.
- Aucun `HttpTransport` ni `CloudRepository` hors ligne ; le cache n'est lu qu'après la décision.

**Courses.**
- `CloudBoot` : le montage anticipé et la fin de l'initialisation produisent le même arbre, sans
  remontage. Le délai n'affiche plus d'erreur après un montage anticipé.
- Mode strict de React : un effet rejoué ignore les résultats de l'effet précédent (`active`) ;
  l'initialisation du SDK n'est jamais lancée deux fois.
- `useCloudSession` :
  - le SDK n'émet aucun événement avant la fin de son initialisation ;
  - la décision anticipée exige l'état `checking` sans vérification en cours, au lancement comme au
    moment de décider (écart 2) ;
  - une vérification aboutie l'emporte toujours.
- Initialisation Auth : sans retour de lien, le SDK ne modifie pas l'adresse ; le routeur et le SDK
  ne se disputent donc pas l'URL.

**Verdict : optimisation conditionnelle qui préserve G1 à G4, après les deux corrections.** Ce n'est
pas une dérogation : V3.7 impose d'attendre la fin de l'échange **pour qu'aucune route ne voie une
adresse non échangée ou non nettoyée**. Dans le cas anticipé, il n'y a rien à échanger ni à
nettoyer, ce qui est vérifié par l'identité « nettoyage V3.7 = adresse ». Le seul effet de l'ordre
qui subsiste : la barrière reçoit les événements émis pendant l'initialisation (un `SIGNED_IN`) ;
il est borné et testé.

**Tests ciblés ajoutés** (aucune nouvelle campagne navigateur) :
- `CloudBoot.test.ts` +6 : 4 adresses que V3.7 nettoierait ; route conservée vue telle quelle ;
  `isPristineHref`.
- `CloudApp.test.ts` +2 : `SIGNED_IN` du même utilisateur, une seule nouvelle vérification ;
  décision anticipée pendant une vérification qui sera refusée, jamais d'espace hors ligne.
- Mutations : garde d'adresse retirée → 2 tests en échec ; garde de vérification retirée → 1 test
  en échec.

**Contrôle** : `npm run check` **2 079 / 2 079**, typage et build réussis.

**Campagnes navigateur antérieures** (`run11` 13 / 0, `run12` 64 / 0, `run13` 10 / 0) : non
relancées. Les adresses qu'elles utilisent sont propres (`http://localhost:418x/`), donc le
resserrement ne modifie pas les chemins qu'elles exercent. C'est une déduction, non une nouvelle
mesure.

**Preuves (hors dépôt, `/workspaces/nexora-n2/v4-4/`).** Résultats de mutations archivés
(`resultats/mutations-v44.txt` : sorties réelles recopiées du journal de session, M1–M21, reprises
comprises ; `scripts/mutations-v44-campagne1.py`) ; contrôle de la revue
(`resultats/check-revue.txt`) ; manifeste `SHA256SUMS` régénéré et vérifié. Correction R5 : preuves
de la copie isolée recopiées sans modification dans `analyse-r5/qualification-navigateur/` (banc,
différence d'instrumentation, deux campagnes 64 / 0, contrôle et tests de la copie, limites ; propre
manifeste vérifié) ; dépôt principal : `resultats/tests-r5-principal.txt`,
`resultats/check-r5-principal.txt`, `resultats/non-regressions-r5-principal.txt`,
`resultats/run8-r5-principal.txt` (64 / 0) et son JSON, `resultats/build-r5-principal.log`. Le
dossier `build-local/` des preuves contient le build **antérieur à la correction R5** (qualifié par
`run7-theme.txt`, 47 / 0) ; le build final n'y est pas enregistré, il est identifiable par les noms de
fichiers à empreinte listés dans `resultats/build-r5-principal.log`. Assainissement des réserves :
dossier distinct `assainissement/` avec **son propre manifeste** (7 fichiers, vérifié). Il contient
le contrôle complet `check-assainissement.txt`, les campagnes `run9-demarrage-froid.txt` (10 / 0) et
`run10-assainissement.txt` (64 / 0) avec son JSON, le journal du build Cloud
`build-assainissement.log` et les deux scripts du banc. Le manifeste principal et les preuves
existantes ne sont pas modifiés ; le nouveau build n'est pas enregistré. Démarrage hors ligne immédiat : dossier
distinct `demarrage-immediat/` avec **son propre manifeste**. Il contient le contrôle complet, les
campagnes `run11` (13 / 0), `run12` (64 / 0), `run13` (10 / 0), le journal du build Cloud et le
nouveau banc. Aucune autre preuve n'est modifiée et le build n'est pas enregistré. *Ajout de la
revue ciblée V3.7 : `resultats/check-revue-v37.txt` (2 079 / 2 079) placé dans ce dossier, dont le
manifeste a été régénéré (8 fichiers) ; les 7 fichiers déjà présents sont inchangés.*

### Consolidation finale V4.4 (06/12/2026)

Relecture complète du dossier V4.4, sans nouveau développement ni nouvelle campagne : aucun accès à
DEV ni à PROD, aucune modification de Supabase, aucun commit. Les sous-sections précédentes sont
conservées comme historique ; en cas d'écart, **cette sous-section fait foi**.

**Chronologie des contrôles.** Chaque ligne qualifie l'état du code indiqué, et seulement celui-ci.

| État du code | Contrôles applicatifs | Navigateur (Chromium, pile locale) | Module Cloud |
|---|---|---|---|
| Revue finale (avant correction R5) | `check-revue.txt` : 2 034 / 2 034 ; 21 mutations | `run7-theme` 47 / 0 | build de `build-local/` (preuves) |
| Correction R5 | `check-r5-principal.txt` : 2 038 / 2 038 ; 4 tests en échec sur le code d'avant | `run8` 64 / 0 | `CloudApp-uzZiYGxN`, 312,04 kB |
| Assainissement des réserves | `check-assainissement.txt` : 2 055 / 2 055 ; 1 mutation (10 tests en échec) | `run10` 64 / 0 ; `run9` démarrage à froid 10 / 0 | `CloudApp-CindRq59`, 312,44 kB |
| Démarrage hors ligne immédiat | `check-demarrage-immediat.txt` : 2 071 / 2 071 ; 5 mutations | `run11` 13 / 0 ; `run12` 64 / 0 ; `run13` 10 / 0 | `CloudApp-DghpVyIW`, 314,16 kB |
| Après la revue ciblée V3.7 (code final à la date de la consolidation) | `check-revue-v37.txt` : **75 fichiers, 2 079 / 2 079**, typage et build ; 2 mutations | aucune à la consolidation ; ensuite `run14` 13 / 0, `run15` 10 / 0, `run16` 64 / 0 et nouveau banc : **1 défaut produit révélé** | build de `npm run check` : `CloudApp-8Wu26GWz`, 314,31 kB ; build Cloud du banc : `CloudApp-BOkbYSma`, 314,31 kB |
| **Code final** (correction de la qualification finale) | typage ; suites `src/features/auth` et `src/data/cloud` : **29 fichiers, 634 / 634** ; test ajouté échoue sans la correction ; `npm run check` complet **non relancé** | `run17` 13 / 0, `run18` 10 / 0, `run19` 64 / 0, `run20` 44 / 0, `run21` **50 / 0** | build Cloud `CloudApp-B69f0210`, 314,48 kB |

Faits : le code final n'a été contrôlé que par `npm run check`, les tests ciblés et deux mutations.
Déduction (non mesurée) : les campagnes `run11` à `run13` restent représentatives, car elles
n'utilisent que des adresses propres (`http://localhost:418x/`), que les deux corrections de la
revue ne modifient pas ; la seconde correction n'agit que si une vérification `getUser` est en
cours, cas couvert par un test applicatif seulement. Les 21 mutations de la campagne initiale n'ont
pas été rejouées sur les codes ultérieurs.

**Mutations : 29, toutes détectées** (30 avec le retrait de la correction de la qualification finale, détecté par le test ajouté). 21 (campagne initiale, code de la revue et de la correction
R5), 1 (assainissement : les 7 traitements d'erreur retirés ensemble), 5 (démarrage immédiat ; la
3ᵉ, d'abord non détectée, l'a été après l'ajout d'un test), 2 (revue V3.7 : garde d'adresse propre,
garde de vérification en cours). Le test de la correction R5 sur le code d'avant (4 / 4 en échec)
n'est pas compté comme mutation.

**Classement définitif des 14 réserves.**

| Catégorie | Réserves | Preuve ou destination |
|---|---|---|
| Corrigées ou couvertes par des tests | 2 (coquille hors ligne) ; 3 (écran trompeur **et** durée : 0,3 s / 1,8 s) ; 5 pour 7 écritures sur 8 ; 6 (lot oublié au rechargement : testé, comportement F inchangé) | `appShellWorker.test.ts`, `run9`/`run13` ; `CloudBoot.test.ts`, `run11` ; `CloudOffline.test.ts` |
| Transférées | 4 → V6.3 ; 5 (`removeAttachment`) → V5.3 ; 7 (P56) → V4.5 puis V6.2 ; 12 (traductions) → P61, V6 ; 13 → V5 ; 14 → V6.3 | Registre et plan directeur V1 |
| Limites acceptées par V4.0 | 8 (C0), 9 (horloge), 10 (stockage en clair, persistance), 11 (renouvellements du SDK) ; limite dérivée : déconnexion demandée pendant les ~25 s de tentatives du SDK, 25,3 s mesurées, bornée à 45 s (C0 et B) | Décisions A, B, C0, E |
| **Ouverte** | **1 — R9** : parcours V3.7 non relancé sur NEXORA-DEV | Non résolue, non bloquante (arbitrage du 06/12/2026) ; à qualifier sur DEV, sur autorisation, avec les deux points du démarrage anticipé (adresses de retour de lien, vérification en cours) |

R9 n'est ni levée ni transformée en blocage : le volet local est satisfait (`CloudBoot.test.ts`,
28 tests dont 10 sur l'ordre V3.7 avec démarrage anticipé) ; le volet DEV reste à faire.

*Mise à jour du 06/12/2026 : R9 est **levée pour V4.4** par la qualification sur NEXORA-DEV
(43 / 43, relevés SQL 10 / 10), **à rejouer à la clôture de V4.5** ; voir « Qualification R9 sur NEXORA-DEV — exécution » et
« Clôture V4.4 — bilan final ».*

**Preuves (hors dépôt, `/workspaces/nexora-n2/v4-4/`).** Manifestes vérifiés le 06/12/2026, tous
conformes : `SHA256SUMS` principal (66 fichiers), `analyse-r5/qualification-navigateur/` (18),
`assainissement/` (7), `demarrage-immediat/` (8). Aucune preuve existante modifiée. Nouveau dossier
`consolidation/` avec son propre manifeste : `mutations-apres-m21.txt` (sorties réelles recopiées du
journal de session : test R5 sur le code d'avant, mutation de l'assainissement, M1 à M5 avec la
reprise de M3, M6 et M7) et `inventaire-git.txt` (état relevé avant cette mise à jour du suivi). **Non couverts par un manifeste** :
`build-local/` (build antérieur à la correction R5, voir ci-dessus) et `local/` (journaux des
builds et du démarrage de la pile, fichiers d'environnement de la pile **locale**, dont ses clés et
les identifiants du compte fictif local) : à ne pas diffuser, conservés sans modification. Comptes
fictifs : créés sur la pile locale uniquement, aucun sur DEV ou PROD.

**Inventaire Git** (HEAD `63e665b`, aucun commit V4.4). Tout l'écart avec HEAD relève de V4.4 :
- 46 fichiers suivis modifiés (+2 075 / −92 lignes après cette consolidation, dont +703 pour
  `docs/SUIVI_TECHNIQUE.md`) :
  - Cloud : `CloudCacheDB.ts`, `CloudLoader.ts`, `CloudRepository.ts`, `CloudStorage.ts`,
    `CloudSync.ts`, `auth.ts`, `cloudWorkspace.ts`, `CloudApp.tsx`, `useCloudData.ts`,
    `useCloudSession.ts` ;
  - écritures d'un clic : `AppShell.tsx`, `LanguageSelect.tsx`, `Toast.tsx`, `NetWorth.tsx`,
    `Settings.tsx` ;
  - build : `vite.config.ts` (coquille, builds Cloud seulement) ;
  - tests et outils de test : `CloudLoader.test.ts`, `CloudApp.test.ts`, `CloudBoot.test.ts`,
    `src/test/cloudBrowser.ts`, `src/test/postgrestSimulator.ts` ;
  - traductions : les 24 fichiers `src/i18n/locales/*.ts`, chacun +10 lignes, les **mêmes 10 clés**
    (`cloud.offline.write`, `cloud.status.*` ×6, `cloud.storage.notPersisted`,
    `auth.signedOutOffline`, `auth.err.offlineRefused`), aucune suppression ;
- 14 fichiers non suivis : `appShellWorker`, `networkCheck`, `offlineAccess`, `offlineWorkspace`,
  `storagePersistence` (code et test chacun), `cloudConnectivity.test.ts`, `CloudOffline.test.ts`,
  `CloudOfflineWiring.test.ts`, `CloudStatus.tsx` ;
- ignorés par Git : `dist/` (build du dernier `npm run check`, temporaire, régénérable) ;
  `supabase/.temp/` (marqueur de version de la CLI, écrit au démarrage de la pile locale) ;
  `decision-lab-lot1.patch`, `scripts/decision-lab-reference/`, `src/domain/calc/__fixtures__/`,
  `supabase/.branches/` : **antérieurs à V4.4** (octobre et novembre), hors périmètre ;
- aucun fichier temporaire de V4.4 dans le dépôt (bancs et sorties dans le bac à sable de session
  ou dans les preuves) ; aucune migration, aucun fichier `supabase/` suivi, aucune dépendance
  modifiée.

*Verdict ci-dessous remplacé par celui de « Qualification navigateur finale » (code corrigé, preuve mesurée).*

**Verdict de clôture technique : V4.4 CLÔTURÉE SOUS RÉSERVE DE R9** (seule réserve ouverte, non
bloquante). Le code final est contrôlé (2 079 / 2 079, 29 mutations détectées au fil des étapes) ;
sa qualification navigateur repose sur les campagnes du build précédent, par déduction. Points à
reprendre avant la mise en production : qualification R9 sur NEXORA-DEV, et une campagne
navigateur du code final si une preuve mesurée est exigée.

### Qualification navigateur finale du code V4.4 (06/12/2026)

Qualification **mesurée** du code final, demandée pour ne plus déduire sa conformité des campagnes
de builds antérieurs. Chromium (Playwright 1.65.1), pile Supabase **locale**, comptes fictifs créés
sur la pile locale uniquement ; aucun accès à DEV ni à PROD, aucune modification de Supabase, du
schéma, des migrations ou des dépendances ; aucun commit. R9 (NEXORA-DEV) reste une mission
distincte, non traitée ici.

**Code et build qualifiés.** HEAD `63e665b` + modifications V4.4 non commitées, **y compris la
correction ci-dessous** ; empreinte sha256 du diff hors `docs/` : `abc70e04…3cc5f2` (empreinte de
chaque fichier dans `build/code-final.txt`, vérifiée identique au code présent à la fin de la
qualification). Build Cloud (procédure des campagnes précédentes : `VITE_DATA_BACKEND=supabase`,
pile locale) : module **`CloudApp-B69f0210.js`** (314,48 kB, 85,93 kB compressé ; sha256
`289a7cf8…5d9e28`), `sw.js` 4,02 kB, 85 fichiers. Le chargement de ce module est vérifié dans les
pages des bancs `run20` et `run21` ; `run17` à `run19` servent le même répertoire de build.

**Défaut produit révélé, corrigé (périmètre V4.4, aucune décision modifiée).**
- Constat (premier passage du nouveau banc, build `CloudApp-BOkbYSma.js`, puis diagnostic dédié) :
  jeton expiré, session **révoquée côté serveur pendant la coupure**, démarrage hors ligne (espace
  de consultation), puis retour du réseau. Le SDK constate le refus du renouvellement (400),
  supprime sa session (SIGNED_OUT) ; l'application revient à la connexion et supprime
  l'enregistrement d'accès, **mais le cache IndexedDB du compte restait sur l'appareil** (encore
  présent 23 s après) et le message « session expirée » n'était pas affiché.
- Cause : au retour du réseau, l'état passe de `offline` à `checking` pour la nouvelle vérification ;
  le SIGNED_OUT arrive avant toute vérification (`verifying` nul) : l'utilisateur dont la session
  prend fin n'était plus connu (`endedUserId` absent), donc aucun cache supprimé (D-3 non appliquée).
  Pas de mélange de comptes (cache nommé par utilisateur, accès hors ligne impossible sans la session
  du SDK), mais des données d'un compte révoqué conservées en clair.
- Correction (`useCloudSession.ts`) : l'utilisateur de l'espace hors ligne est conservé pendant la
  vérification qui suit et oublié dès qu'une session est ouverte ou terminée ; un SIGNED_OUT à ce
  moment termine **sa** session (cache supprimé, message « session expirée »). Différence archivée
  (`correctif/useCloudSession.diff`).
- Test ajouté (`CloudOffline.test.ts`, vrai SDK 2.119.0) : session révoquée pendant la coupure →
  connexion « session expirée », cache, enregistrement et session supprimés, aucune requête de
  données. Il **échoue sans la correction** (vérifié) et réussit avec.
- Contrôles proportionnés : typage ; suites `src/features/auth` et `src/data/cloud` (seuls
  utilisateurs de `useCloudSession`) : **29 fichiers, 634 / 634**. La suite complète `npm run check`
  n'a **pas** été relancée (dernière exécution complète : 2 079 / 2 079, avant ce test et cette
  correction).

**Résultats sur le build final `CloudApp-B69f0210.js`.**

| Banc | Résultat | Contenu |
|---|---|---|
| `run17` démarrage immédiat | **13 / 0** | A navigateur hors ligne, jeton expiré : consultation en 0,3 s ; B service injoignable : 1,8 s, une requête de joignabilité ; C refus en 0,2 s ; D retour du réseau pendant les tentatives du SDK : renouvellement, `getUser`, données, en ligne en 0,7 s ; E déconnexion C0 en 25,3 s ; F en ligne inchangé (0,6 s) |
| `run18` démarrage à froid | **10 / 0** | Coquille du service worker (84 fichiers, même origine), serveur arrêté + navigateur hors ligne : 0,3 s, données du cache, écriture refusée, retour du réseau, navigation réseau d'abord |
| `run19` campagne complète | **64 / 0** | Items 1 à 14, R5 (A à D : aucune double application), item 1 bis 0,3 s, item 2 0,2 s |
| `run20` nouveau banc | **44 / 0** | Sections 1 à 3 ci-dessous, avant l'ajout de 6 contrôles |
| `run21` nouveau banc (final) | **50 / 0** | Sections 1 à 3 complètes |

Nouveau banc `v44-qualification-finale.cjs` (`run21`). Instrumentation injectée dans la page, sans
modifier le build : montage du routeur (premier écouteur `popstate`, avec l'adresse à cet instant),
appels `history.replaceState` / `pushState` (le nettoyage V3.7 est le remplacement qui **change**
l'adresse), textes vus dans le DOM.
1. **Démarrage à froid, coquille, jeton expiré** (vrai serveur HTTP, sans interception) : serveur
   arrêté + navigateur hors ligne, page contrôlée par le service worker, consultation seule en
   **0,3 s**, données du cache, écriture refusée avec le message, seules des tentatives
   `POST /auth/v1/token`.
2. **Ordre V3.7** (hors ligne, jeton expiré, sauf mention) :
   - adresse propre et `#/accounts` : démarrage anticipé, routeur monté à ~0,2 s, adresse intacte,
     aucun nettoyage ;
   - `?code=`, `#code=`, fragment hors route `#foo` : **aucun montage anticipé** ; nettoyage puis
     routeur après la fin de l'initialisation du SDK (~25,6 s), adresse vue par le routeur sans
     paramètre ;
   - `?error=`, jetons ou erreur dans le fragment : le SDK termine son initialisation en ~0,2 s
     (erreur d'URL) ; nettoyage **avant** le routeur, adresse vue propre ;
   - dans ces 6 cas, aucun espace avant la décision de la barrière, aucune requête de données ;
     l'écran final est l'espace hors ligne (session conservée par le SDK, décision A1) ;
   - en ligne avec session, `?code=` : nettoyage avant le routeur, espace en ligne ;
   - sans session, `?error=` → connexion avec « lien invalide », `?code=` inconnu → connexion avec
     « lien sans session » (G3), nettoyage avant le routeur.
3. **Barrière de session** :
   - session existante, réseau présent : `getUser` puis données, en ligne en 0,6 s, aucune requête
     de joignabilité ;
   - accès refusé (vérification > 7 jours) par liens profonds `#/accounts`, `#/settings`,
     `#/transactions` : écran de refus seul en 0,3 à 0,4 s, ni navigation, ni donnée ;
   - jeton valide, navigateur hors ligne (session initiale émise pendant la décision) : un seul
     montage de l'espace, un seul `getUser` tenté en 10 s ;
   - changement de compte : session de B avec le cache de A, hors ligne → refus en 0,2 s, aucune
     donnée de A ni de B ; en ligne → `getUser` = B, données de B, données de A **jamais**
     affichées, cache de A supprimé, enregistrement de B ;
   - vérification en cours (retardée de 4 s) puis refusée (session révoquée), service « injoignable »
     pour la requête de joignabilité : **jamais** d'espace hors ligne, connexion « session expirée »
     en 4,5 s, cache et session supprimés ;
   - **session révoquée pendant la coupure** (cas du défaut) : espace hors ligne en 0,3 s ; au retour
     du réseau, connexion 0,8 s après, message « Votre session a expiré. Reconnectez-vous. », aucune
     requête de données, cache IndexedDB, enregistrement et session du SDK supprimés ; un nouveau
     démarrage sans réseau par `#/accounts` affiche la connexion, sans aucune donnée de l'ancien
     compte.
   Aucune erreur JavaScript non interceptée dans aucun contexte.

**Retour du réseau, double application** : `run17` D, `run19` item 10 et R5 A à D (un seul
`resolve`, un seul lot, version +1 une seule fois), `run18`.

**Résultats antérieurs conservés** (`avant-correctif/`, build `CloudApp-BOkbYSma.js`, code après la
revue V3.7 sans la correction) : `run14` 13 / 0, `run15` 10 / 0, `run16` 64 / 0 ; premier essai de
la section 2 : 3 échecs dus au **banc** (le HashRouter appelle `replaceState` sans changer
l'adresse ; critère corrigé) ; section 3 : 17 / 1, l'échec étant le défaut produit ci-dessus.

**Non vérifié en navigateur.**
- La course de l'écart 2 de la revue V3.7 (session initiale reçue pendant l'évaluation de la
  décision anticipée, fenêtre de quelques millisecondes) n'est pas provocable de façon déterministe
  dans Chromium : couverte par le test applicatif et sa mutation seulement. Le banc vérifie le cas
  voisin (vérification en cours prioritaire sur un constat « injoignable »).
- Un vrai retour OAuth (aucun fournisseur configuré) ; un vrai code PKCE valide (le banc utilise des
  codes fictifs : échange refusé).
- Firefox et Safari (V6.3) ; pannes simulées par interception et `setOffline` (pas de vraie coupure
  TCP/DNS) ; pile locale seulement (R9).

**Preuves** : `/workspaces/nexora-n2/v4-4/qualification-finale/`, **propre manifeste `SHA256SUMS`
(33 fichiers), vérifié** : `build/` (empreintes du code et des 85 fichiers du build, journal de
build), `resultats/` (`run17` à `run21` et leurs JSON), `scripts/` (bancs ; démarrage immédiat et
démarrage à froid identiques aux versions archivées ; campagne complète identique à celle de
`assainissement/` sauf `ROOT = __dirname`), `avant-correctif/`, `correctif/`, `README.txt`. Les
manifestes antérieurs (principal, `analyse-r5`, `assainissement`, `demarrage-immediat`,
`consolidation`) sont revérifiés conformes et non modifiés. Le build n'est pas enregistré.

**État Git à la fin de la qualification** : HEAD `63e665b`, aucun commit ; 46 fichiers suivis
modifiés et 14 non suivis, tous V4.4 (les mêmes qu'à la consolidation : la correction et le test
portent sur `useCloudSession.ts` et `CloudOffline.test.ts`, déjà dans la liste) ; +2219 / −93 lignes au total (suivi technique compris).

**Verdict : qualification navigateur locale du code final V4.4 VALIDÉE.** Sur le build
`CloudApp-B69f0210.js` : jeu final de **137 contrôles mesurés** (`run17` 13, `run18` 10, `run19` 64,
`run21` 50), **0 échec** ; `run20` (44 / 0) est l'exécution précédente du nouveau banc sur le même
build. Un défaut réel révélé par cette qualification a été corrigé avant ces mesures. Réserves : **R9 reste ouverte** (non bloquante, à qualifier sur
NEXORA-DEV avec autorisation distincte) ; limites ci-dessus ; suite complète `npm run check` non
relancée après la correction (contrôles ciblés seulement). V4.5 non commencée.

*Mise à jour du 06/12/2026 : `npm run check` relancé ensuite (2 080 / 2 080) ; R9 levée pour V4.4 sur
NEXORA-DEV, à rejouer après V4.5 (« Qualification R9 sur NEXORA-DEV — exécution »).*

### Préparation locale de la qualification R9 sur NEXORA-DEV (06/12/2026)

**Cadre.** Préparation locale seulement, sur autorisation de l'utilisateur. Aucune connexion ni
opération sur NEXORA-DEV ou PROD, aucune configuration Auth ou Supabase modifiée, aucune donnée DEV,
aucun commit. Code de l'application **inchangé** (diff hors `docs/` : `abc70e04…`). Détail complet :
`docs/R9_PROTOCOLE_DEV.md`, § 10 et § 11 ; preuves dans `/workspaces/nexora-n2/r9-dev/` (manifeste
global vérifié).

**Faits mesurés.**
- `npm run check` relancé après la correction de la qualification finale : 75 fichiers,
  **2 080 / 2 080**, typage et build réussis. Cela complète la limite notée ci-dessus.
- Sources exactes archivées (décision B) : 345 fichiers, avec empreintes.
- Build DEV reproductible : `CloudApp-DvWSoxej.js`, seule URL Supabase intégrée = NEXORA-DEV.
- Build local construit depuis l'archive : identique au build qualifié `CloudApp-B69f0210.js`.
- Script `r9dev.cjs` (R9-1 à R9-6) et procédure enchaînée `executer.sh` : relevés SQL en lecture
  seule avant et après, comparaisons automatiques.
- Refus **17 / 17**, sous blocage réseau.
- Contrôle à blanc DEV **4 / 4**, sans aucune requête vers DEV.
- Garde-fous **11 / 11** : blocage avant envoi, arrêt sur le premier blocage, sessions fermées côté
  serveur.
- Répétition complète sur la pile locale **45 / 45** et comparaison SQL **10 / 10**. Elle inclut un
  **vrai code PKCE local**, échangé par l'application : code retiré avant le montage du routeur,
  routeur monté après l'échange, aucune requête `/health`.

**Défauts.** Trois défauts **du script** ont été corrigés pendant la préparation :
- observateur du DOM non remis à zéro ;
- déconnexion de nettoyage sans attente de la réponse du serveur ;
- message d'arrêt citant le dernier blocage au lieu du premier.

**Aucun défaut de l'application.**

**Non couvert localement** (déductions) : le courriel d'inscription et Mailtrap, ainsi que les
relevés SQL sur DEV. Ces parties reprennent les outils validés sur DEV en V3.7 et T5.

**R9 reste ouverte**, non bloquante. Le dispositif est prêt ; l'exécution sur DEV attend
l'autorisation explicite de l'utilisateur. V4.5 n'est pas commencée.
*(État à la fin de la préparation ; exécution et levée : section suivante.)*

### Qualification R9 sur NEXORA-DEV — exécution (06/12/2026)

**Exécution unique autorisée** (`executer.sh dev`, 20:49:09Z → 20:49:51Z), selon
`docs/R9_PROTOCOLE_DEV.md` § 12. Build DEV `CloudApp-DvWSoxej.js` construit depuis les sources
archivées de l'espace de travail ; GoTrue DEV v2.199.0.

**Résultats mesurés.**
- Phase 0 : structure identique à la référence T5.
- Campagne : **43 / 43** (R9-1 4, R9-2 12, R9-3 3, R9-4 4, R9-5 2, R9-6 8, build et préalables 6,
  fin 4), 0 requête bloquée, 0 erreur JavaScript.
- Vrai PKCE : code retiré 2 ms avant le routeur, routeur monté 3 ms après l'échange, aucune requête
  `/health`.
- Accueil : 4 lots, cache = serveur.
- Isolation de S2 dans l'interface, le cache et l'API ; **S2 sans aucune écriture**.
- Relevés SQL avant / après **10 / 10** :
  - Auth, sessions et données hors campagne identiques ;
  - seuls ajouts : le compte `R9DEV-e84fb2` (uid `a549ea6a…`, confirmé, 41 lignes, 4 lots, aucune
    session ouverte) et `last_sign_in_at` de S2.
- Données persistantes inventoriées (A6 / P49) dans
  `/workspaces/nexora-n2/r9-dev/campagne/inventaire-donnees-persistantes.txt`.

**Verdict : réserve 1 (R9) LEVÉE POUR V4.4.** Elle sera **à rejouer à la clôture de V4.5**, qui
modifiera de nouveau `CloudApp` et `useCloudSession` (arbitrage A ; nouvelle autorisation
requise). Aucune action sur PROD ; aucune modification de configuration Auth ou de schéma ; aucun
commit. V4.5 n'est pas commencée.

### Clôture V4.4 — bilan final (06/12/2026)

Consolidation finale, après l'exécution de R9 sur NEXORA-DEV. Aucune modification du code produit,
aucune donnée DEV supprimée (compte `R9DEV` conservé), aucune action sur PROD, aucun commit.

**Périmètre livré**, comparé à la ligne V4.4 du plan directeur V1 (« Hors ligne (D4) ») :
- lecture depuis le cache ;
- écritures refusées avec un message clair ;
- lot en attente résolu au retour du réseau (R5) ;
- indicateur d'état de synchronisation (`CloudStatus`) ;
- démarrage hors ligne (décision A), avec la coquille hors ligne des builds Cloud ;
- traitement des erreurs des écritures d'un clic ;
- suppression du cache en fin de session, y compris hors ligne.

Les décisions V4.0 A à F sont respectées. Aucune migration, aucune dépendance modifiée, SDK figé à
2.119.0.

**Validations locales (mesurées).**
- `npm run check` : 75 fichiers, **2 080 / 2 080**.
- 29 mutations détectées (30 avec le retrait de la correction finale).
- Qualification navigateur du code final : **137 contrôles, 0 échec**, build `CloudApp-B69f0210.js`.
- Préparation R9 :
  - refus 17 / 17 ;
  - garde-fous 11 / 11 ;
  - répétition 45 / 45 ;
  - build local construit depuis l'archive des sources, identique au build qualifié.

**Validation DEV (mesurée).** R9 : **43 / 43**, relevés SQL **10 / 10**. Build
`CloudApp-DvWSoxej.js`, construit depuis les mêmes sources archivées (empreinte du code
`abc70e04…`).

**Statut de R9.** **Levée pour V4.4 ; à rejouer à la clôture de V4.5** (arbitrage A ; nouvelle
autorisation). *Mise à jour du 08/12/2026 : rejouée sur le code V4.5, PASS (« Rejeu R9 sur
NEXORA-DEV », section V4.5).* Le périmètre est le périmètre minimal approuvé (décision C) :
- vrai PKCE ;
- ordre de démarrage ;
- barrière de session ;
- accueil ;
- rechargement ;
- deux onglets ;
- isolation de S2 en lecture.

La tentative d'intrusion en écriture de l'étape 9 de V3.7 n'est pas reprise : la RLS est inchangée
depuis T5.

**Limites acceptées** (décisions V4.0) :
- 8 — C0 ;
- 9 — horloge ;
- 10 — stockage en clair et persistance non garantie ;
- 11 — renouvellements du SDK hors ligne ;
- limite dérivée de 25 à 45 s pour une déconnexion pendant les tentatives du SDK ;
- doublon métier possible par ressaisie (décision F, risque testé).

**Réserves transférées, non bloquantes pour V4.4.**

| Réserve | Phase |
|---|---|
| 4 — Firefox, Safari | V6.3 |
| 14 — Limites du banc | V6.3 |
| 5 (partie) — `removeAttachment` | V5.3 |
| 13 — Pièces jointes, restauration, démo | V5 |
| 7 — P56 | V4.5, puis V6.2 |
| 12 — Traductions | P61, V6 |

Registre : P38 (avant V7), P41, P46, P48, P61 (V6), P45 (V5), P49 (décision A6).

**Données persistantes sur DEV** : inventaire consolidé dans le complément P49 (section V3.7). La
décision A6 reste à prendre par l'utilisateur ; elle ne conditionne pas V4.4.

**Preuves.**
- **195 manifestes** sous `/workspaces/nexora-n2/` vérifiés le 06/12/2026 :
  - 192 conformes tels quels ;
  - 2 conformes depuis leur dossier de base (`v4-1/resultats/SHA256SUMS` et
    `SHA256SUMS-DEV-M9`, chemins relatifs à `v4-1/`) ;
  - 1 écart expliqué : `v3-7/SHA256SUMS.txt` référence `src/data/cloud/MemoryTransport.ts` du
    dépôt, modifié ensuite en V4.1 et V4.2. Son empreinte correspond exactement à la version du
    commit V3.7 `a56fe36`.
- Aucune preuve altérée.
- R9 : `r9-dev/SHA256SUMS-preparation-locale` (396 fichiers), `campagne/SHA256SUMS` (8),
  `campagne/SHA256SUMS-inventaire`.

**État Git** *(mis à jour le 07/12/2026)*.
- **Commit V4.4 : `364309a1b86fa130f5694e28bdfcb6bab5a593d6`**
  (`feat(v4.4): offline read-only mode and ordered reconnection (D4)`), parent `63e665b`, branche
  `claude/stoic-edison-8s0vhq`. **Poussé le 07/12/2026** sur `origin`, avec le commit
  documentaire `33800f8e4c7571ee3810b4a60b5cfccbaaa63f05` (avance rapide `63e665b..33800f8`,
  sur autorisation explicite) ; branche de production Netlify inchangée (voir le complément
  « push de V4.4 »). *(Avant le push : commit local, 1 commit d'avance sur `origin`, resté à
  `63e665b`, non déployé.)*
- Contenu : 62 fichiers, soit 59 de code (45 modifiés, 14 nouveaux) et 3 de documentation
  (`SUIVI_TECHNIQUE.md`, `R9_PROTOCOLE_DEV.md`, `PLAN_DIRECTEUR_V1.md`). Arbre de travail propre
  juste après le commit (seuls subsistent les fichiers ignorés).
- Code hors `docs/` : +1 384 / −93 lignes dans les fichiers déjà suivis, plus 14 fichiers
  nouveaux. Empreinte du diff hors `docs/` des fichiers déjà suivis (`63e665b..364309a`) :
  `abc70e04…3cc5f2`, identique à la qualification ; les 14 fichiers nouveaux sont identiques aux
  sources qualifiées (`r9-dev/sources/`).
- *État au 06/12/2026, à la clôture (historique)* : HEAD `63e665b`, à jour avec son origine,
  aucun commit V4.4 ; 46 fichiers suivis modifiés et 15 non suivis (les 14 fichiers V4.4 et
  `docs/R9_PROTOCOLE_DEV.md`).

**Verdict : V4.4 CLÔTURÉE techniquement et documentairement**, sans réserve bloquante. Aucun
élément technique n'empêche la clôture.

Deux actions restent hors du périmètre de cette consolidation et ne bloquent pas la clôture :
- **Versionner V4.4.** Le code qualifié n'existe que dans l'espace de travail et dans l'archive
  `r9-dev/sources/`. Un commit relève de l'utilisateur ; il devra reproduire l'empreinte
  `abc70e04…` pour conserver la traçabilité des qualifications. **Fait le 07/12/2026** :
  commit `364309a…`, empreinte reproduite (voir « État Git »).
- **Archiver le plan directeur V1.** Le suivi y renvoie, mais il ne figure pas dans le dépôt.
  **Fait le 07/12/2026** : `docs/PLAN_DIRECTEUR_V1.md`, inclus dans le commit V4.4.

*Complément du 07/12/2026 — archivage du plan directeur V1.* Le plan est désormais versionné
dans `docs/PLAN_DIRECTEUR_V1.md`. L'archive reproduit à l'identique, depuis le journal de la
session du 18/11/2026, le texte original et l'historique de sa validation : les deux demandes
de précision, les amendements 1 (garde-fous V2.1 et G-M7) et 2 (empreinte sémantique,
V2.1-0), la validation et l'acte qui fixe D-1, D-2, D-4, D-5. Chaque bloc porte son SHA-256 ;
la comparaison octet par octet avec les messages sources est conforme pour les 7 blocs
(original : 324 lignes, `2d08fa61…`). Le périmètre non suivi passe de 15 à 16 fichiers avec
ce document. Il ne reste que le versionnement de V4.4, qui relève de l'utilisateur.
*(État historique du 07/12/2026, antérieur au commit V4.4 : voir le complément suivant.)*

*Complément du 07/12/2026 — versionnement de V4.4.* Sur autorisation de l'utilisateur, V4.4 est
versionnée par le commit `364309a1b86fa130f5694e28bdfcb6bab5a593d6` (62 fichiers, parent
`63e665b`). Ce commit est **local** : il n'est **ni poussé ni déployé**. L'empreinte du code
hors `docs/` reste `abc70e04…3cc5f2`, ce qui préserve la traçabilité des qualifications locales
et R9. Aucune action ouverte ne subsiste pour V4.4 ; le push et tout déploiement relèvent d'une
décision distincte de l'utilisateur. R9 reste à rejouer à la clôture de V4.5.
*(État historique du 07/12/2026, antérieur au push : voir le complément suivant.)*

*Complément du 07/12/2026 — push de V4.4.* Sur autorisation explicite de l'utilisateur, la
branche `claude/stoic-edison-8s0vhq` est poussée vers `origin` (`mouadhminee-bit/Gestion`), sans
forçage : avance rapide `63e665b..33800f8`. Le distant pointe sur
`33800f8e4c7571ee3810b4a60b5cfccbaaa63f05` et contient, dans l'ordre, `364309a` (V4.4) puis
`33800f8` (consolidation documentaire). Constaté avant et après le push : les autres branches
distantes sont inchangées, dont la branche de production Netlify
`claude/nexora-finance-platform-81blaa` (`5fd37c3`) et `nexora-dev` (`341f3da`). Déduction, non
mesurée : la production n'est pas redéployée, puisqu'elle se publie depuis sa propre branche
(`AUDIT_LOT1_CLOUD.md`, D10 ; `CODESPACES.md`, § 7). Un éventuel déploiement de branche dépend
d'un réglage Netlify qui n'a pas pu être vérifié (tableau de bord inaccessible). Aucun accès à
DEV ni à PROD, aucune modification de Supabase. V4.5 n'est pas commencée.

## Plan directeur V1 — V4.5 : gestion du compte utilisateur, développement et qualification locale (08/12/2026)

**Cadre.** Mission **exclusivement locale** : aucun commit, push, rebase, déploiement, accès à
NEXORA-DEV ou à PROD, migration, ni modification de la configuration Supabase distante. HEAD
initial `60bb7ff`. Ligne du plan directeur V1 : « **V4.5 Compte** : mot de passe oublié et
réinitialisation, section « Compte » dans les paramètres ». Le point **P56** (jeton d'accès
révoqué) est traité dans cette phase (transfert de la réserve 7 de V4.4). Aucune migration, aucune
dépendance modifiée ; SDK figé à 2.119.0. Preuves hors du dépôt : `/workspaces/nexora-n2/v4-5/`.

### Architecture

**Mot de passe oublié et réinitialisation** (`auth.ts`, `authCallback.ts`, `PasswordRecovery.tsx`,
`AuthScreen.tsx`, `CloudApp.tsx`).
- Lien « Mot de passe oublié ? » sous le formulaire de connexion. La demande
  (`resetPasswordForEmail`, flux PKCE) affiche **toujours le même message neutre**, que l'adresse
  existe ou non : aucune énumération des comptes. *(Correction de la revue du 08/12/2026 : un refus
  `over_email_send_rate_limit` du service, propre à un compte existant redemandé trop tôt, reçoit
  lui aussi ce message neutre ; voir « Revue technique ».)*
- Adresse de retour : `<origine><chemin>?nexora_flow=recovery`. Le marqueur sert **uniquement**
  à choisir le message en cas d'échec et à prendre l'abonnement `PASSWORD_RECOVERY`. Il n'ouvre
  rien à lui seul : sans échange PKCE réussi, aucune session.
- Retour du lien : l'ordre V3.7 est inchangé. L'échange PKCE a lieu pendant `initialize`, et le
  code **et** le marqueur sont retirés de l'adresse **avant** le montage du routeur.
  - `CloudBoot` ne s'abonne aux événements d'authentification que si l'adresse porte le code
    **et** le marqueur. Les autres démarrages, dont le test V3.7 « aucun abonnement pendant
    l'initialisation », sont strictement inchangés.
  - Messages dédiés :
    - « lien invalide, expiré ou déjà utilisé » ;
    - « ouvrez le lien dans le navigateur de la demande » (vérificateur PKCE absent).
- Session de réinitialisation : écran « Choisir un nouveau mot de passe » **à la place de
  l'espace**, **dans l'onglet où le lien a été ouvert**. Dans cet onglet, aucune donnée n'est
  chargée ni affichée avant l'enregistrement. La session ouverte par le lien est une session
  normale, stockée par le SDK : un autre onglet de l'application, ou une réouverture après la
  fermeture de l'onglet, ouvre l'espace sans nouveau mot de passe (réserve V45-4).
  - L'état « réinitialisation en attente » (identifiant de l'utilisateur seul) est gardé dans
    `sessionStorage` (`nexora.recoveryPending`) : une actualisation conserve l'écran.
  - Après l'enregistrement : `updateUser`, puis déconnexion des **autres** sessions
    (`scope: 'others'`), puis ouverture de l'espace.
  - « Annuler » ferme la session ouverte par le lien.
- Écart avec le SDK constaté et pris en compte : auth-js 2.119 gère plusieurs flux PKCE.
  - Le vérificateur de réinitialisation est stocké avec le suffixe `/recovery` (mesuré).
  - `sb_flow_id` n'est **pas** ajouté à l'adresse de retour, l'option expérimentale étant
    inactive (mesuré).
  - Le **dernier** lien demandé dans un navigateur est donc le seul utilisable dans ce navigateur.

**Section « Compte » des Réglages** (`Settings.tsx`, `CloudAccountCard`).
- Adresse du compte.
- Changement de mot de passe : mot de passe actuel, nouveau, confirmation.
  - Le mot de passe actuel est **vérifié par une connexion sur un client jetable**
    (`passwordCheck.ts`, stockage en mémoire, déconnexion `local` de ce seul client). Le serveur
    ignore `current_password` quand la réauthentification est désactivée : sans cette vérification,
    une session laissée ouverte suffirait à changer le mot de passe.
  - Contrôles avant envoi : champs requis, confirmation, nouveau ≠ actuel. La longueur minimale
    et la robustesse sont décidées par le service (`weak_password`), comme à l'inscription.
  - Cette vérification est **applicative** : le service ne l'impose pas. Une personne qui détient
    le jeton d'accès peut appeler `PUT /auth/v1/user` directement (réserve V45-9).
  - Le client jetable affiche dans la console l'avertissement « Multiple GoTrueClient
    instances » du SDK (avertissement, pas une erreur ; stockage distinct, aucune diffusion entre
    onglets).
  - Après le succès, les autres sessions sont fermées (`scope: 'others'`) et la session courante
    est conservée.
- « Se déconnecter de tous les appareils » (`scope: 'global'`, confirmation demandée). Le SDK
  révoque sur le serveur **avant** d'effacer la session locale : sans réseau, rien n'est effacé et
  une erreur est affichée.
- Hors ligne (espace de démarrage hors ligne, ou session passée hors ligne) : gestion du compte
  **désactivée avec explication** ; la déconnexion de l'appareil reste proposée.

**P56 — jeton d'accès révoqué** (`cloudWorkspace.ts`).
- Constat inchangé : PostgREST ne vérifie que la signature du jeton et l'accepte jusqu'à son
  expiration, même après révocation de la session (constaté de nouveau en V4.5).
- **Correction côté application** : vérification de la session auprès de l'Auth (`getUser`) :
  - **avant chaque écriture** (garde `requireSession`, en phase « en ligne ») ;
  - **avant chaque page de récupération** (`guardSource` : `pull_changes`).
- Vérifications dédoublonnées, avec une fenêtre de fraîcheur de **5 s comptée depuis l'envoi**
  (`SESSION_CHECK_FRESH_MS`). La reconnexion force une vérification neuve.
- Session refusée :
  - l'erreur `CloudSessionEndedError` est levée et **aucun lot n'est envoyé** ;
  - la synchronisation est arrêtée ;
  - la déconnexion locale (`verifySessionUser`) puis la suppression du cache (D6) suivent ;
  - message « session fermée : rien n'a été enregistré ».
- Vérification impossible (service injoignable) : `CloudOfflineError`, puis passage hors ligne et
  reconnexion ordonnée (V4.4).
- Un appareil inactif détecte la révocation à la synchronisation périodique suivante. Mesuré :
  45 s en navigateur, pour une période de 60 s.

### Tests applicatifs

- `npm run typecheck` : OK. `npm run build` : OK.
- `npx vitest run` : **78 fichiers, 2 141 / 2 141** après la revue (2 138 avant ; référence
  V4.4 : 75 / 2 080). Il y a 61
  tests de plus, répartis en 3 fichiers nouveaux :
  - `account.test.ts` (18) : saisies, demande et réinitialisation avec le vrai SDK
    (vérificateur `/recovery`, pas de `sb_flow_id`), changement de mot de passe, vérificateur
    jetable sur doubles et sur le simulateur ;
  - `sessionGuard.test.ts` (17) : vérification de session, gardes, intégration HTTP sur le
    simulateur PostgREST (révocation, déconnexion globale, `pull` gardé, service injoignable,
    fenêtre de fraîcheur, cache intact avant D6) ;
  - `AccountManagement.test.ts` (26, jsdom) : parcours complets dans la vraie `CloudApp`.
- Le simulateur PostgREST (`postgrestSimulator.ts`) gagne :
  - la révocation par `logout?scope=global` ;
  - `recover` : 200 pour une adresse inconnue ; pour un compte existant redemandé avant
    l'intervalle `recoverMinIntervalMs`, 429 `over_email_send_rate_limit`, comme GoTrue (ajout de
    la revue) ;
  - les mots de passe par compte ;
  - `PUT /auth/v1/user` (`weak_password`, `same_password`).
- **Évolution assumée de 6 tests V4.4** (`cloudConnectivity.test.ts`). Les journaux attendus
  comportent désormais la vérification de session avant l'écriture, et une session refusée
  produit `CloudSessionEndedError` au lieu d'une erreur d'écriture générique. Aucune assertion
  de comportement V4.4 n'est retirée.
- Les tests V3.7 (`CloudBoot.test.ts` notamment) sont **inchangés et passent**.

### Qualification en navigateur réel (pile locale, Chromium)

Build Cloud local `CloudApp-Cr6Ji0cA.js` (code **avant** la revue technique), GoTrue v2.197.0
local, courriels lus dans Mailpit. Correspondance avec le build final `CloudApp-BMBPBduG.js` : voir
« Correspondance des résultats avec le build final » dans « Revue technique ».
Comptes **fictifs** créés sur la pile locale uniquement. Banc
`v4-5/scripts/v45-navigateur.cjs`, résultat
`v4-5/resultats/v45-navigateur-2026-12-08T0108Z.json` : **63 PASS / 0 FAIL**.
- **R1–R8, réinitialisation** :
  - message neutre ;
  - adresse de retour marquée ;
  - vérificateur conservé dans ce navigateur ;
  - adresse inconnue : même message, aucun courriel ;
  - autre navigateur : message dédié, adresse nettoyée, aucune session ni requête de données ;
  - lien déjà utilisé ou altéré : « invalide, expiré ou déjà utilisé » ;
  - écran de réinitialisation sans aucune requête de données, conservé à l'actualisation ;
  - refus `weak_password` affiché ;
  - enregistrement : `PUT /user` puis `logout?scope=others`, données chargées ensuite ;
  - autre appareil : écriture refusée sans aucun `apply_changeset`, cache supprimé ;
  - ancien mot de passe refusé, nouveau accepté.
- **C1–C6, section « Compte »** :
  - mot de passe actuel erroné → refus, aucun changement envoyé ;
  - confirmation différente → aucune requête ;
  - succès : vérification jetable, puis `PUT /user`, puis `logout?scope=others` ;
  - session courante conservée ;
  - appareil inactif révoqué détecté en 45 s, sans `pull_changes` ni écriture, cache supprimé.
- **H0–H2, hors ligne** : gestion désactivée avec explication, puis rétablie au retour du réseau.
- **T1–T4, tous les appareils** :
  - « Annuler » n'envoie rien ;
  - `logout?scope=global` ;
  - cet appareil et les autres : écriture refusée, cache supprimé.
- **S** : aucune erreur JavaScript ; aucun secret dans les résultats (10 valeurs contrôlées).

**Non-régression V4.4 sur le build V4.5** (bancs V4.4 copiés à l'identique dans
`v4-5/non-regression-v44/`, empreintes des copies identiques aux originaux) :
- `v44-demarrage-immediat` **13 / 0**, `v44-demarrage-froid` **10 / 0**,
  `v44-qualification-finale` **50 / 0** : inchangés, sans adaptation.
- `v44-navigateur-r5` tel quel : **16 PASS / 1 FAIL**. L'échec est un **artefact du banc**, sans
  défaut de l'application.
  - Le banc bloque **tout** `GET /auth/v1/user` *avant* de cliquer sur l'écriture, pour retenir la
    reconnexion.
  - Avec P56, l'écriture attend précisément cette vérification : aucun lot ne part, l'identifiant
    du lot reste nul et la requête SQL du banc échoue.
- **Copie adaptée** `adapte-p56/v44-navigateur-r5-p56.cjs` (l'original n'est pas modifié) :
  - barrière posée **après** l'interception du lot (scénarios A et C) ;
  - en D, la vérification qui précède le lot passe avant la panne simulée ;
  - dans l'analyse des fenêtres, un `getUser` suivi d'un lot, ou d'un `pull` sans chargement
    complet, est la vérification P56 et n'ouvre pas de fenêtre.

  Aucune assertion V4.4 n'est retirée ni assouplie. Résultat : **64 / 0**.
- Un premier essai de la copie (**60 / 4**, journal conservé) utilisait une règle de fenêtres
  erronée : tout `getUser → pull` était classé comme vérification, alors qu'une reconnexion
  commence par `getUser → pull` (borne), puis les lectures. Tous les contrôles de comportement
  passaient déjà ; seuls les 4 contrôles d'ordre en dépendaient.
- Total : **137 contrôles, 0 échec**, comme la qualification finale de V4.4. Séquences mesurées
  (fenêtre qui résout le lot) :
  - A : `verif → apply │ getUser → pull → lecture×36 → pull → resolve` ;
  - B : `apply │ getUser → pull → lecture×36 → pull → resolve` ;
  - D : `verif → apply │ getUser ×2 (échecs) │ getUser → pull → lecture×36 → pull → resolve` ;
  - C : `verif → apply │ getUser` (refusé), puis écran de connexion, sans chargement, `pull` ni
    `resolve`.
- Constat P56 renouvelé (information) : PostgREST accepte encore le jeton révoqué (HTTP 200).

### Rejeu de R9 (préparation, sans exécution sur DEV)

Détail : `docs/R9_PROTOCOLE_DEV.md`, § 13. Outils et preuves dans
`/workspaces/nexora-n2/v4-5/r9-rejeu/`. Ce sont des copies adaptées : `r9-dev/` n'est pas modifié.
- **Garde-fou inchangé.** `GET /auth/v1/user` (vérification P56) y était déjà autorisé.
- **Phase 0 DEV adaptée.** Le compte `R9DEV` de V4.4 (uid `a549ea6a…`), conservé, doit être le
  seul compte de campagne. Son inventaire doit rester identique (nouveau contrôle du
  comparateur).
- **Jeton** : `AUTORISATION-R9-NEXORA-DEV-V45`. Le jeton V4.4 est refusé.
- **Mesures locales sur le code V4.5** (build `CloudApp-Cr6Ji0cA.js`, avant la revue ; refus
  rejoués sur le build final `CloudApp-BMBPBduG.js`) :
  - refus **18 / 18** (sous blocage réseau ; clé DEV factice), sur les deux builds ;
  - refus des lanceurs sans autorisation ;
  - **répétition enchaînée 45 / 45** et comparaison SQL **11 / 11**, avec un vrai code PKCE local :
    code retiré 3 ms avant le montage du routeur, routeur monté 4 ms après l'échange, aucune
    requête `/health` ;
  - garde-fous **11 / 11** ;
  - autotest du comparateur et de la phase 0 sur les relevés DEV de V4.4 (fichiers seulement) ;
  - `build-dev.sh` vérifié avec une clé factice (§ 13.3).
- **Non exécuté** : build DEV avec la vraie clé, contrôle à blanc DEV, campagne DEV.
  - Ces étapes attendent l'examen de V4.5 et une **nouvelle autorisation**.
  - *Mise à jour du 08/12/2026 : le prérequis V45-1 est levé sur DEV (« V45-1 et campagne
    V45-REC sur NEXORA-DEV ») ; le rejeu R9 lui-même reste à exécuter.*
  - *Mise à jour du 08/12/2026 : rejeu exécuté sur DEV, **PASS** (« Rejeu R9 sur NEXORA-DEV »).*
  - La clé publique DEV n'a pas été lue : le dossier `local/` n'a pas été touché.

### Limites et réserves

| # | Réserve | Justification | Impact | Phase | Autorisation |
|---|---|---|---|---|---|
| V45-1 | **Adresse de retour sur DEV et PROD** : `<origine>/?nexora_flow=recovery` doit être acceptée par la configuration Auth (même hôte que l'URL du site, ou motif de la liste des adresses autorisées), et le courriel doit la transmettre | **DEV : PASS (08/12/2026), qualification réelle comprise** : configuration d'URL relevée par l'utilisateur, validation lue dans le code de GoTrue v2.199.0 (version mesurée sur DEV) et mesurée en local, modèle « Reset Password » limité à `{{ .ConfirmationURL }}`, parcours réel V45-REC **44 / 0**, SQL **10 / 0** (« V45-1 et campagne V45-REC sur NEXORA-DEV »). **PROD : configuration non lue** | DEV : aucun. PROD (déduction du code, non mesurée) : si l'adresse est refusée, GoTrue renvoie vers l'URL du site **sans le marqueur** ; l'échange PKCE a lieu, mais l'écran « nouveau mot de passe » ne s'affiche pas et l'utilisateur est connecté sans avoir choisi de mot de passe (aucun accès indu : la session vient de son propre lien) | DEV : levée. **PROD : vérification préalable à tout déploiement de V4.5** | Lecture de la configuration Auth PROD (URL du site, adresses autorisées, modèle « Reset Password ») ; modification éventuelle |
| V45-2 | Lien utilisable **dans le navigateur de la demande** seulement, et seul le dernier lien demandé est valable | Propriété du flux PKCE (vérificateur local) ; auth-js 2.119 sans `sb_flow_id` | Message dédié affiché ; l'utilisateur refait la demande | Limite acceptée ; modèle `token_hash` = changement du modèle de courriel (configuration distante), à décider | Décision de l'utilisateur ; configuration distante |
| V45-3 | Expiration réelle d'un lien **non mesurée** (1 h en local) | Seuls un lien altéré et un lien déjà utilisé ont été mesurés ; ils empruntent le même chemin d'erreur (déduction) | Faible | V6.2 | — |
| V45-4 | L'écran de réinitialisation est une **barrière d'ergonomie**, pas de sécurité : il ne vaut que pour l'onglet où le lien a été ouvert ; un autre onglet, ou une réouverture après fermeture, ouvre l'espace avec la même session | La session vient du lien reçu par l'utilisateur lui-même (preuve de possession de l'adresse) | Aucun accès indu ; l'utilisateur peut rester sans mot de passe connu | Limite acceptée | — |
| V45-5 | **P56, fenêtre résiduelle côté application** : jusqu'à 5 s après une vérification réussie ; un appareil inactif détecte la révocation à la synchronisation suivante (≤ 60 s) | Compromis entre le coût (un `getUser` par cycle de synchronisation de 60 s, et avant une écriture si la dernière vérification date de plus de 5 s) et la latence de détection | Une requête directe à PostgREST avec un jeton révoqué reste acceptée jusqu'à l'expiration du jeton (1 h par défaut) : **seul un contrôle côté serveur peut l'empêcher** | **V6.2** (qualification de sécurité) | Modification serveur (RLS ou fonction de vérification de session) |
| V45-6 | **Appareil révoqué hors ligne** : l'accès en consultation hors ligne de 7 jours (V4.4) reste ouvert tant que l'appareil ne revient pas en ligne | Pas de vérification possible sans réseau | Consultation locale du cache seulement ; aucune écriture ; révocation appliquée au retour du réseau | Limite acceptée (décision V4.4) ; à réexaminer en V6.2 | — |
| V45-7 | Changement d'adresse e-mail et suppression du compte **non livrés** | Hors de la ligne V4.5 du plan directeur | — | V6 (RGPD) ou décision | — |
| V45-8 | R9 à rejouer sur NEXORA-DEV avec le code V4.5 | Arbitrage A de V4.4 ; mission locale | Aucun : **PASS sur DEV le 08/12/2026**, campagne **43 / 0**, SQL **11 / 0** (« Rejeu R9 sur NEXORA-DEV ») | **Levée** (08/12/2026) | Autorisation `AUTORISATION-R9-NEXORA-DEV-V45`, donnée et utilisée |
| V45-9 | Vérification du **mot de passe actuel côté application seulement** ; le service ne l'exige pas (réauthentification désactivée en local ; réglage DEV/PROD non lu) | La vérification serveur dépend d'un réglage Auth distant (« changement de mot de passe sécurisé ») | Avec un jeton d'accès volé, un attaquant peut changer le mot de passe sans connaître l'actuel, par l'API | **V6.2** (qualification de sécurité), avec le **contrôle du réglage Auth** « changement de mot de passe sécurisé » (Supabase `secure_password_change`) sur DEV puis PROD | Lecture puis modification éventuelle de la configuration Auth distante |
| V45-10 | La réponse neutre couvre aussi le **quota d'envoi** du projet (même code d'erreur) | Distinguer les deux cas révélerait l'existence du compte | Quota atteint : l'utilisateur ne reçoit pas de courriel et doit redemander plus tard | Limite acceptée ; quota à vérifier avec la configuration SMTP (V6) | — |

Le point **P56** du registre est mis à jour : traitement applicatif fait en V4.5, contrôle côté
serveur transféré en V6.2.

### Revue technique indépendante (08/12/2026)

Revue du diff réel de V4.5 (37 fichiers modifiés, 5 non suivis), sur demande de l'utilisateur,
avant toute décision de versionnement. Mission locale : aucun accès à DEV, PROD ou Supabase
distant, aucun commit.

**Défaut détecté et corrigé (mesuré).** **Énumération des comptes par « Mot de passe oublié ».**
- GoTrue répond `429 over_email_send_rate_limit` à un compte **existant** redemandé avant
  l'intervalle minimal d'envoi. Pour une adresse inconnue, il répond toujours `200`.
- L'application affichait « Trop de tentatives » dans le premier cas et le message neutre dans le
  second : deux demandes rapprochées révélaient l'existence du compte.
- Mesuré en navigateur réel sur le build qualifié `CloudApp-Cr6Ji0cA.js` (verdict « ÉNUMÉRATION
  POSSIBLE »).
- **Correction** (`requestPasswordReset`) : ce refus reçoit la réponse neutre. La limite par
  adresse IP (`over_request_rate_limit`), indépendante du compte, reste affichée.
- 3 tests ajoutés : unitaire, interface, et vrai SDK sur le simulateur, qui reproduit désormais
  l'intervalle de GoTrue. Ces 3 tests échouent quand la correction est retirée.
- Après correction, mesuré en navigateur réel (`CloudApp-BMBPBduG.js`) : 4 messages identiques,
  alors que le service répond toujours 429 à la seconde demande du compte existant (« AUCUNE
  ÉNUMÉRATION »).

**Écarts de documentation corrigés** (dans cette section) :
- « longueur minimale » était annoncée côté application : elle est décidée par le service ;
- la barrière de réinitialisation ne vaut que pour l'onglet du lien (V45-4 précisée) ;
- la vérification du mot de passe actuel est applicative seulement (nouvelle réserve V45-9) ;
- le coût de P56 était mal formulé (V45-5) ;
- commentaire périmé de `CloudAccountCard` (`Settings.tsx`) corrigé.

**Points vérifiés sans défaut.**
- **Ordre PKCE et routeur.** L'abonnement `PASSWORD_RECOVERY` n'est pris que pour un lien marqué ;
  le code et le marqueur sont retirés avant `setBoot`, donc avant le montage du routeur. L'attente
  d'une tâche (`nextTask`) n'existe que pour ce cas : les autres démarrages restent synchrones
  après l'initialisation, comme en V3.7.
- **Liens invalides, expirés, réutilisés ou ouverts ailleurs.** Aucune session sans échange PKCE
  réussi dans ce navigateur. Un lien d'un tiers ne peut pas connecter la victime à un autre
  compte, faute de vérificateur.
- **Sessions après changement de mot de passe.** `updateUser`, puis `logout?scope=others` ; un
  échec de ce second appel n'annule pas le changement, que le service fait déjà suivre de la
  révocation des autres sessions (mesuré, C5).
- **Déconnexion globale.** Révocation serveur avant l'effacement local ; sans réseau, erreur et
  rien d'effacé.
- **P56, couverture.** Toutes les méthodes d'écriture du dépôt passent par `requireSession`, y
  compris les formulaires d'édition T5 (`WITH_BASE_VERSIONS`). La résolution R5 a lieu après
  `check(true)`. Chaque `pull_changes` périodique passe par `guardSource`. Le chargement complet
  (connexion, reconnexion) et le rechargement après conflit suivent immédiatement une vérification.
  Aucun autre appel direct à Supabase dans l'application.
- **P56, cache, hors ligne et délai.** Une session refusée entraîne la déconnexion locale
  (`verifySessionUser`) puis la suppression du cache (D6), mesurée (R7, C5, T3). Hors ligne, la
  garde de connectivité refuse avant tout envoi. La fenêtre de 5 s est comptée depuis l'envoi, et
  elle est remise à zéro sur un échec (tests `sessionGuard.test.ts`).
- **Protection applicative et protection serveur.** La protection est **applicative** :
  l'application cesse d'utiliser un jeton révoqué. Le jeton reste accepté par PostgREST en
  requête directe jusqu'à son expiration : c'est la protection **serveur**, affectée à V6.2
  (réserve V45-5).
- **Non-régression.** Changements limités à V3.7 (`CloudBoot`, abonnement conditionnel), V4.2
  (source gardée), V4.4 (vérification forcée en reconnexion, passage hors ligne si la session est
  invérifiable). V4.3 (conflits) n'est pas modifiée. Les 6 tests V4.4 adaptés ne changent que le
  type d'erreur attendu (plus précis) et le journal : aucun décompte de lots envoyés ou appliqués
  n'est modifié.

**Correspondance des résultats avec le build final** (`CloudApp-BMBPBduG.js`, code
`0c95f547…`, archive `28263444…`) :

| Résultat | Build mesuré | Valeur pour le build final |
|---|---|---|
| Suite `npm run check` 2 141 / 2 141 | Code final | Mesuré |
| Banc navigateur V4.5 63 / 0 | `Cr6Ji0cA`, puis `BMBPBduG` | **Mesuré sur le build final** |
| Vérification de l'énumération (« AUCUNE ÉNUMÉRATION ») | `BMBPBduG` | Mesuré |
| Refus du rejeu R9 18 / 18 | `Cr6Ji0cA`, puis `BMBPBduG` | **Mesuré sur le build final** |
| Non-régression V4.4 (137 contrôles) | `Cr6Ji0cA` | Déduit : `CloudApp` et tous les fragments sauf `auth` identiques ; la fonction corrigée n'est pas appelée par ces bancs |
| Répétition R9 locale 45 / 45, SQL 11 / 11, garde-fous 11 / 11 | `Cr6Ji0cA` | Déduit, même justification (`recover` bloqué par le garde-fou) |

**Requalification proportionnée à la correction.**
- `npm run check` : 78 fichiers, **2 141 / 2 141**, typage et build réussis.
- Build local de revue comparé au build qualifié, noms de fichiers normalisés. Seul le fragment
  `auth` (la fonction corrigée, avec le renommage du minificateur) et le tampon de `sw.js`
  diffèrent ; `CloudApp` et tous les autres fragments ont un contenu identique.
- Banc navigateur V4.5 rejoué tel quel sur le build final : **63 / 0**. Il couvre la fonction
  modifiée et le fragment partagé.
- Non rejoués, faute de changement qui le justifie : les 137 contrôles V4.4 et la répétition R9
  locale (45/45, SQL 11/11). Ils n'utilisent pas la demande de réinitialisation, et leur code est
  identique.
- Archive des sources refaite (`v4-5/sources/`, `28263444…` ; l'ancienne est conservée dans
  `sources/avant-revue/`). Le build construit depuis l'archive est identique octet pour octet au
  build final.
- Outils du rejeu R9 pointés sur le build final ; refus avant réseau **18 / 18**.
- Empreinte du code hors `docs/` (fichiers suivis modifiés) : `0c95f547…` (avant la revue :
  `272f3e60…`).

**Fichiers du dépôt** (37 modifiés, 5 non suivis ; aucun script de qualification ni artefact
temporaire dans le dépôt, ils sont tous sous `/workspaces/nexora-n2/v4-5/`) :

| Catégorie | Fichiers |
|---|---|
| Code produit (11) | `AppContext.tsx`, `Toast.tsx`, `auth.ts`, `cloudWorkspace.ts`, `passwordCheck.ts` (nouveau), `AuthScreen.tsx`, `CloudApp.tsx`, `PasswordRecovery.tsx` (nouveau), `authCallback.ts`, `useCloudSession.ts`, `Settings.tsx` |
| Tests et support de test (5) | `account.test.ts`, `sessionGuard.test.ts`, `AccountManagement.test.ts` (nouveaux), `cloudConnectivity.test.ts`, `postgrestSimulator.ts` |
| Traductions (24) | `src/i18n/locales/*.ts` (31 clés) |
| Documentation (2) | `SUIVI_TECHNIQUE.md`, `R9_PROTOCOLE_DEV.md` |

Contrôles sur le dépôt :
- **Aucun secret** dans le diff : seuls des mots de passe factices de tests.
- `PLAN_DIRECTEUR_V1.md` non modifié.
- Fichiers ignorés présents : antérieurs à V4.5, sauf `dist/` (build régénéré) et le cache de
  version de la CLI.

**Intégrité des preuves antérieures.**
- 192 manifestes sont conformes depuis leur dossier.
- 6 sont conformes depuis leur dossier de base : les listes de builds et de sources de `r9-dev/`,
  et `v4-1`.
- 1 liste de build V4.4 porte sur un build non enregistré (`avant-correctif`), ce qui est
  documenté dans son README. La liste du build final V4.4 est conforme au build
  `r9-dev/build/build-local`.
- `v3-7/SHA256SUMS.txt` présente l'écart déjà expliqué à la clôture de V4.4.
- `r9-dev/` est intact. Le compte `R9DEV` de DEV n'a pas été consulté.

**Conclusion de la revue.** Après la correction, **V4.5 est techniquement prête pour la revue
finale et le versionnement** : aucun défaut ouvert de l'application. Restent les réserves déjà
connues, dont deux demandent une qualification sur DEV (R9, V45-1), une lecture de configuration
distante (V45-9) et une affectation à V6.2 (V45-5, V45-9). Aucun commit ; HEAD `60bb7ff`.

### Préparation de la clôture (08/12/2026)

Vérifications finales demandées par l'utilisateur après la revue, en local seulement (aucun commit,
push, déploiement ni accès à DEV, PROD ou Supabase distant).
- **Documentation alignée** :
  - description du simulateur (`recover` répond 429 comme GoTrue) ;
  - build de chaque résultat précisé (tableau « Correspondance des résultats avec le build final ») ;
  - V45-1 affirmée comme vérification **préalable** au rejeu R9 sur DEV et à tout déploiement
    (aussi dans `R9_PROTOCOLE_DEV.md`, § 13.4) ;
  - V45-9 affectée explicitement à V6.2 et au contrôle du réglage Auth
    `secure_password_change` ;
  - ordre du tableau des réserves rétabli.
- **Code = build qualifié = archive (mesuré)** :
  - empreinte du code hors `docs/` inchangée (`0c95f547…`) ;
  - 349 des 351 fichiers de l'archive `28263444…` sont identiques à l'espace de travail, et aucun
    fichier n'est en plus ou en moins ; seuls les deux documents modifiés depuis diffèrent (les
    319 fichiers hors `docs/` sont tous identiques) ;
  - nouveau build de contrôle identique octet pour octet au build qualifié
    (`CloudApp-BMBPBduG.js`, 85 fichiers).
- **Dépôt** :
  - 37 fichiers modifiés et 5 non suivis, tous de V4.5 ;
  - traductions : 31 clés ajoutées par langue, aucune ligne retirée ;
  - aucun secret (jetons, clés de la pile locale, adresses de projet) ;
  - index vide ;
  - commits V4.4 (`364309a`, `33800f8`, `60bb7ff`) ancêtres intacts de HEAD, `git fsck` sans
    erreur ;
  - `PLAN_DIRECTEUR_V1.md` non modifié.
- **Commit V4.5 préparé, non créé** : il attend l'accord de l'utilisateur. *(Créé ensuite sur
  autorisation : `8cba568`, voir « V45-1 et campagne V45-REC sur NEXORA-DEV ».)*

### V45-1 et campagne V45-REC sur NEXORA-DEV (08/12/2026)

**Cadre.** Autorisations explicites et successives de l'utilisateur :
- lecture et vérification de la configuration Auth de DEV (V45-1) ;
- lecture du modèle « Reset Password » ;
- préparation, puis exécution d'une campagne ciblée avec le jeton
  `AUTORISATION-V45-RECUPERATION-NEXORA-DEV`, distinct de celui de R9.

Aucune modification de configuration, aucun accès à PROD, aucun rejeu R9, aucun commit pendant
ces étapes.

**Versionnement préalable.** Commit V4.5 `8cba568` (parent `60bb7ff`), créé sur autorisation : 42
fichiers, identiques aux empreintes préparées ; empreinte du code hors `docs/` `0c95f547…`. Commit
local, non poussé à cette date.

**1. Configuration Auth de DEV (V45-1).**
- **Lecture** : aucun jeton de gestion Supabase dans l'environnement. `GET /auth/v1/settings` (clé
  `anon`) ne contient aucun réglage d'URL (mesuré). Les réglages d'URL ont été **relevés par
  l'utilisateur** dans le tableau de bord :
  - URL du site : l'adresse du Codespace de développement (port 5173) ;
  - adresses autorisées : `https://<codespace>-5173.app.github.dev/**` et `http://localhost:5173/**`.
- **Version de l'Auth DEV** : GoTrue **v2.199.0** (mesuré, `/auth/v1/health`).
- **URL de retour de V4.5** (code) : origine + chemin (`/`, `HashRouter`) + `?nexora_flow=recovery`,
  soit `http://localhost:5173/?nexora_flow=recovery` (local, R9, V45-REC) ou
  `https://<codespace>-5173.app.github.dev/?nexora_flow=recovery` (Codespaces).
- **Validation par GoTrue v2.199.0** (code source lu : `IsRedirectURLValid`, `GetReferrer`,
  `prepPKCERedirectURL`) :
  - même validation à la demande (`/recover`) et au clic (`/verify`) ;
  - repli sur l'en-tête `Referer`, puis sur l'URL du site ;
  - motifs comparés à l'URL complète, paramètres compris, fragment exclu ;
  - `code` ajouté aux paramètres existants.
- **Mesure locale de cette validation** (code copié tel quel, `gobwas/glob v0.2.3`) : les deux URL
  sont acceptées, avec le marqueur et avec `code` ; un autre port, un autre Codespace, le
  Codespace en `http` et un hôte piégé sont refusés ; le marqueur est conservé après l'ajout du
  code.
- **Modèle « Reset Password »** (copie de l'utilisateur) : objet « Reset your password », un seul
  lien `{{ .ConfirmationURL }}`, ni `{{ .SiteURL }}` ni `{{ .TokenHash }}`.
- **Dépendance** : l'URL du site désigne le Codespace actuel. S'il est supprimé ou renommé, l'URL du
  site et son motif devront être mis à jour (sans effet sur `localhost:5173`).

**2. Campagne V45-REC (exécutée et mesurée le 08/12/2026, 23:11 UTC).**
- **Outils** : `/workspaces/nexora-n2/v4-5/v45-recuperation-dev/` (protocole `PROTOCOLE.md`),
  dérivés de `r9-rejeu/scripts/` ; `r9-dev/` et `r9-rejeu/` ne sont pas modifiés.
- **Garde-fou**, appliqué avant chaque envoi ; un blocage arrête la campagne :
  - 1 `recover` au plus, avec le retour **exact** marqué ;
  - 1 lien de confirmation et 1 lien `recovery` au plus, 2 échanges PKCE ;
  - 1 `PUT /auth/v1/user` au plus, **mot de passe seul** ;
  - 1 `logout?scope=others` au plus, **après** un PUT réussi ;
  - `scope=global`, toute écriture de données et tout autre compte : bloqués.
- **Répétition locale préalable** : campagne **41 / 0**, SQL **11 / 0** ; refus avant réseau
  **20 / 20** ; garde-fous injectés **12 / 12** ; build DEV à clé factice et contrôle à blanc
  **5 / 5**.
- **Build DEV**, correspondance avec le code qualifié :
  - construit depuis l'archive `28263444…`, dont les 319 fichiers hors `docs/` sont **identiques au
    commit `8cba568`** (vérifié fichier par fichier) ;
  - reproductible (deux constructions identiques, 85 fichiers), seule URL intégrée NEXORA-DEV ;
  - module `CloudApp-DKn_2RwZ.js`, empreinte de la liste `7692c17a…`. Le nom diffère du build local
    `CloudApp-BMBPBduG.js` parce que l'URL et la clé intégrées diffèrent ;
  - build servi identique (85 / 85) ; contrôle à blanc **5 / 5**, sans connexion.
- **Résultat : navigateur 44 / 0, SQL 10 / 0.**

| Étape | Mesuré sur DEV |
|---|---|
| Préalables | GoTrue v2.199.0 ; Mailtrap lisible |
| Inscription du compte dédié | Défi S256, retour `localhost:5173/` ; lien de confirmation `type=signup`, jeton `pkce_` ; session ouverte, puis déconnexion locale (204) |
| Second appareil | Connecté avec le mot de passe initial |
| Demande | 1 `POST /recover`, défi S256, retour `http://localhost:5173/?nexora_flow=recovery` ; message neutre ; vérificateur `/recovery` dans ce navigateur |
| Courriel, avant ouverture | Objet « Reset your password » ; **un seul lien**, vers `/auth/v1/verify` ; `type=recovery` ; jeton `pkce_` ; `redirect_to` **exact**, marqueur compris |
| Ouverture du lien | Retour avec `code` **et** le marqueur, sans jeton dans l'adresse ; échange PKCE 200 (83 ms) ; code et marqueur retirés **3 ms avant** le montage du routeur ; écran « Choisir un nouveau mot de passe » ; **aucune** requête de données ; écran conservé à l'actualisation |
| Enregistrement | Confirmation différente refusée sans envoi ; `PUT /auth/v1/user` 200, **puis** `logout?scope=others` 204 ; espace ouvert, session courante conservée ; message de confirmation affiché ; données lues seulement après |
| Révocation et mots de passe | Second appareil : vérification de session **403**, retour à la connexion, session et cache supprimés, aucune requête de données ; ancien mot de passe refusé (**400**) ; nouveau accepté ; déconnexion finale 204 |
| Fin | 0 requête bloquée, plafonds respectés, 0 erreur JavaScript, module Cloud attendu |

- **Inchangé hors du compte dédié** (relevés SQL en lecture seule, avant et après) :
  - 9 comptes (empreinte), dont les 8 comptes connus (empreintes de leurs données) ;
  - `R9DEV` (`a549ea6a…`), ligne identique, dernière connexion comprise, et son inventaire
    (41 lignes) ;
  - 6 sessions (empreinte) ;
  - 295 lignes métier (empreinte) ;
  - schéma : 20 lignes de structure, identiques à la référence T5 ;
  - totaux : utilisateurs 9 → 10, sessions 6 → 6, jetons actifs 6 → 6, flux PKCE 0 → 0.
- **État final du compte dédié** `v45rec-…` (`d492b489…`) : confirmé, 1 identité, 0 session,
  0 jeton actif, 0 flux PKCE en attente, 0 lot ; jeton de récupération consommé ;
  `recovery_sent_at` remis à NULL par `UpdatePassword` (code de GoTrue v2.199.0 lu ; mesuré en
  local) ; 1 ligne `profiles`. Le journal d'audit de l'Auth n'est pas conservé en base sur DEV :
  ce critère n'y est pas applicable (en local : 1 `user_recovery_requested`, 1
  `user_updated_password`).
- **Compte dédié, après le test** :
  - identifiants dans `v45-recuperation-dev/compte/compte-v45rec-dev.env` (mode 600, hors du
    dépôt, hors des manifestes), avec `ETAT=reinitialise` et le **nouveau** mot de passe seul ;
  - compte réservé aux qualifications du parcours de récupération (V6.2 : V45-3, V45-9), jamais
    utilisé pour R9 ni pour des données ;
  - sans effet sur le rejeu R9 : préfixe `v45rec-`, aucune session ; la phase 0 de R9 ne compte
    que les comptes `r9dev-` ;
  - suppression éventuelle : décision de l'utilisateur (modification de données DEV).
- **Preuves** : `v45-recuperation-dev/campagne/` (manifeste `campagne/SHA256SUMS`, 8 fichiers) ;
  journal enchaîné `preparation/execution-dev.out` ; manifeste global du dossier. **Aucun secret**
  dans les sorties : adresse et mots de passe du compte, clé `anon`, mot de passe SQL, jeton
  Mailtrap et jetons `pkce_` contrôlés, 0 occurrence. Le lien est consigné avec son jeton masqué.
- **Non couvert** :
  - PROD ;
  - l'expiration réelle d'un lien (V45-3) ;
  - le réglage « changement de mot de passe sécurisé » de DEV (V45-9), non lu. Le PUT a été accepté
    sans nonce sur une session de moins de 24 h, ce que GoTrue v2.199.0 permet même avec ce réglage
    actif (code lu) : la mesure ne tranche pas V45-9.

**Conclusion.** **V45-1 : PASS sur DEV**, qualification réelle comprise. **V45-REC : PASS.** Le
parcours « Mot de passe oublié » de V4.5 est qualifié de bout en bout sur NEXORA-DEV. Aucun autre
compte, aucune donnée métier et aucun élément du schéma n'ont changé.

### Rejeu R9 sur NEXORA-DEV (08/12/2026)

**Cadre.** Autorisation explicite de l'utilisateur, jeton `AUTORISATION-R9-NEXORA-DEV-V45`, DEV
seulement. Le protocole a été exécuté tel que décrit dans `R9_PROTOCOLE_DEV.md`, § 13.4 :
- build DEV ;
- contrôle à blanc ;
- procédure enchaînée (phase 0 en lecture seule, campagne R9-1 à R9-6, relevés après,
  comparaisons, manifeste).

Il n'y a eu aucune nouvelle tentative ni aucun arrêt, aucun accès à PROD, aucun changement de
schéma ou de configuration Supabase, aucun commit et aucun push.

**Protocole et outils inchangés** (mesuré) :
- les 14 fichiers de `r9-rejeu/scripts/` sont conformes à leur manifeste, vérifié par chaque
  lanceur, et au manifeste `v4-5/SHA256SUMS` de la clôture ;
- les outils et preuves de V4.4 (`r9-dev/`) sont conformes à leurs manifestes, et aucun fichier n'y
  a été créé ou modifié ;
- le garde-fou n'est pas assoupli : `recover` et `PUT /auth/v1/user` restent bloqués.

**Build (mesuré).**
- Construit deux fois depuis l'archive `28263444…`, dont les 319 fichiers hors `docs/` sont
  identiques au commit `8cba568` : build reproductible, 85 fichiers.
- Seule URL intégrée : NEXORA-DEV.
- Module `CloudApp-DKn_2RwZ.js` ; liste des empreintes du build `f1f0e906…`, **identique au build
  de V45-REC**.
- Contrôle à blanc : **4 / 4**, aucune requête vers DEV ni vers Mailtrap.

**Campagne (mesurée le 08/12/2026, de 23:33:00 à 23:33:39 UTC) : 43 PASS / 0 FAIL**, le même total
que R9 sur DEV en V4.4.

| Étape | Mesuré sur DEV |
|---|---|
| Phase 0 (lecture seule) | Structure identique à la référence T5 (20 lignes) ; `r9dev=1`, compte V4.4 `a549ea6a…` sans session ni jeton ; 10 utilisateurs, 6 sessions, 6 jetons actifs, 0 flux PKCE |
| Préalables et build servi (6) | GoTrue v2.199.0 ; Mailtrap lisible ; URL et clé intégrées ; module `CloudApp-DKn_2RwZ.js` ; 85 / 85 fichiers servis identiques |
| R9-1, liens invalides (4) | Code sans vérificateur, lien expiré, route protégée sans lien : écran de connexion, adresse nettoyée avant le montage du routeur, aucune requête API |
| R9-2, inscription et vrai PKCE (12) | Route protégée sans session : connexion ; défi S256, retour `http://localhost:5173/` vérifié **avant** ouverture ; lien `type=signup`, jeton `pkce_` ; échange PKCE 200 ; code retiré **3 ms avant** le montage du routeur, routeur monté **4 ms après** l'échange ; 0 requête `/health` ; session ouverte |
| R9-3, accueil et synchronisation (3) | Solde affiché ; 4 lots, tous `applied` ; cache égal au serveur sur 18 tables |
| R9-4, restauration de session (4) | `getUser` avant la première lecture de données ; instantané identique après rechargement ; nouveau contexte sans session : connexion |
| R9-5, deux onglets (2) | Déconnexion `local` 204 propagée ; second onglet revenu à la connexion ; cache supprimé |
| R9-6, isolation de S2 (8) | Aucune donnée de la campagne dans l'interface, le cache ou l'API de S2 (0 ligne étrangère sur 18 tables) ; données de S2 inchangées ; déconnexion 204 |
| Fin (4) | 0 requête bloquée, plafonds respectés ; 0 erreur JavaScript ; module Cloud attendu chargé |

**Comparaison SQL avant / après : 11 PASS / 0 FAIL** (mesurée).
- **Identiques avant et après** :
  - comptes hors R9 : 9, même empreinte, **compte V45REC compris** ;
  - sessions hors R9 et S2 : 6 ;
  - données métier hors R9 : 255 lignes ;
  - les 8 comptes connus ;
  - sessions de S2 : 0 ;
  - inventaire du compte R9DEV de V4.4 ;
  - schéma : 20 lignes, migrations, fonctions et empreintes RLS, droits et fonctions comprises.
- **Totaux** : utilisateurs 10 → 11 ; sessions 6 → 6 ; jetons actifs 6 → 6 ; flux PKCE 0 → 0.
- **Nouveau compte de campagne** `r9dev-…` (`3405974c…`) : confirmé, 0 session, 0 jeton, 0 flux,
  4 / 4 lots appliqués, inventaire de 41 lignes, aucune suppression.
- **S2** : seule sa dernière connexion change, comme le prévoit le protocole.

**Contrôle complémentaire du compte V45REC** (mesuré, lecture seule, outils de V45-REC) :
- les lignes du compte dédié, de son journal et de ses données sont **identiques** à l'état de fin
  de V45-REC ;
- les écarts des totaux s'expliquent tous par le nouveau compte R9DEV : +1 utilisateur ; +41 lignes
  métier, 295 → 336.

**Comptes de campagne conservés sur DEV** : `R9DEV` de V4.4 (`a549ea6a…`), `R9DEV` de V4.5
(`3405974c…`) et V45REC (`d492b489…`). Aucun n'a de session. Leur sort fera l'objet d'une décision
distincte de l'utilisateur (décision A6).

**Preuves** (`/workspaces/nexora-n2/v4-5/r9-rejeu/`) :
- `campagne/` : journal enchaîné, résultats, relevés SQL avant et après ; manifeste
  `campagne/SHA256SUMS` (8 fichiers, `6001d3c1…`) ;
- `controle-v45rec/` : relevé complémentaire, avec son manifeste (`839768c6…`) ;
- `preparation/` : `build-dev-20261208T233220Z.out`, `controle-a-blanc/blanc-dev-20261208T233251Z.txt`,
  `execution-dev.out` ;
- manifeste complémentaire `SHA256SUMS-execution-dev-20261208` (20 fichiers, `0b9bb253…`) ;
- identifiants du nouveau compte dans `r9-rejeu/compte/` (mode 600, hors manifestes).

Les manifestes antérieurs n'ont pas été modifiés et sont vérifiés conformes : `v4-5/SHA256SUMS`,
`r9-dev/` et `v45-recuperation-dev/`. **Aucun secret** dans les preuves : clé `anon`, mot de passe
SQL, jeton Mailtrap, identifiants du compte de campagne et de S2, jetons `pkce_` et JWT contrôlés,
0 occurrence.

**Déductions, non mesurées.**
- R9 ne couvre ni la réinitialisation, qualifiée séparément par V45-REC, ni le mode hors ligne D4,
  qualifié en local en V4.4.
- La tentative d'intrusion en écriture de l'étape 9 de V3.7 n'est toujours pas reprise (décision C).
  La RLS est inchangée depuis T5, ce que confirme la comparaison du schéma.

**Conclusion.** **R9 (V45-8) : PASS sur DEV avec le code V4.5 ; réserve levée.**

### Verdict — clôture de V4.5 (08/12/2026)

**V4.5 est CLÔTURÉE techniquement et documentairement**, sur autorisation de l'utilisateur, sans
réserve bloquante.

**Périmètre livré**, comparé à la ligne V4.5 du plan directeur V1 (« Compte : mot de passe oublié
et réinitialisation, section « Compte » dans les paramètres ») :
- mot de passe oublié et réinitialisation ;
- section « Compte » : changement de mot de passe, déconnexion de tous les appareils ;
- P56 traité côté application (vérification de session avant chaque écriture et chaque page de
  `pull_changes`).

**Validations.**
- **Locales** (mesurées) : qualification complète, revue indépendante (défaut d'énumération
  corrigé) ; garanties V3.7, V4.2, V4.3 et V4.4 préservées.
- **DEV** (mesurées) :
  - V45-1 : PASS sur DEV ;
  - V45-REC : PASS (navigateur 44 / 0, SQL 10 / 0) ;
  - R9 / V45-8 : PASS (campagne 43 / 0, SQL 11 / 0).
  Le même build (`CloudApp-DKn_2RwZ.js`), construit depuis le code du commit `8cba568`, a servi
  aux deux campagnes.

**Affectation des réserves.**

| Réserve | État |
|---|---|
| V45-1 | **PASS sur DEV**. **PROD : configuration Auth à vérifier avant tout déploiement de V4.5** |
| V45-8 (R9) | **PASS sur DEV**, levée |
| V45-5 (P56 côté serveur), V45-9 (mot de passe actuel côté serveur, réglage `secure_password_change`) | **Affectées à V6.2**, non résolues |
| V45-2, V45-3, V45-4, V45-6, V45-7, V45-10 | **Limites acceptées** |

**Portée de la clôture au regard du plan directeur V1.**
- **Fait** : la clôture porte sur l'étape V4.5, comme pour V4.4 : les deux éléments de sa ligne
  sont livrés et qualifiés.
- **Fait** : le plan ne fixe de critères mesurables (§ 7, « Synchronisé multi-appareils ») qu'à la
  clôture de la **phase V4**.
- **Non fait** : ces critères n'ont pas été réévalués de façon consolidée dans cette mission. La
  clôture de la phase V4 n'est donc **pas** déclarée ici.

**Hors du périmètre de la clôture** (décisions distinctes de l'utilisateur) :
- vérification V45-1 sur PROD, préalable à tout déploiement ;
- sort des comptes de campagne conservés sur DEV ;
- push et déploiement.

**État Git.**
- Commits **locaux, non poussés** : `8cba568` (V4.5, 42 fichiers) et `f08d4f4` (documentation
  V45-1 et V45-REC).
- La présente consolidation documentaire n'est pas encore versionnée.
- *(État historique du 08/12/2026, avant le commit `350b337` et le push : voir le complément
  suivant.)*

Aucune migration, aucune dépendance modifiée. Preuves : `/workspaces/nexora-n2/v4-5/` (manifeste
`SHA256SUMS`), `v45-recuperation-dev/` et `r9-rejeu/` (manifestes propres).

*Complément du 08/12/2026 — push de V4.5.* Sur autorisation explicite de l'utilisateur, la
branche `claude/stoic-edison-8s0vhq` est poussée vers `origin` (`mouadhminee-bit/Gestion`) à
23:48 UTC, sans forçage : avance rapide `60bb7ff..350b337`. Le distant pointe sur
`350b33771bfdefe7a13a88631ff65b2320c2abe4` et contient, dans l'ordre, `8cba568`, `f08d4f4` et
`350b337`. Constatations faites juste après le push :
- les autres branches distantes sont inchangées : `claude/nexora-finance-platform-81blaa`
  (`5fd37c3`) et `nexora-dev` (`341f3da`) ; aucun tag ;
- 0 contrôle et 0 statut de commit sur `350b337` ; aucun workflow GitHub Actions dans le dépôt.

Il s'agit d'une publication GitHub seulement : aucun déploiement, aucun accès à DEV, à PROD ni à
Supabase. Netlify n'est plus utilisé par l'utilisateur ; son fichier `netlify.toml` est resté
inchangé.

## Plan directeur V1 — Clôture de la phase V4 (09/12/2026)

**Cadre.** Audit indépendant, en lecture seule, de la phase V4 (V4.1 à V4.5) au regard des
critères du plan directeur V1 (§ 7, jalon « Synchronisé multi-appareils », clôture de V4 au § 3).
- Aucune campagne n'a été relancée.
- Aucun accès réseau, à DEV, à PROD ni à Supabase.
- Aucune modification du code.
- Seule vérification active : l'intégrité locale des **24 manifestes de preuves V4**, tous
  conformes. Les deux manifestes `v4-1/resultats/*` le sont depuis leur dossier de base, comme
  déjà documenté.
- La clôture est consignée sur autorisation de l'utilisateur.

**Critères du § 7, évalués un par un.**

| # | Critère | Sous-phase | Preuves principales (mesurées) | Statut |
|---|---|---|---|---|
| 1 | Une création sur A apparaît sur B (ouvert) en ≤ 60 s sans rechargement | V4.2 (+ V4.1) | **DEV**, P57 : A1, minuterie seule, cas le plus défavorable, **49 859 ms**. **DEV**, B1 : retour au premier plan réel, reprise en 12 à 20 ms ; création en 44 495 ms. P55 : 88 / 88 | **PASS WITH LIMITATIONS** |
| 2 | Suppressions propagées | V4.2 | **DEV**, P57 : A3 en 350 ms, E2 en 253 ms, dans les deux sens. **DEV**, B1 : V2 en 176 ms. 0 doublon, 0 perte, versions du cache = serveur | **PASS WITH LIMITATIONS** |
| 3 | Écriture concurrente : conflit affiché, 0 perte | V4.3, T5 | **DEV**, P62 : **22 / 22** (K1 à K4 : 409, lot entier refusé, aucune fusion, message, aucune perte ni réactivation). **DEV**, T5 : **61 / 0** (écrasement silencieux corrigé, refus par le serveur, aucune écriture partielle). P63 non reproduit | **PASS WITH LIMITATIONS** |
| 4 | Hors ligne : lecture OK, écriture refusée avec message | V4.4 | **Local**, pile Supabase réelle, Chromium : **137 contrôles, 0 échec** (lecture depuis le cache, démarrage à froid sans réseau, refus `cloud.offline.write` sans requête d'écriture, consultation seule en session). Sur le build V4.5 : **137 / 0** | **PASS WITH LIMITATIONS** |
| 5 | Au retour du réseau, lot en attente appliqué ou abandonné, jamais en double | V4.4 (R5) | **Local** : scénarios R5 A à D. Appliqué : version +1 une seule fois, puis `replayed`. Perdu : `abandoned`. Un seul `resolve`, jamais renvoyé ; mutations détectées. **DEV**, P62 K6 (client V4.3) : `abandoned`, puis un seul enregistrement. Sur le build V4.5 : banc R5 **64 / 0** | **PASS WITH LIMITATIONS** |

**Bilan des statuts** : 0 PASS, **5 PASS WITH LIMITATIONS**, 0 NOT DEMONSTRATED, 0 FAIL.

**Limites, toutes documentées et acceptées ou affectées.**
- **Critères 1 à 3** :
  - Chromium seulement (V6.3) ;
  - mesurés avec les clients V4.2, V4.3 et T5. Sur le code final, ils sont couverts par
    `CloudSync.test.ts` (23 tests) et `conflicts.test.ts` (18 tests), inchangés depuis `13ca296`,
    et par R9 sur DEV avec le build V4.5 (cache = serveur, lots appliqués, deux onglets,
    isolation) ;
  - pagination au-delà de 1 000 lignes non exercée sur DEV (qualifiée en local ; suites hébergées
    V6.1) ;
  - *déduction, non mesurée* : la vérification de session P56 ajoute un appel Auth par cycle de
    synchronisation, dans la marge de 10 s laissée par la période de 50 s (R1).
- **Critère 3** :
  - qualification hébergée complète des suites SQL et HTTP en V6.1 (réserve R3) ;
  - traductions : P61 (V6) ;
  - limite T5 « budgets des mois suivants » (propagation) **sans phase affectée** : voir les
    points à décider ci-dessous.
- **Critères 4 et 5** :
  - non mesurés sur NEXORA-DEV. Le hors ligne sur vrais appareils et vrais réseaux est affecté à
    **V6.3** (réserve 14 de V4.4), ce que prévoit le plan (V6.3 : « hors ligne ») ;
  - Firefox et Safari : V6.3 ;
  - limites acceptées par V4.0 : C0, horloge locale, cache en clair et persistance non garantie,
    renouvellements du SDK hors ligne ;
  - décision F : un doublon métier reste possible par ressaisie avant le chargement. Le **lot**
    n'est jamais appliqué deux fois.

**Cohérence de V4.1 à V4.5** (constatée dans les documents et dans Git) :
- **Empilement sans contradiction** :
  - `pull_changes` (V4.1) ;
  - synchronisation avec la version la plus haute (V4.2) ;
  - rechargement après un conflit, sans fusion (V4.3) ;
  - versions d'ouverture refusées par le serveur (T5) ;
  - écritures et synchronisation suspendues hors ligne, reconnexion ordonnée, lot jamais renvoyé
    (V4.4) ;
  - session vérifiée avant chaque écriture et chaque page de récupération (V4.5, P56).
- **Aucune migration depuis M9** (9 migrations). Le schéma de DEV est identique à la référence T5
  au 08/12/2026 (R9 V4.5).
- **Aucune régression connue** :
  - les tests de V4.2 et V4.3 sont inchangés, et `CloudWorkspace.test.ts` n'a reçu que des
    ajouts ;
  - les 6 tests V4.4 ont évolué de façon assumée en V4.5, sans assertion retirée ;
  - `npx vitest run` : 2 141 / 2 141 ;
  - R9 sur DEV avec le code V4.5 : 43 / 0.
- **Authentification et session** :
  - PKCE V3.7 préservé ;
  - récupération du mot de passe en PKCE réel sur DEV (V45-REC) ;
  - révocation des autres sessions mesurée ;
  - isolation multi-comptes : 0 ligne étrangère.

**Environnements.**

| Environnement / opération | État | Reste à faire |
|---|---|---|
| Local | Les 5 sous-phases sont qualifiées : suites SQL et HTTP (`v42-local`), tests applicatifs, Chromium sur la pile réelle | Firefox, Safari, vrai mobile (V6.3) ; PostgreSQL 16 (P53, V6) |
| NEXORA-DEV | M9 et P55 ; P57 et B1 ; P62 ; T5 ; R9 V4.4 et V4.5 ; V45-1 ; V45-REC | Hors ligne et R5 avec l'ordre V4.4 (V6.3) ; suites hébergées complètes (V6.1) ; sort des comptes de campagne (P49, A6) |
| PROD / Supabase | Aucun accès. **Aucune preuve documentée d'un projet de production existant** : le plan le crée en V7.1 | V45-1 sur PROD avant la mise en service de la récupération ; P58 (M9 avant le client) ; V7 |
| Déploiement | Aucun. Publication GitHub seulement (`350b337`) | V7. Le plan (V7.2) cite Netlify, qui n'est plus utilisé : à arbitrer avant V7 |

**Réserves.**
- Aucune réserve de V4 bloquante n'est ouverte. Aucune réserve n'a été réouverte : aucun élément
  nouveau ne le justifie.
- **Levées** :
  - P57, P62 (recettes sur DEV) ;
  - V45-8 (R9) ;
  - P60 et T5 (corrigés).
- **Affectées à une phase ultérieure** :
  - V5 : pièces jointes, restauration, démo, `removeAttachment` ;
  - V6 et V6.1 : P53 ; qualification hébergée de R3 et des suites complètes ;
  - V6.2 : V45-5 (P56 côté serveur), V45-9 ;
  - V6.3 : navigateurs, vrais appareils, hors ligne sur vrais réseaux ;
  - V6 : P61, partie traductions de P48 ;
  - V7 : P58, V45-1 sur PROD.
- **Limites acceptées** : P8, P40, P59 ; C0, horloge, stockage, renouvellements du SDK ; décision
  F ; V45-2, V45-3, V45-4, V45-6, V45-7, V45-10.
- **Décisions de l'utilisateur** : P49 (A6) ; P63 (durcissement facultatif).
- **Registre actualisé** : P48. Sa partie V4.5 (mot de passe oublié) est livrée ; il reste V6.

**Points à décider par l'utilisateur, non bloquants.**
- Affecter une phase à la limite T5 « budgets des mois suivants » (V6.3 suggérée).
- Arbitrer la référence à Netlify dans le plan avant V7.

**Verdict : PHASE V4 CLÔTURÉE (V4 GLOBAL CLOSED)** au sens du plan directeur V1. Les cinq critères
sont démontrés, avec des limites documentées et acceptées ou affectées à une phase prévue par le
plan. Il n'y a ni anomalie avérée, ni régression connue, ni réserve V4 bloquante ouverte. Une
qualification sur DEV ne vaut pas qualification sur PROD : la mise en production relève de V7.

**Suite du plan.** V5 peut commencer. Le plan la définit « en parallèle de V4 après V3 », avec R1
comme dépendance. Aucune action préalable de V4 n'est indispensable. V5 n'est pas commencée.
