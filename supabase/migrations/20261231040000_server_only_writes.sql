-- Le site et les applications ne modifient jamais la base directement : toutes les écritures
-- passent par l'API (service_role), qui contrôle l'abonnement, les droits et les limites.
-- Aucune règle de lecture n'est élargie.

DROP POLICY IF EXISTS "clients_public_insert" ON public.clients;

DROP POLICY IF EXISTS "commerces_owner" ON public.commerces;
CREATE POLICY "commerces_owner" ON public.commerces
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- Même règle pour les prochaines tables créées par ce rôle.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLES FROM anon, authenticated;

-- Identifiants des téléphones Apple : réservés à l'API.
ALTER TABLE public.apple_pass_registrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.apple_pass_registrations FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.apple_pass_registrations TO service_role;
