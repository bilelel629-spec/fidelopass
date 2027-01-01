# Fidelopass Connect

Connect tourne à côté du logiciel de caisse. Il lit une scannette réservée à Fidelopass, ajoute le passage du client et affiche un court message, sans prendre le clavier ni la souris.

## Fonctionnement

- **Scannette en mode série.** Connect ouvre son port. Il ne surveille jamais le clavier et n'écrit rien dans la caisse. Un lecteur en mode clavier n'est donc pas pris en charge.
- **Un scan ajoute un tampon.** La même carte est ignorée pendant 5 minutes dans le commerce (`connect_terminals.cooldown_minutes`). Les cartes à points sont refusées avec un message.
- **Commandes.** Les codes imprimés « Utiliser une récompense » et « Consulter une carte » valent 30 secondes, pour la carte suivante.
- **Message et son** après la réponse du serveur seulement. En cas de coupure, Connect dit que rien n'est confirmé.
- **Connexion par le navigateur.** Connect ne voit jamais le mot de passe. Le site renvoie un code à usage unique vers `127.0.0.1`, donc uniquement vers ce même ordinateur, et Connect n'accepte que la réponse à sa propre demande, pendant 10 minutes (`Core/BrowserLogin.cs`).
- **Démonstration** tant que l'ordinateur n'est pas associé : `FID-DEADBEEF` est une carte fictive, aucun passage réel n'est ajouté.

## Association

1. Dans Connect, **Se connecter**. Le navigateur s'ouvre sur `/dashboard/connect` : se connecter à Fidelopass, choisir le point de vente, puis **Autoriser cet ordinateur** (propriétaire ou administrateur). Sans navigateur sur la caisse, **Utiliser un code** et le créer sur cette page depuis un autre appareil. Pendant le pilote, aucun menu ne mène à cette page : l'application n'est pas encore distribuée aux autres commerçants.
2. Le code, transmis par le navigateur ou recopié, sert une fois et expire après 10 minutes.
3. L'ordinateur reçoit son propre jeton, gardé dans le trousseau du Mac ou chiffré par Windows. La base ne garde que son empreinte.
4. **Retirer** dans le tableau de bord coupe l'accès au scan suivant.

## Serveur

| Route | Usage |
| --- | --- |
| `GET /api/connect/open` | Renvoie le navigateur vers la page d'autorisation du site. |
| `GET /api/connect/terminals` · `DELETE /api/connect/terminals/:id` | Caisses associées (commerçant) |
| `POST /api/connect/pairing-codes` | Nouveau code (commerçant) |
| `POST /api/connect/claim` | Échange du code contre un jeton (application) |
| `GET /api/connect/me` | Vérification de l'association (application) |
| `POST /api/connect/scan` | Passage, récompense ou consultation (application) |

L'application s'identifie avec l'en-tête `x-connect-token`. Chaque scan porte un `request_id`, conservé lors des renvois. La fonction Postgres `connect_apply` verrouille la carte, puis enregistre ensemble le solde, l'historique et l'opération : un renvoi, un double scan ou deux caisses simultanées ne comptent qu'une fois. Les cartes Wallet sont mises à jour ensuite.

La migration `20261230150000_fidelopass_connect.sql` doit être appliquée avant de publier l'API. Voir [la mise en ligne](connect-mise-en-ligne.md).

## Code

- `apps/connect/Core` : découpage des trames, commandes, échanges avec le serveur.
- `apps/connect/Serial` : port série et reconnexion automatique.
- `apps/connect/Mac` : interface AppKit et moteur .NET, reliés par des lignes JSON.
- `apps/connect/Windows` : interface Windows Forms.
- `apps/connect/PhoneTest` : essai avec un iPhone, en démonstration.

## Essayer sur la base de test

```bash
npm run connect:test
```

Le site répond sur le port 4421 et l'API sur le port 3101. Dans Connect, **Réglages techniques**, saisir `http://localhost:3101`. HTTP n'est accepté que vers l'ordinateur lui-même.

Sans scannette, `python3 apps/connect/Mac/essai.py "/chemin/Fidelopass Connect.app"` ouvre l'application avec un port série virtuel : chaque code tapé arrive comme un vrai scan. **Réglages techniques** permet aussi d'envoyer un code.

## Construire

```bash
apps/connect/Mac/build.sh /chemin/de/sortie
```

Le résultat est `Fidelopass-Connect-Mac.dmg`. Le copier dans `public/telechargements/` : c'est le fichier proposé dans l'espace commerçant.

Mac : Xcode Command Line Tools, SDK .NET 10 et `npm ci`. Le paquet fonctionne à partir de macOS 14, sur Apple Silicon et Intel. Sans réglage, il porte une signature locale, pour les essais seulement : macOS bloque sa première ouverture.

Pour le paquet public, `FIDELOPASS_SIGN_ID` donne le nom du certificat « Developer ID Application » du trousseau et `FIDELOPASS_NOTARY_PROFILE` le profil `notarytool` : le script signe, envoie à Apple et attache la validation.

```bash
dotnet publish apps/connect/Windows/Windows.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true
```

## Tests

```bash
dotnet test apps/connect/Tests/Tests.csproj
npm run test:connect
npm run test:connect:db
```

`test:connect:db` écrit dans une vraie base de test puis retire ses lignes. Il refuse de démarrer sans `CONNECT_TEST_HOST`, qui doit être l'hôte de cette base.

## Reste à vérifier

- La L8BL Pro par câble et en Bluetooth, d'autres modèles, et tout lecteur sur Windows.
- L'application Windows sur un poste Windows : elle est seulement compilée. Fenêtre, message, son, démarrage automatique, veille.
- Un logiciel de caisse réel au premier plan.
- La signature de l'application Windows.

## Formats vérifiés dans le code source

Audit de la branche principale au commit `333dbd6`.

| Support | Symbologie | Données encodées |
| --- | --- | --- |
| [Apple Wallet](../api/services/apple-wallet.ts) | Code 128, QR, PDF417, Aztec | `clients.wallet_code`, sinon `clients.id` |
| [Google Wallet](../api/services/google-wallet.ts) | Code 128, QR, PDF417, Aztec | Même identifiant |
| [Carte web](../src/pages/carte/[id]/web.astro) | QR ou Code 128. Une configuration Wallet PDF417 ou Aztec s’affiche en Code 128 sur la carte web. | Même identifiant |
| [Scanner caméra existant](../src/pages/app/scan.astro) | Décode aussi Code 39/93, EAN-8/13, UPC-A/E, ITF, Codabar et Data Matrix | Le décodage seul ne crée pas une carte Fidelopass. L’identifiant doit exister. |

Les migrations [024](../supabase/migrations/024_cash_register_scanner_wallet_code.sql) et [027](../supabase/migrations/027_scanner_token_wallet_codes.sql) prévoient un identifiant `FID-` suivi de huit caractères hexadécimaux. La première migration l’a calculé à partir de l’UUID existant pour les cartes déjà présentes. La seconde génère les nouveaux identifiants. Le résolveur scanner accepte aussi les UUID historiques et les liens contenant un UUID, un identifiant Fidelopass ou les paramètres `code`, `wallet_code`, `client`. Certains codes personnalisés sans préfixe peuvent correspondre directement à `wallet_code`. La configuration `NONE` désactive le code visuel sur la carte.

## Transport et configuration

- **Laser 1D** · tester le Code 128 sur papier. Le client qui présente une carte en QR, PDF417 ou Aztec aura besoin d’un support Code 128 portant son identifiant ou d’un lecteur compatible 2D.
- **CCD 1D** · tester le Code 128 sur papier et sur le téléphone utilisé en caisse. La lecture sur écran dépend du modèle et du support.
- **CMOS 2D** · tester sur papier et sur écran les symbologies activées dans le micrologiciel, dont Code 128, QR, PDF417 et Aztec.
- **Bluetooth SPP / USB CDC ou Virtual COM** · sélectionner le port COM dans l’assistant. Le transport accepte les trames UTF-8 terminées par CR, LF ou CRLF, sans préfixe constructeur ni identifiant AIM ajouté. Les réglages du prototype sont 8 bits, sans parité, un bit d’arrêt, sans contrôle de flux et débit réglable. Les lecteurs en mode clavier alimentent le champ actif et relèvent du scanner web en premier plan.

### NETUM L8BL Pro

Essayée le 30 décembre 2026 sur Mac avec sa clé USB sans fil (récepteur 2,4 GHz). Les codes viennent du [manuel NETUM L8BL](https://cf1.scandocs.net/l8bl/fr/).

1. Brancher la clé USB, sans le câble de la scannette.
2. Page **mode sans fil**, scanner « Mode de transmission 2.4G ».
3. Même page, scanner « Récepteur comme port série virtuel ». Trois tons différents confirment le réglage.
4. Le Mac affiche alors un port `cu.usbmodem…`, que Connect nomme « Scannette USB ». Débit 9600, sans pilote à installer.

Pour revenir en arrière, scanner « récepteur comme clavier » sur la même page. Avec le câble à la place de la clé, le réglage se trouve page **mode filaire**, « Mode USB port série virtuel » : il n'a pas été vérifié. Le Bluetooth SPP non plus.

## Essayer Connect avec un iPhone et un Mac

Ce pont de test fonctionne en Wi-Fi local sur le Mac. Les données envoyées par le téléphone passent dans le même découpage des trames, la même session et les mêmes cartes fictives que la simulation Windows. Il n’exerce ni le pilote série Windows ni le transport Bluetooth.

1. Installer les dépendances web avec `npm ci` et disposer du SDK .NET 10.
2. Sur un réseau Wi-Fi privé, lancer `dotnet run --project apps/connect/PhoneTest/PhoneTest.csproj -- "$(ipconfig getifaddr en0)"` sur macOS. Si le Wi-Fi utilise une autre interface qu’`en0`, indiquer son IPv4 privée.
3. Ouvrir `http://127.0.0.1:8765/` sur le Mac et scanner le QR d’association avec l’iPhone. Sur la page ouverte dans Safari, photographier le QR de la carte fictive affiché sur le Mac ou utiliser le bouton d’envoi direct. Les images sont décodées sur le téléphone. La page du Mac affiche le résultat reçu.
4. Le test s’arrête au bout d’une heure ou avec Ctrl+C dans le terminal. Il traite des données de démonstration en mémoire, sans accès à Fidelopass en production.
