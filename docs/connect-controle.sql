-- Controle en lecture seule, a lancer avant puis apres la migration Fidelopass Connect.
-- Avant : tout est "ok" sauf les lignes "connect", a "absent".
-- Apres : tout est "ok".
WITH attendu(rang, objet, present) AS (
  SELECT 1, 'colonne ' || t || '.' || c,
         EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = t AND column_name = c)
    FROM (VALUES
      ('clients', 'commerce_id'), ('clients', 'point_vente_id'), ('clients', 'tampons_actuels'),
      ('clients', 'recompenses_obtenues'), ('clients', 'derniere_visite'), ('clients', 'updated_at'),
      ('clients', 'wallet_code'), ('transactions', 'client_id'), ('transactions', 'commerce_id'),
      ('transactions', 'point_vente_id'), ('transactions', 'type'), ('transactions', 'valeur'),
      ('transactions', 'points_avant'), ('transactions', 'points_apres'), ('transactions', 'note'),
      ('points_vente', 'commerce_id'), ('commerces', 'id')
    ) AS colonnes(t, c)
  UNION ALL
  SELECT 2, 'types ajout_tampon et recompense acceptes',
         NOT EXISTS (SELECT 1 FROM pg_constraint
                      WHERE conrelid = 'public.transactions'::regclass AND contype = 'c'
                        AND pg_get_constraintdef(oid) LIKE '%type%'
                        AND NOT (pg_get_constraintdef(oid) LIKE '%ajout_tampon%' AND pg_get_constraintdef(oid) LIKE '%recompense%'))
  UNION ALL
  SELECT 3, 'connect table ' || t, to_regclass('public.' || t) IS NOT NULL
    FROM (VALUES ('connect_pairing_codes'), ('connect_terminals'), ('connect_operations')) AS tables(t)
  UNION ALL
  SELECT 4, 'connect fonction ' || f, EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = f)
    FROM (VALUES ('connect_claim'), ('connect_apply')) AS fonctions(f)
  UNION ALL
  SELECT 5, 'connect ferme au public',
         to_regclass('public.connect_operations') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants
                          WHERE table_schema = 'public' AND table_name LIKE 'connect\_%' AND grantee IN ('anon', 'authenticated'))
         AND NOT EXISTS (SELECT 1 FROM pg_proc
                          WHERE pronamespace = 'public'::regnamespace AND proname IN ('connect_claim', 'connect_apply')
                            AND (has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE')))
)
SELECT objet, CASE WHEN present THEN 'ok' ELSE 'absent' END AS etat FROM attendu ORDER BY present, rang, objet;
