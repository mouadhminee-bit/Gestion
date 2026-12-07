<!--
  ARCHIVE — Plan directeur d'exécution Cloud (V1) de NEXORA.
  Tout ce qui se trouve entre une balise « DEBUT X » et la balise « FIN X » correspondante
  est reproduit à l'octet près depuis la conversation source. Ne pas corriger, reformuler
  ni mettre à jour ces blocs : l'avancement réel est suivi dans docs/SUIVI_TECHNIQUE.md.
-->

# Archive — Plan directeur d'exécution Cloud (V1)

> **Nature du document.** Archive historique de la référence unique de la mission Cloud
> (décision D-1 : numérotation V0 à V7). Le plan a été rédigé, amendé puis validé le
> 18/11/2026 dans la première session de travail Cloud ; il n'existait jusqu'ici que dans
> le journal de cette session. Il est versionné ici sans modification de contenu.

## Provenance et contrôle d'intégrité

* **Source** : journal de la session Claude Code du projet (fichier `bb4b9bb2-….jsonl`),
  messages du 18/11/2026 entre 13:36 et 14:12 UTC. Les deux autres journaux du projet ne
  contiennent pas le plan.
* **Méthode** : chaque bloc ci-dessous est le texte exact du message source (pour les
  messages de l'utilisateur, le texte collé, sans l'enveloppe technique). Seuls cet en-tête,
  les titres « Partie / Annexe » et les balises de délimitation ont été ajoutés.
* **Vérification** : le SHA-256 du texte compris entre `DEBUT X` et `FIN X` (sans le saut
  de ligne qui suit la balise d'ouverture ni celui qui précède la balise de fermeture) est
  égal à l'empreinte indiquée, elle-même calculée sur le message source.
* **Ordre de lecture** : le texte original (partie 1) reste la base ; l'amendement 1 remplace
  les sections qu'il désigne (V2, lignes du § 6, D-4, D-5, § 10 C–E) ; l'amendement 2
  remplace le post-contrôle de V2.1 et le critère 6 du § 10 E et ajoute V2.1-0 ; l'acte de
  validation fixe D-1, D-2, D-4, D-5 et la règle d'arrêt générale de V2.

| Bloc | Contenu | Auteur | Horodatage (UTC) | Caractères | SHA-256 (UTF-8) |
|---|---|---|---|---|---|
| `ORIGINAL` | Plan directeur V1 — texte original | assistant | 2026-11-18T13:36:13.726Z | 26213 | `2d08fa61691466609f39743a7e04e7f5a3a8dc6ad53ca9fbafcb4d0ac808bb02` |
| `DEMANDE-1` | Demande de l’utilisateur — deux garde-fous | utilisateur | 2026-11-18T13:53:31.347Z | 1169 | `7ea8c90848f5c1c12f41ab3696a41438604695895c9d1e77d3e11119491a9ce3` |
| `AMENDEMENT-1` | Amendement 1 — version corrigée (deux garde-fous) | assistant | 2026-11-18T13:57:20.288Z | 12936 | `9c678e1d754b018cce70b166349e9d92af77bf12f46a0b153214b194bc555307` |
| `DEMANDE-2` | Demande de l’utilisateur — dernier point de V2.1 | utilisateur | 2026-11-18T14:09:30.848Z | 824 | `360d71fb10f3fb078601b246c9ac74659bf4e30a6c35ad5a60fc6921ba96db8b` |
| `AMENDEMENT-2` | Amendement 2 — formulation finale de V2.1 | assistant | 2026-11-18T14:10:28.954Z | 6602 | `945a00c74e4f830c93f1fe8b5d9ab93edf362fb62648a62387924386e8c3a759` |
| `VALIDATION` | Validation de l’utilisateur | utilisateur | 2026-11-18T14:12:23.321Z | 18 | `ff54054dfd9844cc077e20d1200daaf8c449372bc7fe74f16db7cc495a185eff` |
| `ACTE` | Acte de validation — décisions actées | assistant | 2026-11-18T14:12:48.289Z | 1986 | `2dac907e69851cf6a1beb90677f533f0354d86799c8a3ce7ac27cd46f35c3ebf` |

---

## Partie 1 — Texte original du plan

<!-- DEBUT ORIGINAL : contenu reproduit à l’identique, ne pas modifier -->
# NEXORA — Plan directeur d'exécution Cloud (V1)

Repères de preuve : **[F]** vérifié aujourd'hui · **[A]** issu des audits ou de la documentation précédents · **[X]** déduction ou connaissance de la plateforme, à confirmer.

---

## 1. Vérification initiale

| Contrôle | Résultat [F] |
|---|---|
| Répertoire / branche | `/workspaces/Gestion` / `claude/stoic-edison-8s0vhq` |
| HEAD | `73ecb29`, 0 commit d'avance et 0 de retard sur `origin` |
| Arbre de travail | Propre : 0 fichier modifié ou non suivi |
| Exclusions locales (F7) | Les 3 règles sont présentes ; les 9 fichiers exclus sont sur le disque |
| Sauvegardes | `nexora-backups` intact (empreinte globale `4716cee7…`) ; archive de transfert OK |

**V0 est intact, aucun changement non prévu.**

J'ai fait une seule vérification de code, utile au plan [F] :
* Le mapping sait déjà convertir une ligne serveur en ligne de l'application (`deserializeRow`, `fromSqlKey`).
* En revanche, le cache n'a **aucun moyen d'enregistrer des lignes reçues du serveur**. Il n'est alimenté que par les écritures confirmées. Le chargement initial des données est donc un composant à écrire (V3.4).

---

## 2. État réel de la mission

**Objectif final.** Chaque utilisateur a son compte. Ses données sont stockées dans Supabase, invisibles aux autres comptes et identiques sur tous ses appareils. L'application est en production, et les utilisateurs actuels peuvent y transférer leurs données locales.

**État actuel.** La production (Netlify) fonctionne entièrement en local (IndexedDB) [A]. La branche de travail a 35 commits d'avance sur la production [F].

| Acquis validé | Preuve |
|---|---|
| Couche données indépendante du stockage : contrat, `RepositoryCore`, `CloudRepository`, cache séparé par utilisateur, garde-fou qui protège la base locale `nexora` | Code [F] ; tests [A] |
| Protocole d'écriture ChangeSet v1 (versions, idempotence, conflit) et serveur simulé | Code [F] ; tests [A] |
| Correspondance TypeScript ↔ SQL dans les deux sens | Code [F] |
| 8 migrations : 18 tables, RLS forcée, 25 clés étrangères composites, `apply_changeset` | Empreinte `8eb5d49f…` [F] ; SQL 1 847 / 1 847 et HTTP 302 / 302 en local [A, preuves contrôlées] |
| Non-régression de l'application | 1 512 / 1 512 tests, typecheck et build OK [F, 18/11] |
| Projet NEXORA-DEV existant, inspecté en lecture seule (N1, N2, N2-bis) | [A] |
| V0 : travail versionné et sauvegardes copiées hors du Codespace | `3c09746`, `73ecb29` [F] ; contrôle SHA-256 sur votre PC (votre confirmation) |

**Éléments présents mais non branchés** : `CloudRepository` n'est jamais instancié par l'application, le transport par défaut refuse toute écriture, et `VITE_DATA_BACKEND` n'est lu nulle part [F/A].

**Ce qui manque pour fonctionner :**
* Le schéma n'est pas appliqué sur NEXORA-DEV, et l'authentification de DEV n'est pas configurée.
* Côté application : `@supabase/supabase-js`, la session, les écrans d'authentification, le transport HTTP, le chargement initial et le choix du mode local / cloud.
* Plus tard : synchronisation incrémentale (M9), gestion des conflits côté interface, mode hors ligne, restauration cloud (R1), import des données locales, pièces jointes, CI, projet de production, supervision.

**Avancement : environ 35 % (30–40 %) [X].** Les fondations sont faites, mais la liaison entre l'application et Supabase n'est pas commencée. **Fonctionnalité visible par un utilisateur : 0 %.**

---

## 3. Plan directeur

**Une seule numérotation, V0 à V7.** Les anciens numéros de lots sont conservés uniquement comme historique.

| Phase | Nom | Équivalent historique | Taille [X] |
|---|---|---|---|
| V0 | Consolidation | — | **Clôturée** |
| V1 | Plan directeur | — | Ce document |
| V2 | Backend DEV opérationnel | Fin du Lot 0, 3b-4, N4 | S |
| V3 | Première réussite Cloud | « Lot 1 » / Lots 5 (partie) et 6 du dépôt | L |
| V4 | Synchronisation multi-appareils et compte complet | Lot 5 (suite) | M |
| V5 | Données existantes et pièces jointes | Lot 7 | M |
| V6 | Qualification production | Lot 8 (partie), E5, N3 | M |
| V7 | Mise en production et lancement | Lot 8 | M |

### V2 — Backend DEV opérationnel

**Objectif** : NEXORA-DEV porte le schéma complet, son authentification est configurée, et l'isolation entre utilisateurs y est prouvée.

| Sous-phase | Tâches |
|---|---|
| **V2.1 Répétition** | Exécuter les 8 migrations telles quelles dans **une seule transaction annulée** (`BEGIN … ROLLBACK`). M7 est isolée par un point de sauvegarde (`SAVEPOINT`) pour que M8 soit testée même si M7 est refusée. Cela tranche M7 (P33), le déclencheur sur `auth.users` (P10), le rôle `nexora_writer` (P13), `ensure_rls` (P32) et les privilèges (P34). |
| **V2.2 Application** | `supabase link`, puis `supabase db push`, pour que Supabase garde l'historique des migrations. Ensuite, vérification du catalogue en lecture seule. |
| **V2.3 Auth DEV** | Site URL et URL de redirection = URL de développement du Codespace. Fournisseur : e-mail uniquement. Politique de confirmation d'e-mail et contraintes d'envoi à vérifier. |
| **V2.4 Test d'isolation hébergé** | 2 comptes fictifs, tests via l'API. Voir les critères au § 7. |

* **Dépendances** : votre autorisation d'écrire sur DEV ; secrets déjà présents ; réseau.
* **Livrables** : schéma appliqué avec son historique ; preuves brutes hors dépôt avec empreintes ; un court résumé dans la documentation (autorisation distincte).
* **Risques** :
  * M7 refusée (voir la marche à suivre au § 6).
  * `db push` applique les fichiers un par un : une erreur en cours de route laisserait une application partielle. La répétition V2.1 sert à l'éviter.
  * Le projet gratuit peut être mis en pause après une période d'inactivité [X].
* **Clôture** : les critères « Backend DEV opérationnel » (§ 7) sont tous remplis.

### V3 — Première réussite Cloud (parcours de référence complet, étapes 1 à 9)

| Sous-phase | Tâches |
|---|---|
| **V3.1 Socle client** | Installer `@supabase/supabase-js` ; écrire `supabaseClient.ts` (flux PKCE, session conservée) ; lire `VITE_DATA_BACKEND`, `VITE_SUPABASE_URL` et la clé publique. **Le mode `local` reste le défaut** ; la production Netlify n'est pas modifiée. |
| **V3.2 Session** | `AuthProvider` (connecté / déconnecté / chargement) ; inscription, échange du code PKCE **avant** le rendu du HashRouter, connexion, déconnexion (suppression du cache, D6), renouvellement automatique de la session, session expirée → écran de connexion. |
| **V3.3 Transport HTTP** | `HttpTransport` vers `/rpc/apply_changeset` et `/rpc/resolve_changeset` via `toCloudRow` / `serializeRow` : **un fichier joint ne quitte jamais l'appareil** (P19). Erreurs : conflit, refus définitif, erreur transitoire (P20), réseau. Tests de contrat communs avec `MemoryTransport` (P15). |
| **V3.4 Chargement initial** | **Nouveau composant [F].** Lecture de chaque table (filtrée par la RLS, lignes non supprimées), conversion par `deserializeRow`, écriture des lignes et de leurs versions dans le cache en une seule transaction. Exécuté à l'ouverture de session et au rechargement. |
| **V3.5 Branchement** | En mode cloud avec session : `CloudRepository(uid, HttpTransport)` remplace le dépôt local. L'onboarding cloud (`ensureUser` après le chargement) crée paramètres et catégories en un seul lot. **En mode cloud jusqu'à V5** : démo, pièces jointes et restauration désactivées. |
| **V3.6 Interface d'authentification** | Écrans connexion, inscription et « vérifiez votre e-mail » ; aucune route accessible sans session en mode cloud ; états de chargement et d'erreur ; 24 langues (le typage impose la complétude). |
| **V3.7 Validation** | Test de bout en bout du parcours 1 à 9 sur DEV ; non-régression du mode local. |

* **Dépendances** : V2 close pour tout ce qui touche l'hébergé. **V3.1 à V3.3 peuvent démarrer contre la pile Supabase locale** du Codespace avant la clôture de V2.
* **Risques** :
  * Boucle de redirection PKCE avec le HashRouter.
  * Confirmation ouverte sur un autre appareil : l'échange PKCE échoue, mais le compte est confirmé et la connexion reste possible [X].
  * Envoi des e-mails par le serveur par défaut de Supabase, limité [X].
  * Mélange de caches entre deux utilisateurs du même navigateur (évité par une base par utilisateur et la suppression à la déconnexion).
* **Clôture** : critères « SaaS Cloud fonctionnel » et « multi-utilisateurs sécurisé » (§ 7).

### V4 — Synchronisation multi-appareils et compte complet

* **V4.1 M9** : fonction serveur de récupération des changements (P28), avec une borne sûre (P8). Qualification locale, puis application sur DEV.
* **V4.2 Synchronisation incrémentale** : déclenchée au retour au premier plan, au retour du réseau et toutes les 60 s (D7) ; suppressions propagées.
* **V4.3 Conflits (R3)** : rechargement des lignes concernées, message à l'utilisateur, pas de fusion automatique.
* **V4.4 Hors ligne (D4)** : lecture depuis le cache, écritures refusées avec un message clair, lot en attente résolu au retour du réseau, indicateur d'état de synchronisation.
* **V4.5 Compte** : mot de passe oublié et réinitialisation, section « Compte » dans les paramètres.
* **Clôture** : critères « synchronisé multi-appareils » (§ 7).

### V5 — Données existantes et pièces jointes (en parallèle de V4 après V3)

* **V5.1 Restauration cloud** : remappage des identifiants (R1, P7), détection et réparation des liens orphelins (P3, P16), découpage en lots ≤ 5 000 opérations / 4 Mio / 8 s (P30).
* **V5.2 Import des données locales** : à partir d'une sauvegarde JSON exportée par l'utilisateur, **jamais par accès direct à la base locale**.
* **V5.3 Pièces jointes** : bucket privé (migration M10), politiques par propriétaire (P23), limites (D14).
* **Clôture** : critères « prêt à migrer les données locales » (§ 7).

### V6 — Qualification production (une seule fois, sur le schéma final)

* **V6.1 E5 + N3** : mode hébergé du script de qualification ; contrôles GraphQL stricts (P24) ; privilèges (P34) ; suites SQL et HTTP complètes sur DEV, preuves contrôlées.
* **V6.2 Sécurité** : clé `service_role` jamais dans le frontend (P25), contrôles par mutation, conseillers de sécurité Supabase, CSP, audit des dépendances.
* **V6.3 Tests de bout en bout complets** : multi-comptes, multi-appareils (dont un vrai mobile), hors ligne, conflits, restauration, pièces jointes, 24 langues et RTL.
* **V6.4 CI** : GitHub Actions (typecheck, tests, tests DB, build), obligatoire sur la branche.
* **V6.5 Performance** : lot de 5 000 opérations < 8 s sur l'hébergé ; chargement initial sur un jeu de données réaliste.

### V7 — Mise en production et lancement

* **V7.1** Projet Supabase de production (UE, D9) : migrations, authentification avec serveur d'e-mail dédié, plan de sauvegarde de la base.
* **V7.2** Netlify : variables par contexte ; la production reste en mode local jusqu'à la bascule (D8).
* **V7.3** Exploitation : supervision et alertes, quotas et purges (P5, P14, P31), procédure de retour au mode local.
* **V7.4** Activation progressive : comptes internes → bêta → ouverture ; parcours de migration proposé aux utilisateurs actuels.
* **V7.5** Lancement officiel.

---

## 4. Chemin critique et position de chaque sujet

| Sujet | Position | Bloque | En parallèle ? | Pourquoi |
|---|---|---|---|---|
| Préparer et valider le backend DEV | V2 | Tout ce qui touche l'hébergé | — | Seul backend partagé |
| Migrations et schéma | V2.1–V2.2 | V2.4, V3.4, V3.7 | — | Sans tables, rien ne peut être lu ni écrit |
| **M7** | Tranchée en V2.1 (quelques minutes) | **Seulement** l'enchaînement des migrations, si elle est refusée | Correction définitive en V6 | Effet limité aux nombres à plus de 15 chiffres significatifs, rares dans des saisies d'utilisateur [X] : **ne bloque pas le parcours** |
| **E5** (suites hébergées) | **V6** | La mise en production | Préparation possible dès V3 | Le schéma changera (M9, M10) : qualifier maintenant obligerait à requalifier. **Prématuré avant V6.** |
| Client Supabase et configuration | V3.1 | V3.2 et la suite | Oui, contre la pile locale | — |
| Architecture de connexion | V3.1 | — | — | Navigateur → Auth + REST (lecture filtrée par la RLS) + RPC d'écriture ; clé publique seulement ; aucun serveur applicatif |
| Authentification et sessions | V3.2 | V3.3, V3.4 (jeton nécessaire) | — | `apply_changeset` et la RLS exigent un utilisateur authentifié |
| Routes protégées | V3.6 | V3.7 | Avec V3.3 et V3.4 | Un seul point de contrôle à la racine |
| Repository Cloud | Existe déjà | — | — | Seulement à brancher (V3.5) |
| Persistance utilisateur | V3.3 + V3.4 | Parcours étapes 6 à 8 | V3.3 et V3.4 entre elles | Écriture et relecture |
| Isolation stricte | V2.4 (serveur) + V3 (cache) | Parcours étape 9 | — | Garantie serveur déjà qualifiée en local |
| Synchronisation multi-appareils | **Chargement complet en V3**, incrémentale en V4 | — | — | Le parcours 1 à 9 ne demande qu'un chargement complet à la connexion |
| Hors ligne | V4 | — | — | Absent du parcours de référence |
| Conflits | Détection déjà faite ; interface en V4 | — | — | Pas de conflit possible dans le parcours |
| Migration des données locales | V5 | Lancement pour les utilisateurs actuels | Avec V4 | Dépend de R1 |
| Tests de bout en bout | V3.7 (parcours), V6.3 (complets) | Clôtures | — | — |
| Qualification de sécurité | Socle en V2.4, complète en V6 | Production | — | — |
| Déploiement production | V7 | — | — | — |

---

## 5. Première vraie réussite utilisateur

| Étape | Éléments indispensables | Sous-phase |
|---|---|---|
| 1. Création de compte | Schéma + profil créé à l'inscription, client, écran d'inscription | V2.2, V3.1, V3.2, V3.6 |
| 2. Confirmation de l'e-mail | Politique de confirmation, Site URL / redirection, échange PKCE | V2.3, V3.2 |
| 3. Connexion | Session | V3.2 |
| 4. Espace personnel | Chargement initial + onboarding cloud | V3.4, V3.5 |
| 5–6. Créer une donnée → stockée dans le Cloud | Transport HTTP + `apply_changeset` | V3.3 |
| 7. Recharger et retrouver la donnée | Session restaurée + chargement complet | V3.2, V3.4 |
| 8. Second appareil | Connexion + **chargement complet** (aucune synchronisation incrémentale nécessaire) | V3.4 |
| 9. Isolation du second utilisateur | RLS (V2.4) + cache propre à chaque utilisateur, supprimé à la déconnexion | V2.4, V3.5 |

**Le parcours complet est validable à la fin de V3 (V3.7), sans V4.**

**Pas nécessaires pour ce parcours** : M9, Realtime, hors ligne, interface de conflit, restauration, pièces jointes, E5 et suites hébergées complètes, projet de production.

Pour l'acceptation de V3, le « second appareil » est un **second navigateur indépendant**. Le test sur un vrai mobile est fait en V6.

---

## 6. Registre des blocages

| Niveau | Sujet | Pourquoi ce niveau |
|---|---|---|
| **Bloquant immédiat** | Migrations non appliquées sur DEV | Aucun test hébergé possible |
| **Bloquant immédiat** | Autorisation des premières écritures sur DEV | Condition de V2 |
| **Bloquant immédiat** (mais court) | M7 | Seulement parce qu'elle pourrait arrêter `db push`. Si V2.1 la refuse : **dérogation pour DEV** (`supabase migration repair` la marque comme appliquée sans l'exécuter), P11 reste ouvert, décision définitive en V6 (version protégée de M7 ou autre mécanisme). |
| Bloquant plus tard (V3) | Configuration de l'authentification DEV (confirmation, envoi d'e-mails, URL) | Étape 2 du parcours |
| Bloquant plus tard (V3) | Client et transport HTTP, chargement initial | Cœur du parcours |
| Bloquant plus tard (V4) | M9 / P28, conflits (R3), hors ligne | Synchronisation incrémentale |
| Bloquant plus tard (V5) | R1, P3, P16, P30, P23, P19 | Données existantes et pièces jointes |
| Bloquant plus tard (V6) | E5 (P24, P34), P25, CI, P13 / P30 sur l'hébergé | Qualification complète sur le schéma final |
| Bloquant plus tard (V7) | Projet de production, P5 / P14 / P31, supervision, e-mails de production | Ouverture au public |
| **RLS et isolation** | Déjà acquis en local ; **vérification hébergée en V2.4** | Qualifiées en local (302 / 302) ; il ne reste que l'hébergé |
| En parallèle | Préparer E5 ; CI minimale (recommandée dès V3) ; traductions des écrans d'authentification ; mises à jour de la documentation | Hors chemin critique |
| Non bloquant / reporté | P26 (couvert par l'image 17.11), P27, P7 (accepté), épinglage de sshd, P17 (format ZIP), Realtime, file d'attente d'écritures hors ligne, OAuth, partage entre utilisateurs | Aucun effet sur le parcours ni sur la production minimale |

---

## 7. Critères d'acceptation globaux

| Jalon | Critères mesurables |
|---|---|
| **Backend DEV opérationnel** | 8 / 8 migrations appliquées et identiques entre local et distant (`supabase migration list`), fichiers d'empreinte `8eb5d49f…` · 18 tables `public`, RLS activée **et forcée** sur les 18 · `anon` : 0 privilège · `authenticated` : lecture + exécution des 2 RPC uniquement · RPC possédées par `nexora_writer` · 1 inscription = 1 ligne `profiles` · 2 comptes : 0 ligne de A visible par B sur les 17 tables, écriture de B sur une clé de A refusée, écriture directe refusée, conflit → `version_conflict` · M7 : `0.30000000000000004` relu à l'identique **ou** dérogation documentée · authentification configurée et vérifiée par une inscription réelle |
| **SaaS Cloud fonctionnel** | Parcours 1 à 8 automatisé sur DEV, réussi 3 fois de suite · après rechargement, instantané de données identique (hors horodatages) · mode local : `npm run check` vert (≥ 1 512 tests), test de bout en bout 11 / 11, **0 requête vers Supabase en mode local** (journal réseau) · 0 contenu de pièce jointe dans les échanges réseau |
| **Multi-utilisateurs sécurisé** | Étape 9 réussie (interface **et** API) · cache de A supprimé après sa déconnexion · 0 clé `service_role` dans le bundle (recherche dans le build) · aucune route accessible sans session en mode cloud |
| **Synchronisé multi-appareils** | Une création sur A apparaît sur B (ouvert) en ≤ 60 s sans rechargement · suppressions propagées · écriture concurrente : conflit affiché, 0 perte · hors ligne : lecture OK, écriture refusée avec message · au retour du réseau, lot en attente appliqué **ou** abandonné, jamais en double |
| **Prêt à migrer les données locales** | Le test R1 passe (de `it.fails` à un test normal) · même sauvegarde restaurée dans 2 comptes sans collision · totaux du tableau de bord identiques avant / après · orphelins signalés avant l'envoi · aucun lot > 8 s · pièce jointe de A inaccessible à B |
| **Qualifié pour la production** | Suites SQL et HTTP complètes sur DEV vertes, preuves « complètes » selon le contrôleur · conseillers de sécurité Supabase : 0 alerte critique · 10 / 10 mutations détectées · CI obligatoire et verte · matrice complète de tests de bout en bout verte (dont un vrai mobile) · 5 000 opérations < 8 s sur l'hébergé · P25, P23, P31 clos ou acceptés par écrit |
| **Officiellement lancé** | Projet de production séparé en UE, migrations enregistrées · serveur d'e-mail dédié · supervision et alertes actives · restauration de la base testée · retour au mode local testé · premiers comptes réels créés · parcours de migration disponible dans l'application |

---

## 8. Registre des décisions

**À prendre maintenant (4)**

1. **D-1** : adopter ce plan comme référence unique, avec la numérotation V0 à V7.
2. **D-2** : la condition d'entrée de V3 devient « Backend DEV opérationnel » (V2.4). La qualification hébergée complète est **déplacée en V6**, sur le schéma final. Cela remplace le critère 2 du LOT0 § 8.
3. **D-3** : autoriser les écritures sur NEXORA-DEV pour V2, avec la méthode `supabase link` + `db push`. Cela **entérine** D4-9 à D4-13 et la correction de M8, puisque ce sont elles qui seront appliquées.
4. **D-4** : politique pour M7 : répétition d'abord ; si elle est refusée, dérogation pour DEV, et décision définitive en V6.

**Pendant les prochaines phases**

* **Avant V2.3** : confirmation d'e-mail en DEV et moyen d'envoi des e-mails (le serveur par défaut est restreint [X]) ; Site URL et URL de redirection.
* **Avant V3** :
  * méthode d'authentification : e-mail + mot de passe seulement ; lien magique et OAuth plus tard ;
  * type de clé publique (anon ou publishable) ;
  * suppression du cache à la déconnexion (D6) ;
  * démo réservée au mode local (D11) ;
  * pièces jointes et restauration indisponibles en mode cloud jusqu'à V5 ;
  * définition du « second appareil » pour l'acceptation de V3.
* **Avant V4** : mode hors ligne (D4), fréquence de synchronisation (D7), présentation des conflits.
* **Avant V5** : procédure d'import des données locales, limites des pièces jointes (D14), unicité des taux de change (D12).
* **Avant V7** : projet de production (D9), contextes Netlify (D8), e-mails et domaine, outil de supervision, quotas et purges, sauvegardes de la base, RGPD (suppression de compte par l'utilisateur, politique de confidentialité).

**Seulement si un besoin concret apparaît** : partage entre utilisateurs (D1 b), Realtime, file d'attente d'écritures hors ligne, OAuth, P26, P27, P17, épinglage de sshd, restauration à un instant donné de la base.

---

## 9. Maîtrise du périmètre

* **Pas de nouvel audit** : on ne requalifie un domaine que si son code ou son schéma a changé.
* **Une seule qualification hébergée complète**, en V6. Avant cela, des tests ciblés et décisifs suffisent (V2.4, V3.7).
* **Modules métier intacts** : on ne touche à `src/domain/` et aux écrans que pour brancher le cloud. Points de contact limités à `App`, `AppContext`, `Onboarding`, la section « Compte » des paramètres et la désactivation des pièces jointes et de la restauration en mode cloud.
* **Cloud derrière un drapeau** :
  * `local` reste le mode par défaut ;
  * la production Netlify reste en local jusqu'à V7 ;
  * la base locale `nexora` n'est jamais ouverte en mode cloud (garde-fou existant) ;
  * les données réelles ne sont jamais utilisées dans les tests.
* **Une seule phase à la fois sur le chemin critique**, plus au maximum une piste parallèle.
* **Chaque phase se clôt** par ses commits et une courte mise à jour de la documentation existante, sans nouveau rapport.
* **Tout point de gouvernance** va au registre (§ 6 / § 8) au lieu de devenir une phase.

---

## 10. Conclusion opérationnelle

### A. Roadmap définitive

| Phase | Résultat attendu |
|---|---|
| V0 ✔ | Existant protégé |
| V1 | Ce plan |
| **V2** | Backend DEV opérationnel |
| **V3** | **Première réussite Cloud (parcours 1 à 9)** |
| V4 | Synchronisation multi-appareils et compte complet |
| V5 | Données existantes et pièces jointes (en parallèle de V4) |
| V6 | Qualification production |
| V7 | Lancement |

### B. Chemin critique

```
V0 ✔ ─▶ V1 ─▶ V2.1 Répétition M1–M8 (verdict M7)
              └▶ V2.2 db push ─▶ V2.3 Auth DEV ─▶ V2.4 Test d'isolation ══▶ ◆ BACKEND DEV OPÉRATIONNEL
                                                                              ║
   piste parallèle (pile LOCALE) : V3.1 client ─▶ V3.2 session ─▶ V3.3 transport
                                                                              ▼
              V3.1 ─▶ V3.2 ─┬─▶ V3.3 Transport HTTP ──┬─▶ V3.5 Branchement ─▶ V3.6 Interface + routes ─▶ V3.7 Test de bout en bout
                            └─▶ V3.4 Chargement initial┘                                                      ║
                                                                     ◆ PREMIÈRE RÉUSSITE (1–9) ◀══════════════╝
                                                                         ├─▶ V4 M9 · synchro · conflits · hors ligne · compte
                                                                         └─▶ V5 R1 · import local · Storage (M10)
                                                                                  ▼ (les deux terminés)
                                                       V6 E5/N3 sur schéma final · sécurité · CI · tests complets · performance
                                                                                  ▼
                                                       V7 Production · Netlify · supervision · quotas ─▶ ◆ LANCEMENT
```

### C. Les trois prochaines actions, dans l'ordre

1. **V2.1** : répétition intégrale des 8 migrations sur NEXORA-DEV dans une transaction annulée.
2. **V2.2** : application réelle (`supabase link` + `db push`), puis vérification du catalogue en lecture seule.
3. **V2.3 + V2.4** : configuration de l'authentification DEV, puis test d'isolation hébergé avec 2 comptes fictifs. Cela clôt V2.

### D. Action unique à exécuter après validation du plan

**V2.1 : répétition intégrale des migrations 1 à 8 sur NEXORA-DEV dans une transaction annulée**, sans laisser aucune trace. Je ne la lance pas.

### E. Critères de réussite de V2.1

1. **Exécution encadrée** : script hors dépôt, épinglé par SHA-256 ; connexion par le pooler en mode session, TLS `verify-full` ; garde-fous G1 / O1 comme pour N2.
2. **Fichiers vérifiés avant exécution** : empreinte des 8 migrations = `8eb5d49f…`.
3. **Une seule transaction**, une marque « OK n/8 » par migration, M7 isolée par un point de sauvegarde.
4. **Vérifications à l'intérieur de la transaction** :
   * 18 tables `public` + 2 tables `private` ;
   * RLS activée et forcée sur 18 tables ;
   * `nexora_writer` existe et possède les 2 RPC ;
   * `authenticated` sans droit d'insertion ni de modification sur les tables métier ;
   * `anon` sans aucun privilège ;
   * déclencheur présent sur `auth.users` ;
   * `extra_float_digits = 1` présent sur les 3 rôles, si M7 est acceptée.
5. **Fin propre** : `ROLLBACK` exécuté, code de sortie 0, marque de fin présente une seule fois.
6. **Aucune trace**, vérifiée ensuite en lecture seule : 0 table dans `public`, pas de schéma `private`, pas de rôle `nexora_writer`, réglages des rôles inchangés depuis N2, 0 utilisateur.
7. **Verdict explicite pour M7** : ACCEPTÉE, ou REFUSÉE avec son code d'erreur. Toute autre erreur est rapportée avec le numéro de la migration concernée, et V2.2 n'est pas lancée.
8. **Sortie archivée hors dépôt** avec son empreinte, sans aucun secret.

Si M7 est refusée, la répétition est quand même **réussie** : elle a produit le verdict attendu. On applique alors D-4 avant V2.2.
<!-- FIN ORIGINAL -->

---

## Annexe — Demande de l’utilisateur — deux garde-fous

<!-- DEBUT DEMANDE-1 : contenu reproduit à l’identique, ne pas modifier -->
Le plan est globalement validé dans son orientation, sa roadmap V0–V7, son chemin critique et ses critères d'acceptation.
Avant de le considérer comme référence définitive, apporte uniquement les deux précisions suivantes, sans refaire l'audit ni modifier aucun fichier :

1. V2.1 — Répétition des migrations : vérifie que l'exécution des 8 migrations dans une transaction annulée est techniquement sûre et réellement compatible avec l'ensemble des instructions SQL utilisées. Ne présume pas que le ROLLBACK garantit l'absence de tout effet persistant. Identifie les éventuelles opérations incompatibles ou exceptions.
2. M7 — Procédure de contournement : le recours à `supabase migration repair` pour marquer une migration comme appliquée sans l'exécuter ne doit pas être automatique. En cas d'échec, le plan doit imposer un arrêt, la présentation de l'erreur exacte, l'analyse de son impact et des alternatives, puis une autorisation explicite avant toute décision de contournement.

Intègre ces deux garde-fous dans le plan, sans toucher au code, au repository, à Supabase ni aux migrations.
Présente ensuite la version corrigée et demande-moi une validation finale.
<!-- FIN DEMANDE-1 -->

---

## Annexe — Amendement 1 — version corrigée (deux garde-fous)

<!-- DEBUT AMENDEMENT-1 : contenu reproduit à l’identique, ne pas modifier -->
# Plan directeur V1 — version corrigée (deux garde-fous)

J'ai fait l'analyse en lecture seule sur les fichiers du dépôt. Rien n'a été modifié, et rien n'a été envoyé à Supabase. Repères : **[F]** vérifié dans les fichiers · **[A]** issu de N2 / N2-bis · **[X]** comportement de la plateforme à confirmer pendant l'exécution.

---

## 1. V2.1 : la répétition en transaction annulée est-elle sûre ?

**Verdict : oui, à certaines conditions.** Aucune instruction n'est incompatible avec une transaction annulée. En revanche, le `ROLLBACK` **n'efface pas tout** ; les effets persistants sont listés au point 1.3.

### 1.1 Inventaire des instructions [F]

Les 8 fichiers contiennent 168 instructions de premier niveau, plus celles que les 3 blocs `DO` exécutent dynamiquement.

| Type | Nombre | Annulable par ROLLBACK ? | Remarque |
|---|---|---|---|
| `CREATE SCHEMA IF NOT EXISTS private` | 1 | Oui | Dépend de l'état de départ (voir 1.2) |
| `CREATE FUNCTION` | 6 | Oui | Leur contenu (verrous `pg_advisory_xact_lock`, `set_config`) ne s'exécute **qu'à l'appel**, jamais pendant la migration |
| `CREATE TABLE` | 20 | Oui | Aucune séquence ni colonne auto-incrémentée : aucun compteur consommé |
| `ALTER TABLE` | 33 (+ 34 via `DO`) | Oui | |
| `CREATE INDEX` | 46 | Oui | Aucun `CONCURRENTLY` |
| `CREATE TRIGGER` | 19 | Oui | **Dont 1 sur `auth.users`** (verrou, voir 1.2) |
| `CREATE POLICY` | 6 (+ 102 via `DO`) | Oui | |
| `DO` | 3 | Oui | Exécutent `CREATE ROLE`, des droits, des politiques |
| `CREATE ROLE nexora_writer` (dans un `DO`) | 1 | Oui | Les rôles sont communs à toute l'instance, mais leur création reste annulable |
| `GRANT` / `REVOKE` | ≈ 30 | Oui | Dont `grant nexora_writer to current_user` |
| `ALTER ROLE … SET` (M7) | 3 | Oui | **Autorisation incertaine** (P33) |
| `ALTER FUNCTION … OWNER` | 2 | Oui | |
| `INSERT` (`private.changeset_tables`) | 1 | Oui | |
| `NOTIFY pgrst` (M7) | 1 | Oui | N'est envoyé qu'au `COMMIT`, donc **jamais en répétition** |

**Absent des fichiers [F]** : `BEGIN` / `COMMIT` / `ROLLBACK` dans les migrations, `CONCURRENTLY`, `VACUUM`, `ALTER SYSTEM`, `CREATE DATABASE` / `TABLESPACE`, `CREATE EXTENSION`, `ALTER TYPE … ADD VALUE`, séquences, `dblink`, `pg_net`, appels réseau. Les contraintes d'exclusion utilisent `btree`, qui ne demande aucune extension.

### 1.2 Points d'attention et parades

| # | Point | Risque | Parade imposée |
|---|---|---|---|
| E1 | Déclencheur sur `auth.users` | Verrou posé jusqu'à la fin de la transaction : une inscription sur DEV pendant la répétition serait **bloquée** | DEV est inutilisé (0 utilisateur [A]) ; transaction courte ; `SET LOCAL lock_timeout = '5s'`, `statement_timeout = '60s'`, `idle_in_transaction_session_timeout = '60s'` |
| E2 | Connexion coupée en cours de transaction | Le serveur annule. Mais une connexion à moitié ouverte pourrait garder le verrou. | Limité par `idle_in_transaction_session_timeout` |
| E3 | Résultat dépendant de l'état de départ (`if not exists` pour `private` et `nexora_writer`) | Un schéma ou un rôle déjà présent serait modifié (puis annulé), ce qui fausserait le test | **Pré-contrôle : si `private` ou `nexora_writer` existe déjà → ARRÊT** |
| E4 | Déclencheurs d'événements de l'hébergé, exécutés dans la transaction | Seul `ensure_rls` est connu (sans appel externe [A]). D'autres déclencheurs standard de Supabase pourraient exister [X]. | **Pré-contrôle : lister chaque déclencheur d'événement et sa fonction. S'il en existe un inconnu, ou un qui appelle `dblink` / `pg_net` / http (ce qui sortirait de la transaction) → ARRÊT** |
| E5 | Réglages de session et pooler | Une connexion réutilisée par le pooler pourrait garder nos réglages [X] | Uniquement `SET LOCAL`, dans la transaction |
| E6 | M7 testée sans bloquer M8 | Un refus de M7 annule toute la transaction et M8 ne serait pas testée | Exécuter M7 **telle quelle**, avec annulation automatique limitée à ce seul fichier (`ON_ERROR_ROLLBACK`) et **un verdict par `ALTER ROLE`** (code d'erreur + message). Arrêt au premier échec pour tous les autres fichiers. |
| E7 | Contraintes vérifiées seulement à la validation | Jamais vérifiées, puisqu'il n'y a pas de `COMMIT` | Sans effet : la répétition n'insère aucune donnée |

### 1.3 Effets qui persistent malgré le ROLLBACK (à accepter explicitement)

* **Journaux** : journaux PostgreSQL et de la plateforme, audit éventuel. Ils contiennent le texte SQL des migrations, sans aucun secret (`CREATE ROLE … NOLOGIN`, sans mot de passe).
* **Statistiques** : `pg_stat_statements` et compteurs d'activité.
* **Compteurs internes** : environ 1 identifiant de transaction, quelques sous-transactions et quelques centaines d'OID. Sans conséquence.
* **Stockage physique** : lignes mortes dans les catalogues système (y compris le catalogue partagé des rôles) et dans le journal d'écriture (WAL), nettoyés automatiquement. Volume négligeable.
* **Aucun** effet sur l'historique des migrations de Supabase, puisque le CLI n'est pas utilisé pour la répétition.

### 1.4 Ce que V2.1 prouve, et ce qu'elle ne prouve pas

* **Prouve** : les 8 fichiers fonctionnent sur PostgreSQL 17.11 hébergé, avec le rôle `postgres` et les extensions et mécanismes propres à Supabase. Elle vérifie les droits pour `CREATE ROLE`, le changement de propriétaire des fonctions, le déclencheur sur `auth.users` et `ALTER ROLE SET` sur les 3 rôles réservés, ainsi que l'interaction avec `ensure_rls`.
* **Ne prouve pas** :
  * Les effets qui demandent un `COMMIT` : rechargement de PostgREST, effet réel de M7, profil créé à l'inscription. Ils sont vérifiés en **V2.4**.
  * Le comportement propre au CLI : une transaction par fichier, rôle de connexion, découpage des instructions, historique des migrations [X]. Il est vérifié en **V2.2**.

---

## 2. Garde-fou M7 : procédure obligatoire en cas d'échec

**Elle s'applique si** :
* un des 3 `ALTER ROLE` est refusé en V2.1 ;
* ou M7 échoue en V2.2 ;
* ou M7 est appliquée mais sans effet en V2.4.

**`supabase migration repair` n'est jamais utilisé par défaut.**

1. **Arrêt immédiat.** Pas de V2.2, pas de `migration repair`, aucune modification de fichier, aucune autre opération sur DEV.
2. **L'erreur exacte vous est présentée** : instruction concernée, rôle visé, code d'erreur, message, DETAIL / HINT, rôle de connexion, réglages de supautils constatés en N2.
3. **Analyse d'impact** :
   * colonnes concernées : `exchange_rates.rate`, `debts.interest_rate`, `recurring_rules.custom_interval`, seuils d'alerte, `bill_reminder_days` ;
   * probabilité qu'une valeur ait plus de 15 chiffres significatifs ;
   * effet sur le cache et les versions ;
   * effet sur l'enchaînement des migrations (M8 bloquée si elles sont poussées dans l'ordre) ;
   * effet sur les preuves (contrôles de précision).
4. **Les alternatives**, chacune avec son coût, ses risques et son effet sur l'empreinte `8eb5d49f…` et la requalification locale :
   * **(a)** Faire autoriser le réglage côté plateforme (support Supabase). Aucun changement du dépôt, mais un délai.
   * **(b)** Une M7 limitée aux rôles acceptés. Le fichier change : nouvelle empreinte, requalification locale.
   * **(c)** Une M7 protégée, qui avertit au lieu d'échouer en cas de refus de droit. Même conséquence qu'en (b).
   * **(d)** Un autre mécanisme de réglage, à étudier, puis à tester en local et sur l'hébergé.
   * **(e)** Tolérer la précision à 15 chiffres (P11 accepté par écrit) et marquer M7 « appliquée » sans l'exécuter (`migration repair`). L'historique de l'hébergé ne correspondrait alors plus à son état réel : dette à documenter, puis à résorber avant la production.
5. **Une recommandation argumentée**, sans aucune exécution.
6. **Votre autorisation explicite et écrite**, qui nomme l'alternative retenue. Elle est ensuite exécutée avec ses propres critères de vérification, puis consignée au suivi (P33).

**Règle d'arrêt générale de V2** : la même démarche (arrêt, erreur exacte, impact, alternatives, autorisation explicite) s'applique à **tout** résultat inattendu en V2.1, V2.2 ou V2.4, et pas seulement à M7.

---

## 3. Plan corrigé : sections modifiées

### V2 — Backend DEV opérationnel (remplace la version précédente)

**V2.1 Répétition encadrée** (aucune trace attendue sur DEV)

* **Pré-contrôle (lecture seule)** :
  * empreinte des fichiers = `8eb5d49f…` ;
  * état initial : `private` et `nexora_writer` absents (E3), 0 utilisateur ;
  * liste des déclencheurs d'événements et de leurs fonctions (E4) ;
  * empreinte « avant » du catalogue : schémas et leurs droits, tables, fonctions, politiques, déclencheurs (dont ceux de `auth.users`), rôles, appartenances et réglages de rôles, privilèges par défaut, déclencheurs d'événements, nombre d'utilisateurs, historique des migrations.
* **Exécution** : `BEGIN` ; `SET LOCAL` des délais (E1, E5) ; les 8 fichiers exécutés tels quels, avec une marque « OK n/8 » chacun ; M7 traitée comme décrit en E6 ; vérifications internes au schéma ; `ROLLBACK`.
* **Post-contrôle (lecture seule)** : empreinte « après » **identique** à l'empreinte « avant ». La moindre différence est traitée comme un incident : arrêt et rapport.
* **Effets persistants acceptés** : uniquement ceux du point 1.3.
* **Si M7 est refusée** : procédure G-M7 (§ 2).

**V2.2 Application réelle**

* Avant : vérifier la version du CLI et le rôle avec lequel il se connecte ; `supabase db push --dry-run` doit annoncer exactement les 8 migrations [X].
* Puis `supabase link` + `db push`.
* Après :
  * historique 8 / 8 ;
  * catalogue identique à celui observé pendant la répétition ;
  * vérifier à qui a été accordé le rôle `nexora_writer` (rôle réellement connecté).
* Règle d'arrêt générale en cas d'écart.

**V2.3 Configuration de l'authentification DEV** et **V2.4 test d'isolation hébergé** : inchangés. V2.4 couvre aussi l'effet réel de M7 et le profil créé à l'inscription. Règle d'arrêt générale.

### Registre des blocages (§ 6), lignes modifiées

| Niveau | Sujet | Pourquoi |
|---|---|---|
| Bloquant immédiat (court) | M7 | Elle est tranchée en V2.1. En cas d'échec, **procédure G-M7 obligatoire : arrêt et décision explicite, aucun contournement par défaut.** Son effet fonctionnel ne bloque pas V3, mais la chaîne de migrations reste arrêtée jusqu'à votre décision. |
| Bloquant immédiat | État de départ de DEV et déclencheurs d'événements inconnus | Les pré-contrôles E3 / E4 de V2.1 peuvent imposer un arrêt |

### Registre des décisions (§ 8), décision modifiée

* **D-4 (remplacée)** : M7 est soumise à la répétition V2.1. En cas d'échec, la procédure G-M7 s'applique : **aucune option n'est autorisée à l'avance**, `migration repair` compris.
* **D-5 (nouvelle, à prendre maintenant)** : accepter les effets persistants inévitables du point 1.3 (journaux, statistiques, compteurs, lignes mortes), seule trace tolérée de V2.1.

### Conclusion opérationnelle (§ 10), points modifiés

**C. Les trois prochaines actions**

1. **V2.1** : répétition encadrée (pré-contrôle, exécution annulée, post-contrôle comparatif).
2. **V2.2** : application réelle, après simulation (`--dry-run`) et vérification du rôle de connexion du CLI.
3. **V2.3 + V2.4** : configuration de l'authentification DEV, puis test d'isolation hébergé. Cela clôt V2.

**D. Action immédiate après validation** : **V2.1**. Elle n'est pas lancée.

**E. Critères de réussite de V2.1**

1. Pré-contrôle conforme : empreinte `8eb5d49f…`, `private` et `nexora_writer` absents, 0 utilisateur, aucun déclencheur d'événement inconnu ni appelant l'extérieur. Sinon, arrêt **avant** `BEGIN`.
2. Script hors dépôt épinglé par SHA-256 ; pooler en mode session ; TLS `verify-full` ; garde-fous G1 / O1 ; uniquement des `SET LOCAL`.
3. Les 8 fichiers exécutés tels quels dans une seule transaction, avec une marque « OK n/8 » chacun. Arrêt au premier échec, sauf pour M7, traitée comme en E6.
4. Vérifications internes conformes :
   * 18 tables `public` + 2 tables `private` ;
   * RLS activée et forcée sur 18 tables ;
   * `nexora_writer` possède les 2 RPC ;
   * `authenticated` sans droit d'insertion ni de modification sur les tables métier ;
   * `anon` sans aucun privilège ;
   * déclencheur présent sur `auth.users`.
5. `ROLLBACK` exécuté, code de sortie 0, marque de fin présente une seule fois.
6. **Empreinte du catalogue après = avant**, à l'identique.
7. Verdict M7 par rôle (`anon`, `authenticated`, `service_role`) : ACCEPTÉ, ou REFUSÉ avec code d'erreur et message. Tout refus déclenche G-M7.
8. Sortie brute archivée hors dépôt avec son empreinte, sans aucun secret.

Si M7 est refusée, la répétition est quand même **réussie** au sens de l'information obtenue. Mais V2.2 reste bloquée jusqu'à votre autorisation (G-M7).

---

**Sections inchangées par rapport à la version que vous avez validée sur le fond** : § 1 à 5 et § 7, la phase V2.3, les phases V3 à V7, la roadmap (§ 10 A) et le diagramme (§ 10 B). Les nouvelles règles d'arrêt s'y appliquent sans les modifier.
<!-- FIN AMENDEMENT-1 -->

---

## Annexe — Demande de l’utilisateur — dernier point de V2.1

<!-- DEBUT DEMANDE-2 : contenu reproduit à l’identique, ne pas modifier -->
Le plan corrigé me convient sur le fond. Avant validation définitive, clarifie uniquement un dernier point de V2.1 :

Le critère « empreinte du catalogue après = avant, à l'identique » doit comparer l'état sémantique et fonctionnel du catalogue (objets, rôles, privilèges, politiques, triggers, réglages, schémas et historique), et non des éléments volatils ou internes susceptibles de changer naturellement malgré le ROLLBACK (OID consommés, statistiques, compteurs internes, traces physiques, etc.).

Précise également que la méthode utilisée pour isoler l'échec de M7 (ON_ERROR_ROLLBACK / savepoint) doit être vérifiée concrètement dans l'outil et le script d'exécution retenus avant utilisation.

Ne modifie aucun fichier et n'exécute rien. Présente la formulation finale à intégrer puis demande une dernière validation.
<!-- FIN DEMANDE-2 -->

---

## Annexe — Amendement 2 — formulation finale de V2.1

<!-- DEBUT AMENDEMENT-2 : contenu reproduit à l’identique, ne pas modifier -->
# V2.1 — formulation finale des deux précisions

Rien n'a été modifié ni exécuté. Voici le texte à intégrer au plan. Il remplace le paragraphe « Post-contrôle » de V2.1 et le critère 6 du § 10 E, et ajoute une étape de préparation et un critère.

---

## A. Empreinte sémantique du catalogue (remplace « empreinte après = avant »)

**Principe.** On compare **l'état fonctionnel** du catalogue : quels objets existent, à qui ils appartiennent, quels droits, politiques, déclencheurs et réglages s'y appliquent. On **ne compare jamais** l'état interne ou physique de la base.

**Méthode**

* Une même requête en lecture seule (`SELECT` uniquement) produit une description canonique :
  * tout est désigné **par nom**, jamais par OID ;
  * les expressions sont rendues en texte (`pg_get_expr`, `pg_get_triggerdef`, `pg_get_functiondef`) ;
  * les droits sont décomposés en lignes (`aclexplode`), avec les noms de rôles ;
  * l'ensemble est trié par nom.
* On conserve cette description **en texte intégral**, plus son SHA-256.
* Elle est prise à trois moments :
  1. **AVANT** : transaction `READ ONLY` distincte, juste avant `BEGIN` ;
  2. **PENDANT** : dans la transaction de répétition, juste avant `ROLLBACK` ;
  3. **APRÈS** : transaction `READ ONLY` distincte, juste après `ROLLBACK`.
* Les trois prises se font dans un intervalle de quelques minutes.

**Inclus dans l'empreinte (sémantique et fonctionnel)**

| Domaine | Éléments comparés |
|---|---|
| Schémas | Noms (hors schémas système et temporaires), propriétaire, droits (dont `CREATE` sur `public`) |
| Tables et vues de `public`, `private` | Nom, type, propriétaire, RLS activée / forcée, droits, colonnes (nom, type, nullabilité, valeur par défaut) |
| Fonctions de `public`, `private` | Signature, propriétaire, `SECURITY DEFINER`, réglages, droits, SHA-256 de la définition |
| Politiques | Table, nom, rôles, commande, expressions `USING` / `WITH CHECK` |
| Déclencheurs | Tous les déclencheurs non internes sur les tables de `public`, `private` et `auth` (définition, état) |
| Déclencheurs d'événements | Nom, événement, fonction, état, étiquettes |
| Rôles | Noms et attributs (`rolsuper`, `rolcreaterole`, `rolcanlogin`, `rolbypassrls`, `rolinherit`…), via `pg_roles` : **jamais de mot de passe** |
| Appartenances | Qui est membre de quel rôle, avec quelles options, par noms |
| Réglages par rôle et par base | `pg_db_role_setting` : c'est là que M7 agit |
| Privilèges par défaut | `pg_default_acl` (rôle, schéma, type d'objet, droits) |
| Extensions | Nom, version, schéma |
| Historique des migrations | Lignes de `supabase_migrations.schema_migrations` (ou « table absente ») |
| Comptage de contrôle | Nombre de lignes dans `auth.users` |

**Exclu volontairement (volatil ou interne)** : OID et tout ordre fondé sur eux ; `relfilenode` ; colonnes système `xmin`, `xmax`, `ctid` ; compteurs de transactions et d'OID ; statistiques (`pg_stat_*`, `pg_statio_*`, `pg_stat_statements`) ; `reltuples` / `relpages` ; dates d'analyse ou de nettoyage ; lignes mortes et encombrement ; positions dans le journal d'écriture (WAL) ; contenu des journaux ; sessions actives.

**Critères**

* **APRÈS = AVANT**, à l'identique (texte et SHA-256) : la répétition n'a laissé aucune trace fonctionnelle.
* **PENDANT ≠ AVANT**, et la différence correspond exactement aux objets attendus des 8 migrations (et, si M7 est acceptée, aux réglages des 3 rôles) : l'empreinte détecte bien les changements. Un « APRÈS = AVANT » obtenu avec une empreinte qui ne verrait rien serait sans valeur.
* **Toute différence APRÈS / AVANT** : arrêt et présentation du diff ligne à ligne. Il s'agit ensuite de déterminer si elle vient de la répétition ou d'une activité extérieure de la plateforme pendant l'intervalle. Aucune conclusion automatique : la règle d'arrêt générale de V2 s'applique.

---

## B. Isolation de l'échec de M7 : vérifiée avant toute utilisation

**Nouvelle sous-étape « V2.1-0 : préparation vérifiée en local »**, avant tout contact avec DEV.

Le mécanisme choisi pour isoler M7 doit être **démontré en local**, avec **le même outil** (même version de `psql`, même image de conteneur que pour N2) et **le même fichier de script** (même SHA-256) que ceux prévus pour DEV. Il s'agit de `\set ON_ERROR_ROLLBACK on` limité au segment M7, avec `ON_ERROR_STOP` rétabli ensuite, ou d'un autre mécanisme. Seuls les paramètres de connexion, fournis par l'environnement, diffèrent.

Banc d'essai : base PostgreSQL jetable ou pile Supabase locale.

| # | Cas testé | Résultat exigé |
|---|---|---|
| T1 | Segment M7 en échec (instruction rendue volontairement fautive dans une **copie de test**, jamais dans la migration) | La transaction **n'est pas interrompue** ; les instructions déjà passées restent actives dans la transaction ; les fichiers suivants (M8) s'exécutent |
| T2 | Capture de l'erreur | Pour **chaque** `ALTER ROLE` : code d'erreur et message rapportés (`LAST_ERROR_SQLSTATE` / `LAST_ERROR_MESSAGE`, disponibles selon la version de `psql` [X] : à constater) |
| T3 | Échec hors du segment M7 | Arrêt immédiat, code de sortie non nul, **aucun `COMMIT`** possible |
| T4 | Tous les chemins (réussite, M7 refusée, autre échec, interruption ou coupure) | Toujours `ROLLBACK`. Aucun chemin du script ne contient `COMMIT`. |
| T5 | Mode de `ON_ERROR_ROLLBACK` | Effectif en exécution **non interactive** (valeur `on`, et non `interactive`) [X] : à constater |
| T6 | Chemin nominal (M7 acceptée) | 8 / 8 OK, verdicts M7 « ACCEPTÉ », puis `ROLLBACK` |

**Règles**

* La sortie de ces tests locaux est archivée hors dépôt avec son empreinte.
* Si un test échoue, ou si la version de `psql` ne fournit pas ce qu'il faut, **arrêt**. Tout mécanisme de remplacement (`SAVEPOINT` explicite piloté par `\if`, etc.) doit passer **les mêmes tests**.
* Un mécanisme qui n'exécuterait plus M7 **telle quelle** (par exemple M7 réécrite dans un bloc `DO`) demande **votre autorisation explicite**.

**Critère ajouté au § 10 E** : « V2.1-0 réussie : les tests T1 à T6 sont passés en local avec l'outil et le script exacts (empreintes consignées) avant toute connexion à NEXORA-DEV. »

---

**Texte final du critère 6 (§ 10 E)** : « Empreinte sémantique du catalogue : APRÈS identique à AVANT (texte et SHA-256), et PENDANT différent d'AVANT, exactement des objets attendus. Les éléments volatils ou internes sont exclus de la comparaison. Toute différence entraîne un arrêt avec présentation du diff. »

Le reste du plan corrigé est inchangé.

Validez-vous cette formulation pour intégrer ces deux précisions et faire du plan la référence définitive ?
<!-- FIN AMENDEMENT-2 -->

---

## Annexe — Validation de l’utilisateur

<!-- DEBUT VALIDATION : contenu reproduit à l’identique, ne pas modifier -->
Valider la version
<!-- FIN VALIDATION -->

---

## Annexe — Acte de validation — décisions actées

<!-- DEBUT ACTE : contenu reproduit à l’identique, ne pas modifier -->
Le plan directeur V1 devient la **référence unique** de la mission Cloud, avec les deux précisions validées :
- **A.** L'empreinte compare l'état fonctionnel du catalogue, prise avant, pendant et après la répétition, en excluant les éléments volatils.
- **B.** V2.1-0 : le mécanisme qui isole M7 est d'abord démontré en local (tests T1 à T6), avec l'outil et le script exacts.

**Décisions actées par cette validation**
- **D-1** : numérotation unique V0 à V7. Les anciens numéros de lots ne servent plus que d'historique.
- **D-2** : V3 peut démarrer dès que le backend DEV est opérationnel. La qualification hébergée complète est déplacée en V6, sur le schéma final.
- **D-4** : si M7 échoue, la procédure G-M7 s'applique (arrêt, erreur exacte, impact, alternatives, votre autorisation explicite). Aucune option n'est autorisée à l'avance, `migration repair` compris.
- **D-5** : les seules traces tolérées de la répétition sont les journaux, les statistiques, les compteurs internes et les lignes mortes.
- **Règle d'arrêt générale de V2** : tout résultat inattendu entraîne un arrêt et une décision explicite de votre part.

**D-3 (écritures sur NEXORA-DEV)** est approuvée sur le principe. Je vous demanderai quand même un feu vert explicite au moment de chaque étape qui touche DEV (V2.1, puis V2.2, puis V2.3–V2.4).

**Prochaine étape : V2.1-0, la préparation vérifiée en local.** Elle ne contacte pas NEXORA-DEV. Elle consiste à :
- écrire le script de répétition hors du dépôt ;
- le tester (T1 à T6) sur une base PostgreSQL jetable ou sur la pile Supabase locale ;
- archiver la sortie hors du dépôt, avec ses empreintes.

Cela demande de créer des fichiers hors du dépôt et de lancer une base locale. Je ne le ferai qu'avec votre accord.

**Où garder le plan** : pour l'instant, il n'existe que dans cette conversation. Je peux l'enregistrer dans une documentation versionnée ou dans une note hors du dépôt, quand vous le souhaiterez.

Autorisez-vous le lancement de V2.1-0 ?
<!-- FIN ACTE -->
