-- Each owner has one commerce (the bootstrap and billing routes use a single row).
-- Prevent simultaneous sign-up/checkout requests from creating duplicate trials.
CREATE UNIQUE INDEX IF NOT EXISTS commerces_unique_owner_idx ON public.commerces (user_id);
