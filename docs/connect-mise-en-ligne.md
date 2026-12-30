# Mettre Fidelopass Connect en ligne

Pilote limité : la page `/dashboard/connect` existe, mais aucun menu n'y mène tant que l'application n'est pas distribuée. Seules les cartes à tampons sont prises en charge.

Chaque étape demande un accord explicite. L'ordre compte : la base, puis l'API, puis le site.

## 1. Avant

- Vérifier que `origin/main` n'a pas avancé depuis la branche. Sinon, l'intégrer et relancer les tests.
- Noter dans Railway le déploiement en cours de `fidelopass-api` et de `fidelopass-web`, pour pouvoir y revenir.
- Lancer [connect-controle.sql](connect-controle.sql) sur la base de production. Il ne fait que lire. Seules les lignes « connect » doivent être « absent ».
- Vérifier que la carte du commerce pilote est une carte à tampons.

## 2. Base

- Exécuter `supabase/migrations/20261230150000_fidelopass_connect.sql`. Elle ajoute trois tables et deux fonctions, sans modifier l'existant. Le site en ligne continue de fonctionner pendant ce temps.
- Relancer le contrôle : tout doit être « ok ».

## 3. API puis site

Publier depuis une copie propre de la version validée, jamais depuis un dossier de travail :

```bash
git archive --format=tar --prefix=fidelopass-connect-publication/ HEAD | tar -x -C /private/tmp
```

`railway up` envoie d'abord `fidelopass-api`, puis `fidelopass-web` une fois l'API en bonne santé.

## 4. Vérifier

- `https://api.fidelopass.com/api/health` répond 200.
- `https://api.fidelopass.com/api/connect/me` répond 401 `TERMINAL_NOT_LINKED`, et non 404 ni 500.
- La page d'accueil, la connexion et le scanner habituel fonctionnent.
- Dans Connect, **Se connecter**, choisir le point de vente pilote, vérifier son nom dans l'application, scanner une carte d'essai, contrôler l'historique, puis scanner de nouveau : aucun deuxième tampon.

## Revenir en arrière

- Dans Railway, restaurer le déploiement noté à l'étape 1 pour le site, puis pour l'API.
- Laisser les tables `connect_*` en place : elles ne gênent rien et gardent l'historique.
- Pour couper une seule caisse, utiliser **Retirer** dans `/dashboard/connect`.

## Attention

Une publication faite plus tard depuis une branche sans Connect le retirerait du site. Fusionner cette branche dans `main` avant toute autre publication.
