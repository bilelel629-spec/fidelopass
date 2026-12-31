# Fidelopass — application commerçant iPhone et Android

Application Expo (React Native). Elle affiche l’espace commerçant de `www.fidelopass.com` et y ajoute un vrai scanner,
la localisation à la demande et le partage de fichiers. Une modification du site s’y voit donc aussitôt ;
une modification de ce dossier demande de fabriquer et d’envoyer une nouvelle version.

## Ce qui relie l’application au site

- `src/bridge.ts` pose `data-fidelopass-app="true"` sur la page. Côté site : `src/lib/native-app.ts`, et les classes
  `app-only` / `app-web-only` de `src/styles/global.css`.
- La carte lue est transmise à `/dashboard/scan` par l’événement `fidelopass:scan`. La page doit appeler
  `preventDefault()` pour en accuser réception, sinon l’application affiche une erreur.
- Une visite de `/app/scan` ouvre le scanner de l’application, sans quitter la page.
- `mobile-more-btn` et `dashboard-point-vente-select-mobile` servent au choix du point de vente : ne pas les renommer.
- `src/navigation.ts` liste les pages autorisées. Aucun achat n’est possible dans l’application.

## Travailler dessus

```sh
npm ci
npm run typecheck
npm test
```

Les versions se fabriquent à distance avec EAS (profils dans `eas.json`), sans Xcode :

```sh
EAS_NO_VCS=1 EAS_PROJECT_ROOT="$PWD" npx eas-cli build --profile production --platform ios
```

`fidelopass://auth/callback` sert au retour Google / Apple, masqué pour l’instant : seule la connexion par e-mail est proposée.
