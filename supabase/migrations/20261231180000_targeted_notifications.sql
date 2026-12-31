-- Notifications envoyées à une partie des clients seulement.
-- destinataires vide (NULL) : le message est pour tout le monde, comme aujourd'hui.
-- Ajout seul : aucune ligne existante n'est modifiée.

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS groupe VARCHAR(20),
  ADD COLUMN IF NOT EXISTS destinataires UUID[];

-- Un envoi ciblé garde toujours la liste de ses destinataires.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_groupe_destinataires;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_groupe_destinataires
  CHECK (groupe IS NULL OR destinataires IS NOT NULL);
