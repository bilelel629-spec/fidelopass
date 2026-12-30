# Fidelopass Connect

Le prototype lit les codes en arrière-plan sur un port COM Windows, permet de vérifier les formats depuis l’assistant et sépare les commandes de caisse des scans clients. Les opérations de fidélité sont disponibles en simulation. Avec un jeton de scanner d’un environnement de test, le prototype peut aussi consulter l’API Fidelopass.

## Formats vérifiés dans le code source

Audit de la branche principale au commit `333dbd6`.

| Support | Symbologie | Données encodées |
| --- | --- | --- |
| [Apple Wallet](../api/services/apple-wallet.ts) | Code 128, QR, PDF417, Aztec | `clients.wallet_code`, sinon `clients.id` |
| [Google Wallet](../api/services/google-wallet.ts) | Code 128, QR, PDF417, Aztec | Même identifiant |
| [Carte web](../src/pages/carte/[id]/web.astro) | QR ou Code 128. Une configuration Wallet PDF417 ou Aztec s’affiche en Code 128 sur la carte web. | Même identifiant |
| [Scanner caméra existant](../src/pages/app/scan.astro) | Décode aussi Code 39/93, EAN-8/13, UPC-A/E, ITF, Codabar et Data Matrix | Le décodage seul ne crée pas une carte Fidelopass. L’identifiant doit exister. |

Les migrations [024](../supabase/migrations/024_cash_register_scanner_wallet_code.sql) et [027](../supabase/migrations/027_scanner_token_wallet_codes.sql) prévoient un identifiant `FID-` suivi de huit caractères hexadécimaux. La première migration l’a calculé à partir de l’UUID existant pour les cartes déjà présentes. La seconde génère les nouveaux identifiants. Le résolveur scanner accepte aussi les UUID historiques et les liens contenant un UUID, un identifiant Fidelopass ou les paramètres `code`, `wallet_code`, `client` et, pour Connect, `client_id`. Certains codes personnalisés sans préfixe peuvent correspondre directement à `wallet_code`. La configuration `NONE` désactive le code visuel sur la carte.

## Transport et configuration

- **Laser 1D** · tester le Code 128 sur papier. Le client qui présente une carte en QR, PDF417 ou Aztec aura besoin d’un support Code 128 portant son identifiant ou d’un lecteur compatible 2D.
- **CCD 1D** · tester le Code 128 sur papier et sur le téléphone utilisé en caisse. La lecture sur écran dépend du modèle et du support.
- **CMOS 2D** · tester sur papier et sur écran les symbologies activées dans le micrologiciel, dont Code 128, QR, PDF417 et Aztec.
- **Bluetooth SPP / USB CDC ou Virtual COM** · sélectionner le port COM dans l’assistant. Le transport accepte les trames UTF-8 terminées par CR, LF ou CRLF, sans préfixe constructeur ni identifiant AIM ajouté. Les réglages du prototype sont 8 bits, sans parité, un bit d’arrêt, sans contrôle de flux et débit réglable. Les lecteurs en mode clavier alimentent le champ actif et relèvent du scanner web en premier plan.

Les trames clients parviennent à l’API en JSON avec leur valeur décodée et sans champ de symbologie. Les zéros initiaux sont conservés. Une URL lue reste une chaîne de données. Le protocole est identique pour la lecture laser, CCD et CMOS. Deux rendus de chaque commande sont disponibles en PDF dans le tableau de bord **Scanner client** et dans l’application Windows. Leur texte décodé provient d’un [même catalogue](../apps/connect/commands.json). Les codes de test utilisent un espace réservé et restent locaux, y compris hors du mode test.

La [procédure SPP de NETUM](https://support.netum.net/hc/en-us/articles/48553238295067-How-to-Set-Up-Bluetooth-SPP-Mode) et la [procédure USB série](https://support.netum.net/hc/en-us/articles/44588924854043-Barcode-Scanner-USB-Communication-Mode-M-212-Type) documentent la famille L8BL. Il reste à qualifier la variante jaune L8BL Pro en Bluetooth SPP et en USB série sur la caisse cible.

## Architecture et réutilisation

Le site Astro et le tableau de bord appellent l’API Node/Hono. Supabase fournit Auth et la base Postgres. Les commerces, leurs membres `owner`, `admin` et `staff` et les établissements ont des modèles d’accès existants dans [commerce-access](../api/utils/commerce-access.ts) et [point-vente](../api/utils/point-vente.ts). Le terminal pilote passe par [les appareils scanners](../api/routes/scanners.ts), qui vérifient le jeton, l’accès à l’abonnement et l’établissement, puis appliquent le périmètre à la carte trouvée.

Les cartes et les profils clients stockent les règles du programme et le solde de tampons, de points ou de récompenses. [loyalty-progress](../api/services/loyalty-progress.ts) et [point-rewards](../api/services/point-rewards.ts) calculent les changements et les paliers. `transactions` alimente l’historique et les statistiques du tableau de bord. Le serveur possède déjà les services d’émission et de rafraîchissement Apple Wallet et Google Wallet.

- `apps/connect/Core` lit et borne les trames, sélectionne l’action selon le texte décodé et transmet le scan client au serveur.
- `apps/connect/Windows` ouvre et reconnecte le port COM via `System.IO.Ports` et héberge l’assistant et l’icône de notification. Windows Forms sur .NET 10 LTS a été retenu pour l’icône, le sélecteur du port et l’impression intégrés. WPF offre une interface plus personnalisable pour une phase ultérieure, WinUI implique une distribution Windows App SDK et une application web ne répond pas au besoin d’écoute série avec le navigateur fermé. [Politique de support .NET](https://dotnet.microsoft.com/en-us/platform/support/policy)
- `POST /api/scanners/connect/lookup` utilise le résolveur et le périmètre existants. Le corps transporte le code et la réponse positive confirme la reconnaissance sans renvoyer les données personnelles. Le code est absent du chemin HTTP. La route utilise un jeton scanner de test dans l’en-tête `X-Scanner-Token`.
- Aucune migration n’est nécessaire pour la consultation ni pour les planches.

## Prototype Windows

```powershell
dotnet run --project apps/connect/Windows/Windows.csproj
```

Depuis l’accueil, **Essayer un scan** ajoute un tampon à une carte fictive. Pour configurer une scannette, cliquez sur **Commencer** sous **Connecter une scannette**. Branchez ou jumelez le lecteur en mode série, cliquez sur **Rechercher**, choisissez le port et cliquez sur **Connecter**. Lorsque le port est ouvert, choisissez **Vérifier la scannette**, sélectionnez le format de vos cartes et scannez l’exemple. Pour un lecteur laser, choisissez Code 128 et cliquez sur **Imprimer ce code**. Après une lecture valide, cliquez sur **Terminer**. La fenêtre peut ensuite être masquée et rouverte depuis l’icône près de l’horloge.

La simulation traite `FID-DEADBEEF` et `00000000-0000-4000-8000-000000000001` comme deux représentations de la même carte fictive. `FID-CAFEBABE` représente une carte hors commerce. Les autres codes sont inconnus. Le mode récompense ou consultation dure 30 secondes et s’applique au prochain scan client. La simulation en mémoire permet de vérifier les bips, les récompenses épuisées et l’anti-doublon. Utilisez **Réglages techniques** pour simuler un identifiant précis ou ajuster le débit. Les commandes et les codes de test sont aussi disponibles via **Commandes à imprimer**.

Pour la consultation connectée, saisissez l’origine HTTPS de l’API de test et le jeton du scanner dans **Réglages techniques**. Ils restent en mémoire pendant la session. Les variables de démarrage `FIDELOPASS_CONNECT_API` et `FIDELOPASS_CONNECT_SCANNER_TOKEN` restent acceptées.

Un exécutable autonome pour Windows x64 peut être produit avec `dotnet publish apps/connect/Windows/Windows.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true`. La publication de prototype est sans installateur ni signature.

## Essayer Connect avec un iPhone et un Mac

Ce pont de test fonctionne en Wi-Fi local sur le Mac. Les données envoyées par le téléphone passent dans le même découpage des trames, la même session et les mêmes cartes fictives que la simulation Windows. Il n’exerce ni le pilote série Windows ni le transport Bluetooth.

1. Installer les dépendances web avec `npm ci` et disposer du SDK .NET 10.
2. Sur un réseau Wi-Fi privé, lancer `dotnet run --project apps/connect/PhoneTest/PhoneTest.csproj -- "$(ipconfig getifaddr en0)"` sur macOS. Si le Wi-Fi utilise une autre interface qu’`en0`, indiquer son IPv4 privée.
3. Ouvrir `http://127.0.0.1:8765/` sur le Mac et scanner le QR d’association avec l’iPhone. Sur la page ouverte dans Safari, photographier le QR de la carte fictive affiché sur le Mac ou utiliser le bouton d’envoi direct. Les images sont décodées sur le téléphone. La page du Mac affiche le résultat reçu.
4. Le test s’arrête au bout d’une heure ou avec Ctrl+C dans le terminal. Il traite des données de démonstration en mémoire, sans accès à Fidelopass en production.

## Étapes vers le pilote en caisse

1. Vérifier la connexion et la reprise sur Windows avec les lecteurs et les supports de la matrice ci-dessus. Tester également sur un logiciel de caisse fictif au premier plan, puis sur Kwisatz hors encaissement. Vérifier l’absence de frappe, de changement de focus et de doublon après reconnexion.
2. Ajouter un enrôlement dédié. Prévoir des codes d’association à usage unique et à expiration courte, un stockage de leurs empreintes, une limitation des essais, un jeton terminal révocable avec permissions par établissement et un stockage Windows protégé. Le lien existant pour scanners mobiles, signé et temporaire, n’a pas de consommation atomique de son nonce. Les permissions du jeton scanner mobile sont plus larges que la consultation Connect.
3. Ajouter une RPC Postgres pour enregistrer ensemble la mise à jour du solde et l’historique, avec une clé d’idempotence unique par terminal et le périmètre commerce/établissement. Le scanner mobile vérifie aujourd’hui l’état du solde lors de l’écriture, puis écrit l’historique dans une seconde requête. En cas d’échec de la seconde écriture, ce chemin peut laisser le solde modifié. Réutiliser les calculs de progression, appliquer les règles d’éligibilité au montant côté serveur et déclencher la mise à jour Wallet une fois la transaction confirmée. Pour plusieurs récompenses éligibles, exiger un choix explicite.
4. Mettre en place l’écran Terminaux, l’installateur signé et la désactivation/révocation. Finir la qualification sur Windows en couvrant l’association, la veille, le redémarrage, les coupures réseau, l’isolation, les retries idempotents, la concurrence et les Wallets réels.

## Tests automatisés

```text
dotnet test apps/connect/Tests/Tests.csproj
npx tsx --test tests/*.test.ts
```

Les tests .NET décodent les symboles générés, vérifient la reconstitution de trames fragmentées, l’isolation du mode test, les commandes QR/Code 128 et le contrat HTTP. Le test Hono utilise un serveur PostgREST simulé pour vérifier les identifiants actuels et historiques, les cartes hors périmètre et la désactivation du terminal. La compilation Windows est vérifiable depuis macOS. L’exécution de la fenêtre, les notifications en caisse et l’optique des lecteurs exigent un poste Windows et le matériel réel.

## Prototype macOS

Le paquet universel fonctionne à partir de macOS 14 (Sonoma) et embarque son moteur .NET pour Apple Silicon et Intel. Décompressez l’archive, ouvrez **Fidelopass Connect**, puis cliquez sur **Essayer un scan** pour tester un tampon fictif. Le prototype dispose d’une signature locale ad hoc et reste non notarié. [Compatibilité .NET sur macOS](https://learn.microsoft.com/fr-fr/dotnet/core/install/macos)

Pour configurer une scannette, cliquez sur **Commencer** sous **Connecter une scannette**. Branchez la scannette USB ou jumelez-la en Bluetooth SPP, puis cliquez sur **Rechercher** et **Connecter**. Le lecteur doit exposer un port série à macOS. Une fois la connexion ouverte, cliquez sur **Vérifier la scannette**, choisissez le format de la carte et scannez l’exemple. Pour un lecteur laser, choisissez Code 128 et cliquez sur **Imprimer ce code**. Après une lecture valide, cliquez sur **Terminer**.

Les **Commandes à imprimer** sont accessibles depuis l’accueil. Avec la fenêtre masquée, l’application reste accessible via **Fidelopass** dans la barre des menus. Cliquez sur **Déconnecter** pour libérer le port. Le débit série, les identifiants de simulation et l’accès en consultation à l’API de test se règlent dans **Réglages techniques**. L’adresse et le jeton de scanner sont conservés en mémoire pour la session.

La compilation du paquet nécessite Xcode Command Line Tools, le SDK .NET 10 et les dépendances Node installées via `npm ci`. Depuis le dépôt, exécutez `apps/connect/Mac/build.sh /chemin/de/sortie`. Le script produit `Fidelopass-Connect-macOS.zip`. Les essais sur scannette physique restent à effectuer.
