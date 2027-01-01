/** Ce que le commerçant doit comprendre et faire quand une carte ne s'ouvre pas. */
export function scanErrorText(status: number, serverMessage?: string | null): string {
  if (status === 401) return 'Votre connexion a expiré. Reconnectez-vous, puis scannez à nouveau.';
  if (status === 402) return 'Votre abonnement n’est pas actif. Ouvrez « Mon compte » pour continuer à scanner.';
  if (status === 404) return 'Aucun client ne correspond à ce code. Cherchez-le par son nom.';
  if (status === 403) {
    return /autre point de vente/.test(serverMessage ?? '')
      ? 'Cette carte vient d’un autre de vos points de vente. Changez de point de vente dans le menu, puis scannez à nouveau.'
      : 'Ce n’est pas une carte de votre commerce.';
  }
  return serverMessage || 'Erreur serveur, veuillez réessayer.';
}
