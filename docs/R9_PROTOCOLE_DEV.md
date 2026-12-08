# R9 — Protocole de qualification sur NEXORA-DEV (préparation, 06/12/2026)

**Statut : exécutée sur NEXORA-DEV le 06/12/2026 (§ 12) — R9 LEVÉE POUR V4.4**, à rejouer à la
clôture de V4.5. **Rejouée sur le code V4.5 le 08/12/2026 (§ 13.7) — R9 LEVÉE POUR V4.5.** Aucune action sur PROD. La campagne R9 elle-même n'a entraîné aucun commit ni
push ; V4.4 a été versionnée ultérieurement par le commit
`364309a1b86fa130f5694e28bdfcb6bab5a593d6` (07/12/2026), local et non poussé à cette date.

**Mise à jour du 08/12/2026 (V4.5).** V4.5 a été développée et qualifiée **en local**. Le rejeu de
R9 sur le code V4.5 est **préparé et répété en local, mais non exécuté sur DEV** (§ 13). Son
exécution attend l'examen de V4.5 par l'utilisateur et une **nouvelle autorisation**
(`AUTORISATION-R9-NEXORA-DEV-V45`).

**Mise à jour du 08/12/2026 (V45-REC).** V4.5 est versionnée par le commit local `8cba568`. La
réserve V45-1 est **levée sur DEV** : lecture de la configuration, puis campagne distincte
**V45-REC** (parcours réel de réinitialisation, navigateur 44 / 0, SQL 10 / 0, § 13.6). Le rejeu
de R9 reste **non exécuté** et attend toujours l'autorisation `AUTORISATION-R9-NEXORA-DEV-V45`.

**Mise à jour du 08/12/2026 (rejeu R9 V4.5).** Sur autorisation explicite
(`AUTORISATION-R9-NEXORA-DEV-V45`), le rejeu a été exécuté sur NEXORA-DEV selon le § 13.4, avec des
outils inchangés : campagne **43 / 0**, SQL **11 / 0**, **PASS** (§ 13.7).

## 1. Définition originale de R9

**Source : cadrage technique V4.0 du 22/11/2026**, tableau « Risques », § 4. Ce cadrage figure
dans le rapport de session ; il n'est pas recopié dans le dépôt, et le suivi technique y renvoie
sous le nom « R9 du cadrage V4.0 ».

| # | Risque | Effet | Parade prévue |
|---|---|---|---|
| R9 | V4.4 et V4.5 modifient `CloudApp` et `useCloudSession`, validés en V3.7 | Régression de V3 (ordre PKCE, isolation) | `CloudBoot.test.ts` et l'ensemble des tests V3 restent obligatoires ; parcours V3.7 relancé sur DEV à la clôture |

**Suivi dans `docs/SUIVI_TECHNIQUE.md` (section V4.4).**
- **Réserve 1** : « parcours V3.7 non relancé sur NEXORA-DEV alors que V4.4 modifie `CloudApp` et
  `useCloudSession` ». Le volet local est satisfait.
- **Arbitrage du 06/12/2026** : report accepté « à la prochaine qualification sur NEXORA-DEV, à
  la clôture de la phase V4 (après V4.5), sur autorisation d'accès ».
- **Consolidation** : R9 doit être qualifiée « avec les deux points du démarrage anticipé »
  (adresses de retour de lien ; vérification en cours).
- **Qualification finale** : R9 reste ouverte, non bloquante.

**Point à arbitrer (A).** R9 vise **V4.4 et V4.5**. V4.5 (sécurité du compte) modifiera de
nouveau ces deux fichiers. Une qualification DEV faite maintenant ne peut lever R9 **que pour
V4.4**. Le même protocole devra être rejoué à la clôture de V4.5. L'alternative est d'attendre
cette clôture, comme le prévoit l'arbitrage du 06/12.

## 2. Ce que V4.4 change dans le périmètre de R9

Diff V4.4 : `CloudApp.tsx` +270 / −30 lignes, `useCloudSession.ts` +130 / −13 lignes.

| Garantie V3.7 | Modification V4.4 qui la touche |
|---|---|
| G1 : échange PKCE terminé avant le routeur | Démarrage anticipé de `CloudBoot`, limité aux adresses déjà propres, avec la session du SDK stockée et l'absence de réseau constatée |
| G2 : adresse nettoyée avant le routeur | `isPristineHref`, vérifiée au lancement et au moment du montage |
| G3 : message de retour de lien | Inchangé ; le message n'est transmis qu'à l'écran de connexion |
| G4 : aucune route sans décision de la barrière | Nouvel état `offline` ; décision anticipée ; garde « vérification en cours » ; conservation de l'utilisateur hors ligne (correction de la qualification finale) |
| Isolation (V3.7 étape 9 ; V3.4-c) | Suppression du cache à la fin de session, étendue à l'état hors ligne ; changement de compte |
| Chemin d'écriture en ligne | Transport créé à la demande, garde de connectivité avant le dépôt (`cloudWorkspace.ts`) |

## 3. Déjà démontré localement, et ce qui reste à faire sur DEV

**Faits.** Toutes les preuves locales portent sur le code final, build `CloudApp-B69f0210.js`, pile
Supabase locale, Chromium.

| Garantie | Démontré localement | Reste à démontrer sur DEV | Pourquoi DEV |
|---|---|---|---|
| G1, PKCE réel | Codes **fictifs** seulement (échange refusé) ; `CloudBoot.test.ts` 28 tests | Un **vrai** code PKCE, émis par l'Auth de DEV après une inscription, échangé ; session ouverte ; code retiré avant le routeur | Auth réelle, SMTP et adresse de retour réels ; jamais exercés sur le code V4.4 |
| Pas de démarrage anticipé lors d'un vrai retour de lien | run21 : 6 adresses de retour, hors ligne | Vrai retour `?code=` en ligne : aucune requête `/auth/v1/health`, routeur monté après l'échange | Latences réelles de l'Auth |
| G2, G3 sans écriture | run21 : nettoyage avant le routeur ; message « lien invalide » ou « sans session » | Les 3 cas de démarrage sans écriture déjà passés en V3.7 (11 / 11) : sans lien, code sans vérificateur, lien expiré | Non-régression du test V3.7 lui-même |
| G4, barrière de session | run19, run21 (liens profonds, vérification refusée, révocation) | Route protégée sans session → connexion ; rechargement → session restaurée, `getUser` puis chargement | `getUser` et chargement réels (18 tables DEV) |
| Isolation dans l'interface et le cache | run21 (changement de compte, cache de A supprimé) ; run19 | Étape 9 de V3.7 : déconnexion de A, cache supprimé ; B dans le même navigateur, aucune donnée de A, seul le cache de B | Données réelles de DEV |
| Déconnexion entre onglets | Tests `CloudMultiTab` (jsdom) ; V3.7 DEV 17 / 17 (code d'avant V4.4) | Deux onglets : déconnexion dans l'un, l'autre revient à la connexion, cache supprimé | Jamais rejoué sur le code V4.4 |
| Isolation dans l'API (RLS) | Serveur inchangé depuis T5 (05/12) : 9 migrations, V4.4 n'en ajoute aucune | Contrôle en **lecture** seulement : avec le jeton de B, 0 ligne de A | La RLS n'est pas touchée par V4.4 ; la tentative d'intrusion en écriture n'est **pas** reprise |
| Écriture en ligne | run19 (R5, items 8 à 12) ; T5 DEV (code d'avant V4.4) | Les lots d'accueil du **nouveau** compte seulement (4 au plus) | Couche de connectivité V4.4 face au vrai serveur |

**Hors périmètre de R9** (V6 ou autre point ; non anticipé) :
- hors ligne sur DEV, démarrage à froid par la coquille sur un hébergement réel : V6.3 ;
- Firefox et Safari : V6.3 ;
- déploiement Netlify : V6 ;
- P56, révocation et PostgREST : V4.5 puis V6.2 ;
- R5 sur DEV ;
- performance ;
- intrusion en écriture (RLS inchangée).

## 4. Périmètre minimal proposé

**Phase 0, contrôles préalables, sans écriture** (premier geste de l'exécution autorisée).
- DEV joignable : `GET /auth/v1/health`.
- Relevé SQL en **lecture seule**, avec le lanceur T5 qui refuse tout ce qui n'est pas
  `READ ONLY` puis `ROLLBACK` :
  - schéma et 9 migrations identiques à la référence T5 ;
  - empreinte des données hors campagne ;
  - sessions ;
  - comptes de test.

**Phase 1, répétition locale** (pile Supabase locale ; serveur de courrier local Mailpit au lieu
de Mailtrap). Même script, cible `local` ; vrai code PKCE local. Un échec arrête la procédure
avant DEV.

**Phase 2, campagne DEV.** Un seul passage ; un deuxième seulement en cas d'échec dû au script.

| Étape | Contenu | Écritures sur DEV |
|---|---|---|
| R9-1 | Démarrage sans écriture : sans lien ; `?code=` sans vérificateur (autre contexte) ; lien expiré (erreur dans le fragment). Ordre routeur / nettoyage instrumenté (méthode run21) | aucune (GET seulement) |
| R9-2 | Inscription réelle unique (`R9DEV-<6 hex>`, adresse du bac à sable) ; message lu par l'API Mailtrap en lecture ; lien ouvert dans le **même** contexte. Vérifier : `?code=` échangé, session ouverte, code retiré **avant** le montage du routeur, aucune requête `/health`, aucun montage anticipé | 1 compte Auth, `flow_state` PKCE |
| R9-3 | Accueil du nouveau compte (premier compte `R9DEV-…`) ; espace en ligne ; cache égal au serveur | au plus 4 lots, nouveau compte seulement |
| R9-4 | Rechargement : session restaurée, `getUser` puis chargement. Nouveau contexte sans session : route protégée → connexion | aucune |
| R9-5 | Deux onglets du nouveau compte : déconnexion dans l'un → l'autre revient à la connexion, cache supprimé | aucune (sessions) |
| R9-6 | Isolation : nouveau compte déconnecté, cache supprimé. S2 se connecte dans le même navigateur : aucune donnée `R9DEV`, seul le cache de S2. API `GET` avec le jeton de S2 : 0 ligne `R9DEV`. S2 **en lecture seule** | aucune (connexion de S2) |
| Fin | Déconnexion de tous les contextes ; aucune erreur JavaScript ; module Cloud chargé = build qualifié | — |

**Garde-fous** (repris de V3.7, P57, P62 et T5, appliqués par le navigateur de test avant tout
envoi) :
- Hôte de l'API = référence NEXORA-DEV des outils V3.7 et T5, sinon arrêt. Toute autre cible
  Supabase est refusée, PROD comprise.
- Jeton d'autorisation obligatoire dans l'environnement (modèle T5).
- Seuls joignables : `localhost:5173`, l'API DEV et l'API Mailtrap (lecture).
- Au plus **1** inscription et **3** connexions par mot de passe.
- `apply_changeset` : au plus **4** lots, nouveau compte seulement.
- Bloqués : `resolve_changeset`, `DELETE` REST, toute écriture de S2. Un blocage arrête la
  campagne.
- Résultats sans adresse, jeton ni mot de passe.

**Critères de levée (pour V4.4).**
- Toutes les étapes PASS, 0 erreur JavaScript, 0 requête bloquée.
- Relevé SQL avant / après :
  - schéma identique ;
  - données hors campagne identiques ;
  - seuls ajouts : le compte `R9DEV` et ses lignes d'accueil ;
  - sessions revenues à l'état initial (sauf `last_sign_in_at`).
- Preuves dans `/workspaces/nexora-n2/r9-dev/`, avec leur propre manifeste.

## 5. Prérequis techniques

| Prérequis | État au 06/12/2026 (constat local, sans accès à DEV) |
|---|---|
| Code à qualifier | Code final V4.4, empreinte du diff hors `docs/` `abc70e04…3cc5f2` ; **non commité**. T5 avait été construit depuis un `git archive` de commit. Voir la décision (B) |
| `npm run check` complet | Pas relancé depuis la correction de la qualification finale (dernière exécution : 2 079 / 2 079). **À relancer avant DEV** (local) |
| Build DEV | Procédure V3.7 et T5 : `VITE_DATA_BACKEND=supabase`, URL DEV, clé `anon` depuis `SUPABASE_ANON_KEY` (variable **présente**, non affichée), servi sur `localhost:5173` en port strict |
| Adresse de retour Auth DEV `http://localhost:5173/**` | Configurée par l'utilisateur en V3.7 ; **non vérifiable** sans le tableau de bord : **à confirmer par l'utilisateur** |
| Bac à sable SMTP (Mailtrap) | `MAILTRAP_ACCOUNT_ID`, `MAILTRAP_API_TOKEN`, `MAILTRAP_INBOX_ID` **présentes** ; validité vérifiée à la phase 0 (lecture) |
| Relevés SQL en lecture seule | `SUPABASE_DB_PASSWORD` **présente** ; lanceur T5 `sql-lecture.sh` disponible |
| Compte de test existant pour l'isolation | S2 (identifiants hors dépôt, dossier de parcours V3.7) |
| Outillage | Playwright 1.65.1 et Chromium (`/workspaces/nexora-n2/v3-7/tools`) ; pile Supabase locale active (répétition) |
| Migrations | Local : 9 ; DEV : 9 au 05/12 (T5). V4.4 n'en ajoute aucune. Revérification en lecture à la phase 0 |
| Projet DEV actif (pas en pause) | Non vérifiable sans accès : phase 0 |

## 6. Risques et effets sur les données de test

| Risque | Effet | Parade |
|---|---|---|
| Adresse de retour retirée ou modifiée sur DEV | Le lien revient vers l'URL du site (cas P42) : PKCE non qualifiable | Confirmation préalable ; le script s'arrête si le lien ne pointe pas vers `localhost:5173` |
| Lien ouvert dans un autre contexte | Code sans vérificateur : « lien sans session » (comportement V3.7 attendu, pas une qualification de G1) | Ouverture dans le même contexte, vérifiée par le script |
| Limite d'envoi de courriels ou quota du bac à sable | Inscription refusée ou message absent | Une seule inscription ; arrêt propre, pas de nouvel essai automatique |
| Version de l'Auth hébergée changée depuis le 05/12 (SDK figé 2.119.0) | Écart de comportement | Version relevée par `/health` à la phase 0 et consignée |
| Écriture accidentelle sur un compte existant | Altération de données de test | Liste blanche, plafonds et blocages ; S2 en lecture seule ; relevé SQL avant / après |
| Code non commité | Traçabilité moindre qu'en T5 | Décision (B) |
| Secrets | Exposition | Clé `anon` publique dans le build ; mot de passe de la base pour les relevés seulement, jamais affiché ; aucun secret dans les preuves |
| PROD | — | Aucun accès : hôte vérifié avant toute requête |

**Effets sur DEV, à accepter explicitement.**
- **1 utilisateur Auth confirmé** `R9DEV-…`, avec son profil, ses réglages et ses lignes d'accueil
  (4 lots au plus).
- Lignes **persistantes** : ni suppression physique, ni suppression logique prévue. Elles
  rejoignent l'inventaire P49 (décision A6 ouverte).
- 1 message dans le bac à sable ; des lignes `flow_state` et de session (fermées en fin de
  campagne) ; `last_sign_in_at` de S2 modifié.
- Aucune autre donnée modifiée ; aucun changement de schéma, d'Auth ou de RLS.

**Variante sans nouveau compte** : R9-1 et R9-4 à R9-6 seulement, avec S2. G1 (vrai PKCE) ne
serait **pas** qualifié sur DEV : R9 ne pourrait pas être levée entièrement.

## 7. Conformité

- **Migrations** : aucune nouvelle (9 en local, 9 sur DEV ; V4.4 n'en ajoute pas).
- **Architecture** : aucun changement. SDK 2.119.0 inchangé (décision B) ; décisions V4.0
  respectées ; aucun code modifié pour la campagne.
- **PROD** : aucun accès ni aucune modification ; refus codé dans le script.
- **Configuration Supabase** : aucune modification par Claude. Si l'adresse de retour n'est plus
  autorisée, seul l'utilisateur peut la rétablir dans le tableau de bord ; ce serait un
  changement de configuration DEV à décider.

## 8. Déroulé proposé après autorisation

1. Décisions (A), (B) et (C), puis confirmation de l'adresse de retour.
2. `npm run check` complet en local, puis build DEV et empreintes.
3. Écriture du script `r9dev.cjs` sur le modèle de `t5dev.cjs` et `boot-navigateur.cjs`, puis
   répétition locale avec vrai PKCE par Mailpit (phase 1).
4. Phase 0 sur DEV (lecture), puis phase 2 dans la fenêtre autorisée.
5. Relevé SQL après la campagne, preuves et manifeste, mise à jour du suivi technique (R9 levée
   pour V4.4, ou non).

## 9. Autorisations et décisions demandées

- **(A) Portée** : R9 pour V4.4 maintenant, puis nouveau passage à la clôture de V4.5 ; ou report
  à la clôture de V4.5 (arbitrage du 06/12).
- **(B) Code** : commit V4.4 préalable (build depuis un `git archive`, comme T5) ; ou build
  depuis l'espace de travail, avec une copie des sources et leurs empreintes dans les preuves.
- **(C) Données DEV** : 1 inscription `R9DEV`, au plus 4 lots sur ce compte, connexion de S2 en
  lecture, lecture du bac à sable Mailtrap, relevés SQL en lecture seule ; ou la variante sans
  nouveau compte.
- **Fenêtre d'accès à NEXORA-DEV** et confirmation de l'adresse de retour `localhost:5173`.

## 10. Arbitrages retenus et prérequis vérifiés (06/12/2026)

**Arbitrages de l'utilisateur.**
- (A) R9 pour V4.4 maintenant ; à rejouer après V4.5.
- (B) Build depuis l'espace de travail, sans commit. Sources exactes, empreintes, build et preuves
  archivés.
- (C) Scénario complet avec vrai PKCE. Compte `R9DEV` et données persistantes inventoriés (A6).
  S2 strictement en lecture seule.

**Prérequis vérifiés en local, sans accès à DEV** (`/workspaces/nexora-n2/r9-dev/preparation/`,
manifeste vérifié).
- `npm run check` : 75 fichiers, **2 080 / 2 080**, typage et build réussis.
- Code identique au code qualifié en local (empreinte `abc70e04…`).
- Clé publique : rôle `anon`, projet NEXORA-DEV, identique aux builds V3.7, P62 et T5.
- Aucune autre référence de projet Supabase dans le dépôt ni dans les outils ; CLI Supabase non
  liée.
- Variables présentes : mot de passe de la base, accès Mailtrap.
- Image `psql` présente ; Playwright 1.65.1 ; port 5173 libre ; identifiants de S2 présents.

**Limite de la répétition locale.** La pile locale a `enable_confirmations = false` : une
inscription locale ouvre la session sans courriel ni code PKCE. La répétition locale couvre donc
R9-1 et R9-3 à R9-6, mais **pas** le vrai PKCE de R9-2. Elle reprend la logique déjà validée sur
DEV en V3.7 (`p42.cjs`, `e2e/parcours-cloud.cjs`). La configuration locale n'est pas modifiée.
*Précisé en § 11 :* l'échange d'un vrai code PKCE local a finalement pu être répété, par un lien
magique local, sans modifier la configuration ; seul le courriel d'inscription (`type=signup`) et
son envoi par Mailtrap restent propres à DEV.

**Adresse de retour** : `http://localhost:5173/**` **confirmée** par l'utilisateur dans les
Redirect URLs de NEXORA-DEV (06/12/2026). Prérequis satisfait ; aucune modification de la
configuration Auth.

**Statut** : protocole prêt à être exécuté. **En attente du signal explicite de lancement** et de
la fenêtre d'intervention, communiqués au lancement. Aucune opération sur DEV avant ce signal.

## 11. Préparation locale (06/12/2026)

**Cadre.** Autorisation de l'utilisateur limitée à la préparation locale. Aucune connexion ni
opération sur NEXORA-DEV ou PROD, aucune modification de configuration Auth ou Supabase, aucune
donnée créée sur DEV, aucun commit, push ni déploiement. Code de l'application **non modifié**
(empreinte du diff hors `docs/` toujours `abc70e04…`). Preuves : `/workspaces/nexora-n2/r9-dev/`
(`README.txt`, manifeste global `SHA256SUMS-preparation-locale`, 396 fichiers, vérifié).

### 11.1 Sources et builds (décision B)

- **Sources archivées** : 345 fichiers (suivis et non suivis non ignorés), empreinte SHA256 de chacun,
  archive tar déterministe (`c0629dc5…`), état Git et diff complet par rapport à `63e665b`. Aucun
  fichier `.env` réel, aucun dossier `local/`.
- **Builds construits depuis l'archive extraite**, après contrôle de l'extrait contre les empreintes
  (et non depuis l'espace de travail).
- **Build DEV**, construit deux fois, avec 85 fichiers identiques à chaque fois (reproductible) :
  - module `CloudApp-DvWSoxej.js` ;
  - seule URL Supabase intégrée : NEXORA-DEV, aucune URL locale ;
  - clé `anon` NEXORA-DEV (empreinte `f2dc36e2…`).
- **Build local** construit depuis la même archive : **identique octet pour octet** au build qualifié
  `CloudApp-B69f0210.js`, sur les 85 fichiers. Fait mesuré : l'archive est le code qualifié en local.
- Les noms de modules diffèrent entre les deux builds parce que l'URL et la clé y sont intégrées.

### 11.2 Outils

Les outils sont dans `/workspaces/nexora-n2/r9-dev/scripts/`, avec leur manifeste ; chaque lanceur
vérifie ce manifeste avant de démarrer.

| Outil | Rôle |
|---|---|
| `r9dev.cjs` | Campagne R9-1 à R9-6, cibles `local` et `dev`, garde-fous, résultats sans secret |
| `executer.sh local\|dev` | Procédure enchaînée : phase 0 (relevés SQL et contrôles), campagne, relevés après, comparaisons, manifeste |
| `lancer.sh` | Sert le build (boucle locale seulement) et lance la campagne ; `blanc-dev` = contrôle à blanc |
| `sql-lecture.sh`, `schema.sql` | Copies du lanceur et du relevé de structure T5 (seul le nom d'application change) |
| `r9dev-etat.sql` | État en lecture seule : Auth, sessions hors campagne, inventaire R9DEV (A6), empreintes des données hors campagne et par compte connu |
| `comparer-etat.py`, `comparer-schema.py` | Critères de levée vérifiés automatiquement (avant / après, structure / référence) |
| `sans-reseau.cjs` | Préchargement : toute connexion hors boucle locale échoue et est consignée |
| `autotest-refus.sh`, `autotest-garde-fous.sh` | Autotests des refus et des garde-fous |

### 11.3 Garde-fous et conditions d'arrêt, tels qu'ils sont codés

**Refus avant tout réseau** (code 3 ou 2). Le script refuse de démarrer si l'une de ces conditions
n'est pas remplie :
- cible `local` ou `dev` ;
- pour DEV : jeton `R9_AUTORISATION`, API = NEXORA-DEV, application sur `http://localhost:5173`,
  clé de rôle `anon` du projet NEXORA-DEV, accès Mailtrap présent ;
- autotests interdits sur DEV ;
- dossier de sortie hors du dépôt ;
- fichier du compte de campagne inexistant (une seule inscription) ;
- build conforme : URL intégrées, clé, module Cloud attendu, et fichiers servis identiques au build.

**Navigateur** (routage de chaque contexte, avant envoi).
- Origines joignables : l'application et l'API de la cible seulement.
- R9-1 : `GET` et `HEAD` seulement.
- Plafonds fixes :

  | Action | Plafond | Usage par la campagne |
  |---|---|---|
  | Inscription (adresse de campagne, défi S256, retour `BASE/`) | 1 | 1 |
  | Ouverture de lien (`type` attendu, retour vers l'application) | 1 | 1 |
  | Échange PKCE | 1 | 1 |
  | Connexion par mot de passe (campagne ou S2) | 3 | 1 |
  | Lots, en R9-3 et sur le compte de campagne seulement | 4 | 4 |

- L'accueil produit **exactement 4 lots**. C'est mesuré en local, et c'est la même séquence que sur
  DEV en V3.7 (4 lots, parcours S1 à S4).
- Lots refusés : suppression, ligne ou profil d'un autre compte, tout lot de S2.
- Déconnexion en portée `local` seulement.
- Tout le reste est **bloqué**, notamment `resolve_changeset`, `DELETE` et les écritures REST.
- Les service workers sont bloqués dans les contextes de test, pour que toute requête passe par le
  garde-fou. La coquille hors ligne est hors périmètre de R9 (V6.3).

**Node** : `fetch` restreint aux appels suivants :
- application servie (contrôle du build) ;
- `GET /auth/v1/health` ;
- boîte de courrier en lecture ;
- en local seulement, demande du lien magique.

**Arrêt.** La campagne s'arrête au **premier** blocage ou au premier contrôle en échec. Les sessions
encore ouvertes sont ensuite fermées par l'interface, et le script **attend la réponse du serveur**.

### 11.4 Résultats mesurés (pile locale, Chromium)

| Contrôle | Résultat |
|---|---|
| Refus, sous blocage réseau | **17 / 17**, aucune tentative de connexion |
| Contrôle à blanc DEV : build DEV servi sur `localhost:5173`, sous blocage réseau | **4 / 4**, aucune requête vers DEV ni vers Mailtrap |
| Garde-fous, second passage | **11 / 11** : `resolve_changeset`, `DELETE`, 5e lot, 2e inscription, autre hôte, projet Supabase tiers (« PROD » fictif), déconnexion globale, 2e ouverture de lien, écriture de S2, connexion d'un autre compte, lien renvoyé ailleurs (arrêt **avant** ouverture). Chaque cas : blocage avant envoi, arrêt sur le premier blocage, session fermée côté serveur (204) |
| Répétition complète, version définitive | **45 / 45** ; comparaison SQL avant / après **10 / 10** |
| Procédure enchaînée `executer.sh local` | Phase 0 conforme, 45 / 45, comparaison 10 / 10 |

**Mesures de la répétition.**
- R9-1 : nettoyage de l'adresse 4 ms (code sans vérificateur) et 22 ms (lien expiré) avant le
  montage du routeur ; aucune requête d'écriture.
- R9-2 : vrai code PKCE local émis par l'Auth locale (lien magique), échangé par le SDK de
  l'application dans le contexte qui détient le vérificateur. Mesures :
  - code retiré de l'adresse 4 à 8 ms avant le montage du routeur ;
  - routeur monté 11 ms **après** la fin de l'échange ;
  - 0 requête `/auth/v1/health`.
- R9-3 :
  - 4 lots acceptés ;
  - cache égal au serveur sur les 18 tables ;
  - comptes `R9DEV` : 41 lignes (1 profil, 1 réglages, 1 compte, 38 catégories).
- R9-4 : `getUser` en premier, puis les données ; instantané identique après rechargement.
- R9-5 : déconnexion propagée au second onglet ; cache supprimé.
- R9-6, avec S2L (équivalent local de S2, avec des données) :
  - aucune donnée de campagne dans l'interface, le cache ou l'API (18 tables) ;
  - données de S2L inchangées.
- SQL avant / après, inchangés :
  - Auth hors campagne ;
  - sessions hors campagne et sessions de S2L ;
  - données hors campagne ;
  - empreinte de S2L ;
  - structure.
- SQL, ajouts : seul le nouveau compte, confirmé, 0 session, 0 jeton actif, 0 `flow_state`, 4 lots
  appliqués.

**Comptes fictifs créés, pile locale seulement** :
- 1 « S2L » ;
- 27 « `r9dev-…` » (répétitions et autotests) ;
- 1 compte de sonde.

Identifiants dans `repetition/comptes-locaux/` (mode 600), hors manifeste. Aucune adresse, aucun
jeton et aucun mot de passe dans les 396 fichiers de preuves (vérifié par recherche).

### 11.5 Défauts trouvés et corrigés pendant la préparation (script, pas l'application)

1. **Observateur du DOM non remis à zéro** avant la connexion de S2 : faux échec de R9-6
   (répétition 1 : 38 / 1). La marque vue pendant R9-3 à R9-5 restait mémorisée. Correction : remise
   à zéro sur l'écran de connexion, contrôlé sans donnée de campagne.
2. **Après un arrêt, la déconnexion de nettoyage n'attendait pas la réponse du serveur.** L'attente
   s'interrompait sur le blocage, si bien que 6 sessions sont restées ouvertes, sur des comptes
   fictifs locaux, au premier passage des autotests. Corrigé : au second passage, 11 / 11 et
   **aucune** session restée ouverte (110 → 110). Sans cette correction, un arrêt sur DEV aurait
   laissé une session ouverte.
3. **Message d'arrêt** : il citait le dernier blocage, pas le premier. Exemple, cas du 5e lot :
   l'application interroge ensuite `resolve_changeset` sur le sort de son lot, ce qui est aussi
   bloqué. Corrigé.

**Constat (sonde).** La déconnexion de l'application envoie `POST /auth/v1/logout?scope=local`
(204). Fermer le navigateur avant cette réponse laisse la session ouverte côté serveur : c'est la
cause des 2 sessions de S2L pendant sa préparation. Le script attend donc chaque réponse.

**Aucun défaut de l'application.**

### 11.6 Non couvert par la répétition locale (déductions, non mesurées)

- **Branche DEV de R9-2** : courriel d'inscription (`type=signup`), bac à sable Mailtrap, adresse de
  retour de DEV. Le code reprend `e2e/parcours-cloud.cjs`, validé sur DEV en V3.7 (liens
  `pkce_…`, retour vers `localhost:5173`, mêmes 4 lots d'accueil). `AuthScreen.tsx` n'est pas
  modifié par V4.4.
- **Relevés SQL sur DEV** : `r9dev-etat.sql` n'a été exécuté que sur la pile locale
  (GoTrue v2.197.0). `auth.flow_state.user_id` est supposé présent sur DEV ; `auth.identities` et
  `private.changesets` ont déjà été lus en T5. Une erreur arrêterait la phase 0 sans effet
  (transaction en lecture seule).
- **Structure** : le local diffère de DEV (fonction `rls_auto_enable()` de la plateforme, droits),
  comme au relevé T5. La phase 0 compare donc DEV à la **référence DEV de T5**
  (`dev-schema-apres-20261205T222729Z.txt`), pas au local. Le comparateur a été validé sur les deux
  relevés DEV de T5.
- Latences réelles et délai du courriel (attente bornée à 120 s).

### 11.7 Procédure d'exécution sur DEV (après autorisation explicite)

```bash
cd /workspaces/nexora-n2/r9-dev && R9_AUTORISATION=AUTORISATION-R9-NEXORA-DEV-V44 ./scripts/executer.sh dev
```

1. Contrôle du manifeste des scripts.
2. **Phase 0, lecture seule** : relevés de structure et d'état. Arrêt sans aucune écriture dans ces
   cas :
   - structure différente de la référence DEV de T5 ;
   - un compte `R9DEV` existe déjà ;
   - S2 absent.
3. **Campagne** :
   - build DEV servi sur `localhost:5173` et contrôlé ;
   - `GET /auth/v1/health` (version de l'Auth consignée) ;
   - lecture de Mailtrap ;
   - R9-1 à R9-6.
4. **Relevés après**, toujours faits ; comparaisons automatiques ; manifeste de
   `r9-dev/campagne/`.

**Durée (déduction)** : environ 5 minutes de trafic DEV. En local, la campagne dure environ 25 s ;
sur DEV, il faut ajouter au plus 120 s d'attente du courriel et les relevés.

**Inventaire attendu sur DEV (A6)**, d'après la mesure locale et la séquence DEV de V3.7 :
- 1 utilisateur Auth confirmé `r9dev-…@example.com` et 1 identité ;
- 41 lignes : 1 profil, 1 réglages, 1 compte `R9DEV-…-courant`, 38 catégories ;
- 4 lots appliqués ;
- 0 session et 0 jeton actif en fin de campagne ;
- `last_sign_in_at` de S2 mis à jour.

Identifiants dans `r9-dev/compte/compte-r9dev.env` (mode 600), hors manifeste.

**Arrêt avant l'ouverture du lien** (constaté en local, cas « redirection ») : 1 ligne `flow_state`
PKCE non consommée reste, et le compte n'est pas confirmé.

**Reprise.** Aucun nouvel essai automatique. Le script refuse de recommencer si le compte de
campagne existe. Un second passage sans nouvelle décision n'est possible que si l'arrêt survient
**avant** l'inscription (phase 0, contrôle du build, R9-1). Après l'inscription, la reprise relève
d'une décision de l'utilisateur.

### 11.8 Verdict de préparation

**Dispositif prêt à être lancé sur NEXORA-DEV.**
- Code archivé et build DEV reproductible.
- Refus, garde-fous et conditions d'arrêt vérifiés.
- Répétition complète conforme.
- Procédure enchaînée répétée.

L'exécution reste soumise à l'autorisation explicite de l'utilisateur et à la fenêtre
d'intervention.

## 12. Exécution sur NEXORA-DEV (06/12/2026)

**Autorisation de l'utilisateur** (06/12/2026) : exécution unique, selon ce protocole et le
périmètre préparé. Conditions :
- garde-fous et plafonds respectés ;
- S2 en lecture seule ;
- arrêt au premier écart ;
- aucun nouvel essai après l'inscription ;
- aucune suppression improvisée ;
- inventaire A6 ;
- ni PROD, ni configuration, ni commit.

**Commande** : `R9_AUTORISATION=… ./scripts/executer.sh dev`, **un seul passage**, de 20:49:09Z à
20:49:51Z. Code de retour 0. Aucun arrêt, aucun blocage, aucun nouvel essai.

Preuves : `/workspaces/nexora-n2/r9-dev/campagne/`
- `execution-20261206T204909Z.txt` : journal complet ;
- `resultats/` : console, JSON, journal du serveur ;
- `sql/` : 4 relevés ;
- `SHA256SUMS` : 8 fichiers, vérifié ;
- `inventaire-donnees-persistantes.txt` et son manifeste `SHA256SUMS-inventaire`.

Recherche dans les preuves : aucune adresse, aucun jeton, aucun mot de passe ni secret.

### 12.1 Phase 0 et préalables (faits mesurés)

- **Structure DEV** : identique à la référence DEV de T5 sur 20 lignes de structure :
  - 9 migrations ;
  - fonctions ;
  - empreintes RLS, droits et fonctions.
- **État avant** :
  - 8 utilisateurs, 0 compte `R9DEV` ;
  - 6 sessions (A 2, B 2, R1 1, S1 1) ;
  - S2 : 0 session ;
  - 0 `flow_state` ;
  - 254 lignes métier.
- **Build servi** : 85 / 85 fichiers identiques au build DEV archivé, module `CloudApp-DvWSoxej.js`,
  seule URL intégrée NEXORA-DEV.
- **Auth DEV** : `GET /auth/v1/health` → 200, GoTrue **v2.199.0**.
- **Mailtrap** : lisible (HTTP 200, 7 messages).

### 12.2 Résultats par étape (Chromium, build DEV sur `localhost:5173`)

| Étape | Résultat | Mesures |
|---|---|---|
| R9-1 démarrage sans écriture | **4 / 4** | Code sans vérificateur : message « lien sans session », adresse nettoyée 14 ms avant le montage du routeur. Lien expiré : message « lien invalide », nettoyage 5 ms avant le routeur. Route protégée sans lien : écran de connexion, aucun message. **Aucune** requête vers l'API |
| R9-2 inscription et PKCE réel | **12 / 12** | Voir le détail ci-dessous |
| R9-3 accueil | **3 / 3** | Solde 1 000,00 ; **4 lots** (plafond 4), tous `200 / applied` ; tables `profiles`, `user_settings`, `categories`, `accounts` ; cache = serveur sur les 18 tables |
| R9-4 rechargement, contexte sans session | **4 / 4** | Session restaurée ; `getUser` en premier puis les données ; aucune requête de santé ; instantané identique. Nouveau contexte : route protégée → connexion, aucun stockage partagé |
| R9-5 deux onglets | **2 / 2** | Déconnexion dans l'onglet 1 (serveur 204) ; l'onglet 2 revient à la connexion ; cache du compte supprimé |
| R9-6 isolation, S2 en lecture seule | **8 / 8** | Voir le détail ci-dessous |
| Contrôles du build et préalables | **6 / 6** | — |
| Fin de campagne | **4 / 4** | Voir le détail ci-dessous |
| **Total** | **43 / 43, 0 échec** | — |

**R9-2, inscription et vrai PKCE** :
- 1 inscription, avec défi S256 et retour `http://localhost:5173/` ;
- message « e-mail de confirmation envoyé », aucune session avant la confirmation ;
- courriel reçu dans Mailtrap ;
- lien `type=signup`, jeton `pkce_…`, retour `localhost:5173`, vérifié **avant** l'ouverture ;
- lien ouvert dans le même contexte ; retour sur l'application avec `?code=`, sans jeton dans
  l'adresse ;
- **1** `POST /auth/v1/token?grant_type=pkce`, réponse 200, en 104 ms ;
- code retiré **2 ms avant** le montage du routeur ;
- routeur monté **3 ms après** la fin de l'échange (pas de montage anticipé) ;
- **0** requête `/auth/v1/health` ;
- session ouverte, e-mail confirmé, écran d'accueil, 0 lot.

**R9-6, isolation** :
- après la déconnexion du compte de campagne, l'écran de connexion ne montre aucune donnée de la
  campagne ;
- S2 se connecte dans le même navigateur : 1 connexion par mot de passe sur les 3 permises ;
- interface (4 écrans, observateur du DOM), cache et API (`GET` avec le jeton de S2, 18 tables) :
  0 ligne de la campagne et 0 ligne d'un autre compte ;
- seul le cache de S2 existe ;
- données de S2 identiques pendant l'étape, **aucun lot de S2** ;
- déconnexion de S2 : serveur 204, cache et session supprimés.

**Fin de campagne** :
- 0 requête bloquée ;
- compteurs : inscription 1 / 1, lien 1 / 1, échange PKCE 1 / 1, connexions 1 / 3, lots 4 / 4 ;
- déconnexions côté serveur : 204 et 204 ;
- 0 erreur JavaScript ;
- module chargé : `CloudApp-DvWSoxej.js`.

### 12.3 Relevés SQL avant / après (lecture seule)

Comparaison automatique : **10 / 10**.

| Contrôle | Avant | Après |
|---|---|---|
| Structure (20 lignes) | = référence T5 | Identique |
| Auth hors campagne | 8 utilisateurs, `c1d46157…` | Identique |
| Sessions hors campagne et hors S2 | 6, `4ddd0add…` | Identique |
| S2 : sessions / jetons actifs | 0 / 0 | 0 / 0 ; seule `last_sign_in_at` change (→ 20:49:38Z) |
| Données métier hors campagne | 254 lignes, `8c1f4892…` | Identique |
| Empreintes des 8 comptes connus (A, B, P42, R1, S1 à S4) | — | Toutes identiques (S2 : 68 lignes, `fc3f9f3c…`) |
| Totaux Auth | 8 utilisateurs, 6 sessions, 6 jetons, 0 `flow_state` | 9 utilisateurs, 6, 6, 0 |
| Compte `R9DEV` | Aucun | 1, confirmé, 0 session, 0 jeton, 0 `flow_state`, 4 lots appliqués |

### 12.4 Données persistantes (inventaire A6 / P49)

Compte de campagne **conservé** : aucune suppression prévue ni effectuée.
- **Auth** : uid `a549ea6a…`, adresse `r9dev-e84fb2-<4 hex>@example.com`, 1 identité, confirmé.
- **Données** : marque `R9DEV-e84fb2`, **41 lignes** (`profiles` 1, `user_settings` 1, `accounts` 1,
  `categories` 38), 0 supprimée.
- **Synchronisation** : 4 lots dans `private.changesets`.
- **Identifiants** : `r9-dev/compte/compte-r9dev.env` (mode 600, hors manifeste).
- **Autres effets** :
  - `last_sign_in_at` de S2 mis à jour ;
  - 1 courriel dans le bac à sable Mailtrap.

  Rien d'autre n'a été modifié.

### 12.5 Verdict

**R9 est levée pour V4.4.** Tous les critères de levée du § 4 sont satisfaits et mesurés sur
NEXORA-DEV :
- toutes les étapes PASS, 0 erreur JavaScript, 0 requête bloquée ;
- structure identique ;
- données hors campagne identiques ;
- seuls ajouts : le compte `R9DEV` et ses lignes d'accueil ;
- sessions revenues à l'état initial, sauf `last_sign_in_at`.

Les garanties V3.7 sont donc vérifiées sur le code V4.4, sur la vraie Auth DEV :
- G1, PKCE réel échangé avant le routeur ;
- G2, adresse nettoyée avant le routeur ;
- G3, messages de retour de lien ;
- G4, aucune route sans décision de la barrière ;
- isolation dans l'interface, le cache et l'API ;
- déconnexion entre onglets ;
- absence de démarrage anticipé lors d'un vrai retour de lien.

**Limites.**
- La levée ne vaut **que pour V4.4**. R9 vise aussi V4.5, qui modifiera de nouveau `CloudApp` et
  `useCloudSession` : le même protocole devra être **rejoué à la clôture de V4.5**
  (arbitrage A ; nouvelle autorisation requise).
- Hors périmètre, inchangé :
  - hors ligne sur DEV, coquille du service worker et hébergement réel (V6.3) ;
  - Firefox et Safari ;
  - performance ;
  - intrusion en écriture (RLS inchangée).

## 13. Rejeu à la clôture de V4.5 — préparation locale (08/12/2026)

**Cadre.** Mission V4.5 exclusivement locale. Le rejeu est **préparé et répété en local, sans
aucune exécution sur DEV**. Aucune connexion à NEXORA-DEV ni à PROD, aucune clé DEV lue (dossier
`local/` non consulté), aucun commit. Les outils et preuves de V4.4 (`r9-dev/`) ne sont **pas
modifiés** : le rejeu travaille sur des copies, dans `/workspaces/nexora-n2/v4-5/r9-rejeu/`.

### 13.1 Ce que V4.5 change pour R9

- **`CloudApp`** :
  - `CloudBoot` s'abonne aux événements d'authentification **seulement** pour un retour de lien
    de réinitialisation (code **et** marqueur `nexora_flow=recovery`). Les retours de lien
    d'inscription (R9-2) suivent donc le même chemin qu'en V4.4.
  - Barrière : écran de réinitialisation en attente, compte désactivé hors ligne.
- **`useCloudSession`** : ajout de `signOutEverywhere`. La déconnexion `local` (R9-4, R9-5) est
  inchangée.
- **`cloudWorkspace` (P56)** : un `GET /auth/v1/user` précède désormais chaque écriture et chaque
  page de `pull_changes`. Le garde-fou de `r9dev.cjs` **autorise déjà** `GET /auth/v1/user`
  (§ 11.3) : aucun garde-fou n'a été assoupli. Les 4 lots de R9-3 restent conformes, puisque la
  vérification ne crée aucun lot.
- `recover` et `PUT /auth/v1/user` restent **bloqués** par le garde-fou : R9 ne teste pas la
  réinitialisation sur DEV. Elle a été qualifiée par la campagne distincte V45-REC (§ 13.5,
  § 13.6).

### 13.2 Outils (copies adaptées)

Les copies sont dans `v4-5/r9-rejeu/scripts/`, avec un nouveau manifeste `SHA256SUMS` vérifié
par chaque lanceur.

| Fichier | Adaptation |
|---|---|
| `r9dev.cjs` | Jeton d'autorisation **`AUTORISATION-R9-NEXORA-DEV-V45`** (le jeton V44 est refusé) ; en-tête. Aucune autre ligne modifiée |
| `lancer.sh` | Chemins du rejeu ; module local `CloudApp-BMBPBduG.js` (build final, après la revue ; build de la répétition conservé dans `build/build-local-avant-revue/`) ; identifiants S2L **lus** dans `r9-dev/` (compte fictif local existant, non modifié) ; module DEV fourni par `R9_CLOUDAPP_DEV` (connu seulement après le build DEV), arrêt s'il est absent |
| `executer.sh` | Chemins et jeton V45 ; référence de structure locale = relevé V4.4 (`local-schema-avant-final-20261206T204233Z.txt`) ; **phase 0 DEV** : le compte `R9DEV` de V4.4 (uid `a549ea6a…`), **conservé**, doit être le **seul** compte de campagne, sans session ni jeton. Tout autre état arrête avant la campagne |
| `comparer-etat.py` | Contrôle ajouté `R9DEV_ANCIENS_DONNEES` : l'inventaire du compte V4.4 doit rester identique |
| `autotest-refus.sh` | Jeton V45, cas « jeton V4.4 refusé » ajouté, clé DEV **factice** (rôle `anon`, projet NEXORA-DEV, signature factice) : aucune clé réelle n'est nécessaire, puisque les refus sont décidés avant tout réseau |
| `autotest-garde-fous.sh` | Chemins du rejeu |
| `build-dev.sh` (nouveau) | Build DEV depuis l'**archive des sources V4.5** (décision B), deux fois, comparaison, seule URL intégrée = NEXORA-DEV, nom du module Cloud. Exige le jeton V45 et la clé publique DEV fournie à l'exécution. Mode d'autotest à clé factice, avec sorties hors de `build/` |
| `sql-lecture.sh`, `schema.sql`, `r9dev-etat.sql`, `comparer-schema.py`, `serveur-statique.cjs`, `sans-reseau.cjs`, `prep-s2-local.cjs` | Copies identiques |

**Sources V4.5 archivées** dans `v4-5/sources/`, comme en V4.4 : liste, empreintes, archive tar,
état Git, diff par rapport à `60bb7ff` (§ 13.3).

### 13.3 Résultats mesurés en local

Code V4.5 **avant la revue technique**, build local `CloudApp-Cr6Ji0cA.js` (GoTrue v2.197.0,
Chromium). La revue du 08/12/2026 a corrigé la demande de réinitialisation, qui n'est jamais
appelée par R9 (`recover` est bloqué par le garde-fou). Le module `CloudApp` et tous les autres
fragments du build final ont un contenu identique ; seul le fragment `auth` diffère (suivi
technique, « Revue technique »). La répétition n'a donc pas été refaite. Les refus avant réseau ont
été rejoués sur les outils pointés vers le build final : **18 / 18**. Preuves dans
`v4-5/r9-rejeu/preparation/` et `v4-5/r9-rejeu/repetition/`.

| Contrôle | Résultat |
|---|---|
| Refus avant réseau (`autotest-refus.sh`, préchargement `sans-reseau.cjs`, clé DEV factice) | **18 / 18**, dont « jeton V4.4 refusé » |
| Refus des lanceurs | `executer.sh dev` sans jeton ou avec le jeton V44 → code 3 ; `lancer.sh dev` sans module DEV → code 10 ; `build-dev.sh` sans jeton → code 3 |
| Procédure enchaînée `executer.sh local` | Phase 0 : structure identique à la référence V4.4. Campagne **45 / 45**, 0 requête bloquée, 0 erreur JavaScript, 4 lots |
| Vrai PKCE local (R9-2) | Code retiré **3 ms avant** le montage du routeur ; routeur monté **4 ms après** l'échange ; aucune requête `/health` |
| Comparaison SQL avant / après | **11 / 11**, dont le nouveau contrôle `R9DEV_ANCIENS_DONNEES` (27 inventaires antérieurs identiques) |
| Garde-fous (`autotest-garde-fous.sh`) | **11 / 11** : blocage avant envoi, arrêt sur le premier blocage, sessions fermées (204) |
| Comparateur et phase 0 DEV | Fichiers seulement, sur les relevés DEV de V4.4. Phase 0 acceptée sur l'état actuel attendu (compte V4.4 seul, sans session) et refusée sur l'état antérieur ; comparaison conforme **10 / 10** ; altération de l'ancien compte détectée |
| `build-dev.sh` (clé **factice**, sorties hors de `build/`) | Refus sans dossier dédié et sans clé factice. Build reproductible (85 fichiers), seule URL intégrée = NEXORA-DEV, module Cloud identifié |
| Archive des sources V4.5 (`v4-5/sources/`, 351 fichiers) | Avant la revue (`bd278c4e…`, conservée dans `sources/avant-revue/`) : build construit depuis l'extrait identique au build `CloudApp-Cr6Ji0cA.js`. **Après la revue** (`28263444…`) : extrait conforme aux empreintes, build construit depuis l'extrait **identique octet pour octet** au build final `CloudApp-BMBPBduG.js` (85 fichiers) |

**Non couvert localement** (déductions) :
- le courriel d'inscription par Mailtrap et les relevés SQL sur DEV (outils inchangés, validés sur
  DEV en V4.4) ;
- le nom du module Cloud du build DEV réel : il dépend de la clé intégrée et ne sera connu qu'au
  build autorisé.

### 13.4 Procédure sur DEV (après examen de V4.5 et autorisation explicite)

Prérequis :
- **réserve V45-1 vérifiée sur DEV** (lecture de la configuration Auth, autorisation distincte) :
  vérification préalable à la qualification distante, puis à refaire sur PROD avant tout
  déploiement (§ 13.5). *Satisfait le 08/12/2026 : V45-1 PASS sur DEV (§ 13.6) ; PROD reste à
  vérifier avant tout déploiement* ;
- **décision** sur le versionnement : construire depuis l'archive `v4-5/sources/` (code qualifié)
  ou depuis un commit V4.5 reproduisant ses empreintes. *Satisfait : commit `8cba568` ; les 319
  fichiers hors `docs/` de l'archive `28263444…` lui sont identiques (vérifié fichier par
  fichier). `build-dev.sh` construit depuis cette archive, comme V45-REC* ;
- **clé publique DEV** dans `SUPABASE_ANON_KEY`, accès **Mailtrap** (lecture), mot de passe de
  lecture SQL (`SUPABASE_DB_PASSWORD`), fournis par l'utilisateur ;
- **jeton** `AUTORISATION-R9-NEXORA-DEV-V45`.

```bash
cd /workspaces/nexora-n2/v4-5/r9-rejeu && R9_AUTORISATION=AUTORISATION-R9-NEXORA-DEV-V45 ./scripts/build-dev.sh
```

```bash
cd /workspaces/nexora-n2/v4-5/r9-rejeu && R9_CLOUDAPP_DEV=<module indiqué par build-dev.sh> ./scripts/lancer.sh blanc-dev
```

```bash
cd /workspaces/nexora-n2/v4-5/r9-rejeu && R9_AUTORISATION=AUTORISATION-R9-NEXORA-DEV-V45 R9_CLOUDAPP_DEV=<module indiqué par build-dev.sh> ./scripts/executer.sh dev
```

Le contrôle à blanc (`blanc-dev`) n'émet aucune requête vers DEV. La procédure enchaînée reprend
§ 11.7 : phase 0 en lecture seule, campagne R9-1 à R9-6, relevés après, comparaisons, manifeste.
Inventaire attendu : **un second** compte `r9dev-…` (41 lignes, 4 lots, aucune session), le compte
V4.4 inchangé, `last_sign_in_at` de S2 mis à jour.

*Exécutée le 08/12/2026 avec ces trois commandes, dans cet ordre, sans nouvelle tentative : § 13.7.*

### 13.5 Points ouverts pour la décision de l'utilisateur

- **Adresse de retour de la réinitialisation** (réserve V45-1 du suivi). Il faut vérifier que
  l'Auth de DEV, puis celle de PROD, accepte `<origine>/?nexora_flow=recovery`. R9 ne le couvre
  pas. Il y a deux possibilités :
  - lire la configuration Auth en lecture seule ;
  - ajouter une étape « réinitialisation » à la campagne : 1 demande, 1 courriel Mailtrap, 1
    changement de mot de passe du compte de campagne. Cela ouvrirait `recover` et
    `PUT /auth/v1/user` dans le garde-fou.

  Ces deux possibilités demandent une autorisation distincte. **Rien n'est préparé** pour la
  seconde.

  *Tranché le 08/12/2026 : les deux ont été faites, la seconde **hors de R9**. La configuration a
  été lue (relevé de l'utilisateur), puis le parcours a été qualifié par la campagne distincte
  V45-REC, avec ses propres outils, son jeton et son compte dédié. Le garde-fou de R9 **n'est pas
  modifié** : `recover` et `PUT /auth/v1/user` y restent bloqués (§ 13.6). V45-1 : PASS sur DEV ;
  PROD à vérifier avant tout déploiement.*
- **Sort du compte `R9DEV` de V4.4** (décision A6) : conservé ; le rejeu en tient compte.

### 13.6 Campagne V45-REC sur NEXORA-DEV (08/12/2026) et effet sur le rejeu

**Fait, mesuré.** Campagne distincte de R9, exécutée sur autorisation explicite le 08/12/2026
(23:11 UTC), avec le jeton `AUTORISATION-V45-RECUPERATION-NEXORA-DEV` (le jeton R9 y est refusé).
Le détail figure dans le suivi technique, « V45-1 et campagne V45-REC sur NEXORA-DEV ».
- **Outils et preuves** : `/workspaces/nexora-n2/v4-5/v45-recuperation-dev/` (protocole
  `PROTOCOLE.md`, manifestes `SHA256SUMS`, preuves de campagne dans `campagne/`). Ce sont des
  copies dérivées de `r9-rejeu/scripts/` ; `r9-dev/` et `r9-rejeu/` ne sont **pas modifiés**.
- **Build DEV** : construit depuis l'archive `28263444…` (319 fichiers hors `docs/` identiques au
  commit `8cba568`), reproductible, 85 fichiers, module `CloudApp-DKn_2RwZ.js`.
- **Résultat : navigateur 44 / 0, SQL 10 / 0.** Le parcours réel est qualifié de bout en bout :
  - courriel « Reset your password » avec un seul lien `type=recovery`, jeton `pkce_` et
    `redirect_to` exact ;
  - retour avec `code` et marqueur, puis échange PKCE 200 ; code et marqueur retirés avant le
    routeur ;
  - `PUT /auth/v1/user` 200, puis `logout?scope=others` 204 ; second appareil révoqué (403) ;
  - ancien mot de passe refusé, nouveau accepté.
- **Inchangé** : `R9DEV` (`a549ea6a…`), dernière connexion et inventaire (41 lignes) compris ; les
  8 comptes connus ; les comptes, sessions et données hors compte dédié ; le schéma (identique à
  la référence T5).
- **Compte dédié** `v45rec-…` (`d492b489…`) : conservé, sans session, ni jeton actif, ni donnée
  métier ; identifiants hors dépôt (`v45-recuperation-dev/compte/`, mode 600).

**Effet sur le rejeu R9.** Déduction, tirée de la lecture des outils du rejeu ; non mesurée :
- **Phase 0** : elle ne compte que les comptes `r9dev-` (`r9dev=1`) et exige que `R9DEV` n'ait ni
  session ni jeton. Le compte `v45rec-` ne modifie aucune de ces conditions : elle reste
  satisfaite.
- **Comparaisons** : elles portent sur un relevé avant et un relevé après la campagne R9. Le compte
  `v45rec-` figure dans les deux relevés, et dans l'empreinte « hors R9 » de chacun. Il doit
  rester inchangé pendant R9.
- **Volumes** : DEV compte désormais **10** utilisateurs, et non 9 ; le rejeu en ajoutera un
  onzième (`r9dev-…`).
- **Aucun outil du rejeu n'est à modifier** ; le jeton et la procédure du § 13.4 sont inchangés.

*Confirmé par la mesure le 08/12/2026 (§ 13.7). La phase 0 a été acceptée avec `r9dev=1` et 10
utilisateurs. Les comptes hors R9, V45REC compris, sont restés identiques. Le compte V45REC est
inchangé.*

### 13.7 Rejeu exécuté sur NEXORA-DEV (08/12/2026) — R9 levée pour V4.5

**Cadre.** Autorisation explicite de l'utilisateur, jeton `AUTORISATION-R9-NEXORA-DEV-V45`, DEV
seulement. Les trois commandes du § 13.4 ont été exécutées dans l'ordre, sans nouvelle tentative et
sans arrêt. Il n'y a eu aucun accès à PROD, aucun changement de schéma ou de configuration
Supabase, aucun commit et aucun push.

**Protocole et outils inchangés (mesuré).**
- `r9-rejeu/scripts/` : 14 fichiers, conformes à leur manifeste (vérifié par chaque lanceur) et au
  manifeste `v4-5/SHA256SUMS` de la clôture.
- `r9-dev/` (V4.4) : conforme à `SHA256SUMS-preparation-locale` et à `campagne/SHA256SUMS`, aucun
  fichier créé ou modifié.
- Garde-fou inchangé : `recover` et `PUT /auth/v1/user` bloqués, aucune requête bloquée pendant la
  campagne.

**Résultats mesurés.**

| Étape | Résultat |
|---|---|
| `build-dev.sh` | Deux constructions identiques (85 fichiers) ; seule URL intégrée : NEXORA-DEV ; module `CloudApp-DKn_2RwZ.js` ; liste `f1f0e906…`, **identique au build de V45-REC** (§ 13.6) |
| `lancer.sh blanc-dev` | **4 / 4**, aucune requête vers DEV ni vers Mailtrap |
| Phase 0 | Structure identique à la référence T5 (20 lignes) ; `r9dev=1`, compte V4.4 `a549ea6a…` sans session ni jeton ; 10 utilisateurs |
| Campagne R9-1 à R9-6 (23:33 UTC) | **43 PASS / 0 FAIL** (V4.4 : 43 / 43) ; vrai PKCE : code retiré 3 ms avant le routeur, monté 4 ms après l'échange, 0 requête `/health` ; 4 lots `applied`, cache égal au serveur ; deux onglets ; S2 isolée (interface, cache, API : 0 ligne étrangère sur 18 tables) ; 0 erreur JavaScript |
| Comparaison SQL | **11 PASS / 0 FAIL** : comptes hors R9 (9, V45REC compris), sessions hors R9 (6), données métier hors R9 (255 lignes), 8 comptes connus, S2 sans session, ancien R9DEV et son inventaire, schéma : identiques. Utilisateurs 10 → 11, sessions 6 → 6, jetons actifs 6 → 6, flux PKCE 0 → 0 |
| Nouveau compte `r9dev-…` (`3405974c…`) | Confirmé, 0 session, 0 jeton, 0 flux, 4 / 4 lots, 41 lignes |
| Contrôle complémentaire V45REC (lecture seule) | Compte, journal et données identiques à la fin de V45-REC ; écarts des totaux dus au seul nouveau compte R9DEV |

**Preuves** (`/workspaces/nexora-n2/v4-5/r9-rejeu/`) :
- `campagne/` : manifeste `SHA256SUMS` (8 fichiers, `6001d3c1…`) ;
- `controle-v45rec/` : manifeste propre (`839768c6…`) ;
- `preparation/` : build, contrôle à blanc, `execution-dev.out` ;
- manifeste complémentaire `SHA256SUMS-execution-dev-20261208` (20 fichiers, `0b9bb253…`) ;
- identifiants du nouveau compte dans `compte/` (mode 600, hors manifestes).

**Aucun secret** dans les preuves (contrôlé, 0 occurrence).

**Déductions, non mesurées.**
- R9 ne couvre ni la réinitialisation (qualifiée par V45-REC, § 13.6) ni le mode hors ligne D4
  (qualifié en local).
- L'intrusion en écriture de l'étape 9 de V3.7 n'est toujours pas reprise (décision C). La RLS est
  inchangée depuis T5, ce que la comparaison du schéma confirme.

**Comptes conservés sur DEV** : `R9DEV` V4.4 (`a549ea6a…`), `R9DEV` V4.5 (`3405974c…`) et V45REC
(`d492b489…`). Aucun n'a de session. Leur sort relève d'une décision distincte de l'utilisateur
(décision A6).

**Conclusion.** **R9 levée pour V4.5** (réserve V45-8 du suivi technique). V4.5 est clôturée ; voir
le suivi technique, « Verdict — clôture de V4.5 ».
