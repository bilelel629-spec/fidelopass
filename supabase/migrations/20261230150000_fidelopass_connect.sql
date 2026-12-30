-- Fidelopass Connect: scannette lue en arriere-plan de la caisse.
-- Migration additive: aucune table ni fonction existante n'est modifiee.
-- Toutes les tables sont reservees au service_role (API Hono), jamais au navigateur.

-- 1. Codes d'association temporaires, a usage unique. Seule leur empreinte est stockee.
CREATE TABLE IF NOT EXISTS public.connect_pairing_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commerce_id UUID NOT NULL REFERENCES public.commerces(id) ON DELETE CASCADE,
  point_vente_id UUID NOT NULL REFERENCES public.points_vente(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  created_by UUID,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Ordinateurs de caisse associes
CREATE TABLE IF NOT EXISTS public.connect_terminals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commerce_id UUID NOT NULL REFERENCES public.commerces(id) ON DELETE CASCADE,
  point_vente_id UUID NOT NULL REFERENCES public.points_vente(id) ON DELETE CASCADE,
  nom VARCHAR(80) NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT '' CHECK (length(platform) <= 40),
  app_version TEXT NOT NULL DEFAULT '' CHECK (length(app_version) <= 40),
  -- Delai pendant lequel la meme carte n'est pas creditee deux fois.
  cooldown_minutes INTEGER NOT NULL DEFAULT 5 CHECK (cooldown_minutes BETWEEN 1 AND 1440),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_connect_terminals_commerce
  ON public.connect_terminals(commerce_id, created_at DESC);

-- 3. Operations enregistrees: un scan (request_id) donne au plus une ecriture.
CREATE TABLE IF NOT EXISTS public.connect_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  terminal_id UUID NOT NULL REFERENCES public.connect_terminals(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  commerce_id UUID NOT NULL REFERENCES public.commerces(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('stamp', 'reward')),
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (terminal_id, request_id)
);

CREATE INDEX IF NOT EXISTS idx_connect_operations_client
  ON public.connect_operations(commerce_id, client_id, kind, created_at DESC);

-- 4. Association: consomme le code et cree le terminal en une seule operation.
CREATE OR REPLACE FUNCTION public.connect_claim(
  p_code_hash TEXT,
  p_token_hash TEXT,
  p_nom TEXT,
  p_platform TEXT,
  p_app_version TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_code public.connect_pairing_codes%ROWTYPE;
  v_terminal_id UUID;
BEGIN
  UPDATE public.connect_pairing_codes
     SET used_at = now()
   WHERE code_hash = p_code_hash AND used_at IS NULL AND expires_at > now()
  RETURNING * INTO v_code;
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.connect_terminals (commerce_id, point_vente_id, nom, token_hash, platform, app_version)
  VALUES (v_code.commerce_id, v_code.point_vente_id, p_nom, p_token_hash, p_platform, p_app_version)
  RETURNING id INTO v_terminal_id;
  RETURN v_terminal_id;
END;
$$;

-- 5. Passage ou recompense: solde, historique et anti-doublon ensemble.
-- Le nouveau solde est calcule par api/services/loyalty-progress.ts (regle unique
-- de la plateforme). La fonction verifie sous verrou que le solde lu est toujours
-- exact, sinon elle repond 'conflict' et l'API recalcule.
CREATE OR REPLACE FUNCTION public.connect_apply(
  p_terminal_id UUID,
  p_request_id UUID,
  p_client_id UUID,
  p_kind TEXT,
  p_expected_tampons INTEGER,
  p_expected_rewards INTEGER,
  p_new_tampons INTEGER,
  p_new_rewards INTEGER,
  p_score_before INTEGER,
  p_score_after INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_terminal public.connect_terminals%ROWTYPE;
  v_client public.clients%ROWTYPE;
  v_operation public.connect_operations%ROWTYPE;
  v_last TIMESTAMPTZ;
  v_transaction_id UUID;
  v_result JSONB;
BEGIN
  IF p_kind NOT IN ('stamp', 'reward') THEN
    RAISE EXCEPTION 'Operation inconnue: %', p_kind;
  END IF;

  SELECT * INTO v_terminal FROM public.connect_terminals WHERE id = p_terminal_id FOR SHARE;
  IF NOT FOUND OR v_terminal.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'revoked');
  END IF;

  -- Ce verrou met en file les scans simultanes d'une meme carte, toutes caisses confondues.
  SELECT * INTO v_client FROM public.clients WHERE id = p_client_id FOR UPDATE;
  IF NOT FOUND OR v_client.commerce_id <> v_terminal.commerce_id
     OR (v_client.point_vente_id IS NOT NULL AND v_client.point_vente_id <> v_terminal.point_vente_id) THEN
    RETURN jsonb_build_object('status', 'client_not_allowed');
  END IF;

  -- Meme scan renvoye (reponse perdue): on rend le resultat enregistre, sans rien ecrire.
  SELECT * INTO v_operation FROM public.connect_operations
   WHERE terminal_id = p_terminal_id AND request_id = p_request_id;
  IF FOUND THEN
    IF v_operation.client_id <> p_client_id OR v_operation.kind <> p_kind THEN
      RETURN jsonb_build_object('status', 'request_reused');
    END IF;
    RETURN v_operation.result || jsonb_build_object('replayed', true);
  END IF;

  IF p_kind = 'stamp' THEN
    SELECT max(created_at) INTO v_last FROM public.connect_operations
     WHERE commerce_id = v_terminal.commerce_id AND client_id = p_client_id AND kind = 'stamp';
    IF v_last + make_interval(mins => v_terminal.cooldown_minutes) > clock_timestamp() THEN
      RETURN jsonb_build_object('status', 'duplicate');
    END IF;
  END IF;

  IF COALESCE(v_client.tampons_actuels, 0) <> p_expected_tampons
     OR COALESCE(v_client.recompenses_obtenues, 0) <> p_expected_rewards THEN
    RETURN jsonb_build_object('status', 'conflict');
  END IF;
  IF p_kind = 'reward' AND p_new_rewards >= p_expected_rewards THEN
    RETURN jsonb_build_object('status', 'no_reward');
  END IF;

  UPDATE public.clients
     SET tampons_actuels = p_new_tampons,
         recompenses_obtenues = p_new_rewards,
         derniere_visite = now(),
         updated_at = now()
   WHERE id = p_client_id;

  INSERT INTO public.transactions
    (client_id, commerce_id, point_vente_id, type, valeur, points_avant, points_apres, note)
  VALUES
    (p_client_id, v_terminal.commerce_id, v_terminal.point_vente_id,
     CASE WHEN p_kind = 'stamp' THEN 'ajout_tampon' ELSE 'recompense' END,
     1, p_score_before, p_score_after, 'Fidelopass Connect · ' || v_terminal.nom)
  RETURNING id INTO v_transaction_id;

  v_result := jsonb_build_object(
    'status', 'ok',
    'tampons_actuels', p_new_tampons,
    'recompenses_obtenues', p_new_rewards,
    'rewards_earned', GREATEST(0, p_new_rewards - p_expected_rewards)
  );
  INSERT INTO public.connect_operations
    (terminal_id, request_id, commerce_id, client_id, transaction_id, kind, result, created_at)
  VALUES
    (p_terminal_id, p_request_id, v_terminal.commerce_id, p_client_id, v_transaction_id, p_kind, v_result, clock_timestamp());

  RETURN v_result || jsonb_build_object('replayed', false);
END;
$$;

-- 6. Droits: API uniquement
DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['connect_pairing_codes', 'connect_terminals', 'connect_operations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS "service role full access" ON public.%I', v_table);
    EXECUTE format('CREATE POLICY "service role full access" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)', v_table);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', v_table);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', v_table);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.connect_claim(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.connect_apply(UUID, UUID, UUID, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.connect_claim(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.connect_apply(UUID, UUID, UUID, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER) TO service_role;
