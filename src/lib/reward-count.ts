/** Récompenses disponibles telles que le client les voit sur sa carte (Apple, Google et web). */
export function rewardCountText(count: number | null | undefined): string {
  const rewards = Math.max(0, Math.trunc(Number(count) || 0));
  if (rewards === 0) return '0';
  return rewards === 1 ? '🎁' : `🎁 × ${rewards}`;
}
