# PVCHAT

PVCHAT est une messagerie instantanée privée (discussions 1-à-1) auto-hébergeable, avec chiffrement de bout en bout côté navigateur et verrouillage individuel des conversations par mot de passe.

Le projet est volontairement conçu sans stack lourde : frontend en JavaScript natif (ES Modules, sans framework ni bundler), API Node.js/Express + WebSocket, base PostgreSQL et reverse-proxy Nginx, le tout orchestré par Docker Compose.

## Comment l'application est découpée (3 conteneurs)

Au lieu de tout empiler sur un seul serveur, PVCHAT tourne dans **3 conteneurs Docker** démarrés ensemble par `infra/docker-compose.yml` :

```text
Navigateur ──► [ Nginx :9080 ] ──(web-net)──► [ Backend Node.js :3000 ] ──(db-net)──► [ PostgreSQL ]
```

**Pourquoi trois conteneurs ?**
- **Un rôle chacun** : le serveur web, la logique applicative et la base de données restent séparés. On peut redémarrer ou mettre à jour le backend sans toucher à la base.
- **Isolation réseau** : seul Nginx est exposé sur la machine (port `9080`). Le backend ne parle qu'à Nginx (`web-net`) et à PostgreSQL, et PostgreSQL est enfermé dans un réseau interne (`db-net`) totalement coupé de l'extérieur.
- **Installation sans prise de tête** : rien à installer sur l'hôte (ni Node, ni Postgres, ni Nginx), Docker télécharge les images et monte tout en une commande.

Voici ce qu'il y a dans chacun :

1. **`pvchat-nginx` (reverse-proxy & frontend)**
   - **Installation** : image officielle `nginx:alpine` (pas de build). Docker monte simplement la config `infra/nginx/default.conf` et le dossier `frontend/` en lecture seule.
   - **Rôle** : porte d'entrée unique. Il renvoie directement les fichiers statiques (`index.html`, CSS, JS) sur `/`, redirige les appels `/api/` et les connexions temps réel `/ws` vers le backend, et applique les en-têtes de sécurité HTTP (CSP, `X-Frame-Options`, `nosniff`, etc.). Passer par un point d'entrée unique évite d'exposer Node.js directement et supprime les problèmes de CORS.

2. **`pvchat-backend` (API REST & WebSocket)**
   - **Installation** : construit à partir de `backend/Dockerfile` sur `node:20-alpine`, exécuté sous l'utilisateur non-root `node`. `npm install --omit=dev` y installe Express, `ws` (WebSocket), `pg` (client PostgreSQL), `bcrypt`, `jsonwebtoken` et `busboy` (streaming d'uploads). Les fichiers envoyés (pièces jointes et avatars) sont stockés dans un volume persistant `pvchat_uploads`.
   - **Rôle** : gère les comptes, l'authentification JWT, les vérifications d'accès, l'enregistrement des messages chiffrés, la diffusion temps réel en WebSocket et le stockage/nettoyage des pièces jointes.

3. **`pvchat-postgres` (base de données)**
   - **Installation** : image officielle `postgres:18-alpine`. Au premier démarrage, `backend/db/init.sql` est exécuté automatiquement pour créer les tables, et les données sont conservées dans le volume Docker `pvchat_pgdata`.
   - **Rôle** : stocke les utilisateurs (mots de passe hashés + clés publiques E2EE), les conversations, les messages chiffrés, les mots de passe de verrouillage et les métadonnées des pièces jointes.

## Fonctionnalités

- Discussions 1-à-1 en temps réel via WebSocket, avec authentification par JWT.
- Chiffrement de bout en bout (E2EE) des messages texte via la Web Crypto API (`ECDH P-256` + `AES-GCM 256`).
- Verrouillage par mot de passe configurable conversation par conversation, propre à chaque utilisateur.
- Envoi de pièces jointes en streaming jusqu'à 512 Mo par fichier (jusqu'à 10 fichiers par message, glisser-déposer, aperçu image et lightbox).
- Mise en forme Markdown dans les messages (gras, italique, barré, code en ligne, blocs de code copiables, citations, spoilers `||...||`).
- Comptes avec tag unique (`#xxxxxx`), recherche par pseudo ou tag, avatar, bio, thèmes et panneau de diagnostic cryptographique.

## Organisation du projet

Le dépôt est découpé en trois parties :

```text
pvchat/
├── frontend/                  # Interface statique (HTML, CSS modulaire, JS Vanilla)
│   ├── index.html             # Application principale
│   ├── login.html / register.html
│   ├── css/                   # Feuilles de style découpées par vue/composant
│   └── scripts/
│       ├── app.js             # Initialisation, gestion des clés et navigation
│       ├── crypto.js          # WebCrypto (ECDH P-256, AES-GCM, stockage local)
│       ├── api.js             # Appels HTTP vers /api
│       ├── websocket.js       # Connexion /ws et reconnexion auto
│       ├── state.js           # État partagé en mémoire
│       ├── chat/              # Messages, déverrouillage, pièces jointes, Markdown
│       └── modals/            # Nouveau chat, paramètres, compte, diagnostic crypto
│
├── backend/                   # API REST et serveur WebSocket (Node.js / Express)
│   ├── Dockerfile             # Image Node 20 Alpine (utilisateur non-root)
│   ├── index.js               # Serveur HTTP, CORS, montage des routes et WS
│   ├── config.js              # Variables d'environnement, limites et quotas
│   ├── db/
│   │   ├── init.sql           # Schéma PostgreSQL
│   │   ├── pool.js            # Connexion PostgreSQL
│   │   └── repositories/      # Requêtes SQL isolées par domaine
│   ├── middleware/            # Vérification JWT, appartenance aux chats, rate limiting
│   ├── routes/                # auth, users, conversations, attachments
│   ├── services/              # Gestion disque, quota et nettoyage des uploads
│   └── ws/socket.js           # Diffusion WebSocket ciblée par participant
│
└── infra/
    ├── docker-compose.yml     # Orchestration PostgreSQL 18, backend et Nginx
    ├── .env.example           # Modèle de configuration
    └── nginx/default.conf     # Reverse-proxy, routage /api et /ws, en-têtes sécurité
```

## Fonctionnement des échanges

À la connexion, le backend vérifie le mot de passe (`bcrypt`) et délivre un JWT valide 24h. Ce token est transmis dans l'en-tête `Authorization: Bearer` pour les requêtes API et en paramètre d'URL à l'ouverture du WebSocket. Lorsqu'un message est envoyé, le serveur enregistre le contenu chiffré en base puis diffuse l'événement `new_message` uniquement aux connexions WebSocket appartenant aux deux participants de la conversation.

Les pièces jointes passent par Nginx sans buffering disque et sont streamées directement via `busboy` sous un nom UUID (`<uuid>.bin`), avec contrôle d'appartenance à la conversation à l'upload comme au téléchargement. Un quota global (20 Go par défaut) et une tâche horaire suppriment automatiquement les fichiers orphelins (> 2h sans message lié) et les fichiers expirés (14 jours par défaut).

> À noter : le chiffrement E2EE porte sur le texte des messages. Les pièces jointes sont protégées par contrôle d'accès serveur (JWT + appartenance à la conversation) mais ne sont pas chiffrées côté client.

## Comment fonctionne le chiffrement (E2EE)

Toute la cryptographie s'exécute dans le navigateur via `window.crypto.subtle` (`frontend/scripts/crypto.js`). Le serveur ne voit jamais les messages en clair et ne connaît aucune clé privée.

1. **Génération et stockage de la paire de clés**
   À la première connexion sur un navigateur, le client génère une paire de clés asymétriques **ECDH sur la courbe P-256**.
   - La **clé privée** (format PKCS#8) est conservée uniquement dans le `localStorage`, scopée par identifiant utilisateur (`pvchat_private_key_<userId>`) pour éviter toute collision entre comptes.
   - La **clé publique** (format SPKI en Base64) est envoyée au serveur (`PUT /api/users/me/public-key`) pour être accessible aux contacts.

2. **Vérification au démarrage**
   À chaque chargement de l'application, le client vérifie mathématiquement (`verifyKeyPair`) que sa clé privée locale correspond bien à la clé publique stockée sur le serveur, en comparant le résultat d'un échange ECDH contre une clé éphémère. En cas d'incohérence ou d'absence de clé locale, une nouvelle paire est générée et synchronisée.

3. **Dérivation de la clé partagée**
   À l'ouverture d'une discussion, le client récupère la clé publique de l'interlocuteur (`GET /api/users/:id/public-key`) et dérive localement une clé symétrique **AES-GCM 256 bits** via ECDH (`deriveSharedKey`). Les deux participants obtiennent exactement la même clé partagée sans jamais l'envoyer sur le réseau.

4. **Chiffrement et déchiffrement des messages**
   Avant l'envoi, chaque message est chiffré en **AES-GCM-256** avec un vecteur d'initialisation (**IV**) aléatoire de 12 octets généré à chaque envoi. Le serveur ne reçoit et ne stocke qu'un payload JSON de la forme :
   ```json
   { "ciphertext": "...", "iv": "..." }
   ```
   À la réception (chargement de l'historique ou WebSocket), le navigateur déchiffre chaque payload à la volée avec la clé partagée de la conversation.

5. **Empreinte, sauvegarde et rotation**
   Depuis les paramètres du compte, chaque utilisateur peut consulter son empreinte SHA-256 (*Safety Number*), télécharger une sauvegarde JSON de sa paire de clés, ou la régénérer (après confirmation du mot de passe du compte). Une modale de diagnostic accessible depuis le chat permet aussi d'inspecter l'état de la session et, après saisie du mot de passe du compte, d'afficher les clés actives.

**Point d'attention :** la clé privée étant stockée dans le navigateur courant, changer d'appareil/navigateur ou régénérer sa paire de clés rend illisibles les anciens messages chiffrés avec l'ancienne clé. L'export de secours permet de conserver une copie de sa paire de clés.

## Comment fonctionne le verrouillage des discussions

Le verrouillage d'une conversation est un mécanisme distinct du chiffrement E2EE : il protège l'accès local à une discussion précise dans l'interface sans casser ni altérer le chiffrement des messages échangés.

- **Propre à chaque participant** : le mot de passe est stocké sous forme de hash `bcrypt` dans la table `conversation_settings`, indexé par `(conversation_id, user_id)`. Si un utilisateur verrouille une discussion, l'autre participant n'est pas affecté et n'en a pas connaissance.
- **Synchronisation multi-onglets** : quand le mot de passe d'une conversation est défini, modifié ou retiré (`PUT /api/conversations/:id/password`), le serveur notifie en WebSocket uniquement les autres sessions du même utilisateur pour mettre l'état de verrouillage à jour immédiatement.
- **Écran de déverrouillage** : tant qu'une discussion protégée est verrouillée, son aperçu dans la barre latérale n'est pas déchiffré, les messages ne sont pas affichés (remplacés par un écran de saisie inline) et la barre de composition est désactivée.
- **Vérification et anti-bruteforce** : le déverrouillage passe par `POST /api/conversations/:id/unlock` (limité à 30 essais/minute). Modifier ou supprimer la protection impose de resaisir le mot de passe actuel de la discussion (limité à 10 requêtes/minute).
- **Reverrouillage automatique** : l'état déverrouillé est conservé uniquement en mémoire vive pour une seule conversation active (`state.unlockedConversationId`). Changer de conversation, recharger la page ou cliquer sur le bouton de verrouillage rapide dans l'en-tête reverrouille immédiatement la discussion.

## Lancement

Prérequis : Docker et Docker Compose.

1. Créer le fichier d'environnement à partir du modèle :
   ```bash
   cp infra/.env.example infra/.env
   ```
   Modifier `infra/.env` pour définir les identifiants PostgreSQL (`DB_USER`, `DB_PASSWORD`, `DB_NAME`), un `JWT_SECRET` aléatoire et, si besoin, `WEB_PORT` (`9080` par défaut).

2. Démarrer les conteneurs :
   ```bash
   cd infra
   docker compose up -d --build
   ```

3. Ouvrir `http://localhost:9080` dans le navigateur.

### Variables d'environnement utiles (backend)

En plus de `infra/.env`, le backend accepte les variables optionnelles suivantes (configurables dans `infra/docker-compose.yml`) :

- `CORS_ORIGIN` : origines autorisées séparées par des virgules (`*` par défaut).
- `MAX_STORAGE_QUOTA` : quota disque global des pièces jointes en octets (20 Go par défaut).
- `ATTACHMENT_TTL_DAYS` : durée de rétention des pièces jointes avant suppression automatique (14 jours par défaut).

### Tests

Une suite de tests d'intégration API/sécurité est disponible dans `backend/` :

```bash
cd backend
npm test
```
