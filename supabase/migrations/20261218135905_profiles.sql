-- Profiles reference auth.users; statistics are server-managed.
CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    username text NOT NULL,
    color text NOT NULL DEFAULT '#e5484d',
    icon text,
    games_played integer NOT NULL DEFAULT 0,
    wins integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT profiles_username_length CHECK (char_length(username) BETWEEN 3 AND 14),
    CONSTRAINT profiles_color_hex CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
    CONSTRAINT profiles_stats_nonnegative CHECK (games_played >= 0 AND wins >= 0 AND wins <= games_played)
);

COMMENT ON CONSTRAINT profiles_username_length ON public.profiles IS 'Usernames must contain 3 to 14 characters.';
COMMENT ON CONSTRAINT profiles_color_hex ON public.profiles IS 'Colors must use #RRGGBB hexadecimal format.';
COMMENT ON CONSTRAINT profiles_stats_nonnegative ON public.profiles IS 'Statistics are nonnegative and wins cannot exceed games played.';
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_ci_unique ON public.profiles (lower(username));
CREATE INDEX IF NOT EXISTS profiles_created_at_idx ON public.profiles (created_at);

COMMENT ON TABLE public.profiles IS 'Public user profile. Profile creation and game statistics are managed by trusted server code.';
COMMENT ON COLUMN public.profiles.username IS 'Unique case-insensitive username, 3-14 characters.';
COMMENT ON COLUMN public.profiles.color IS 'Player color in #RRGGBB format.';
COMMENT ON COLUMN public.profiles.icon IS 'Optional player icon.';
COMMENT ON COLUMN public.profiles.games_played IS 'Server-managed total number of games played.';
COMMENT ON COLUMN public.profiles.wins IS 'Server-managed total number of wins.';

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_authenticated"
    ON public.profiles FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
    ON public.profiles FOR UPDATE TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- Client roles may read profile fields and edit only presentation fields.
-- Profile inserts/deletes and statistics updates are reserved for trusted server code.
REVOKE ALL ON public.profiles FROM anon, authenticated;
GRANT SELECT (id, username, color, icon, games_played, wins, created_at)
    ON public.profiles TO authenticated;
GRANT UPDATE (username, color, icon) ON public.profiles TO authenticated;

-- Create a usable unique profile during signup, falling back to a generated handle.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    base_username text;
    candidate text;
    suffix integer := 0;
    candidate_color text;
    created_id uuid;
BEGIN
    base_username := COALESCE(
        NEW.raw_user_meta_data->>'username',
        NEW.raw_user_meta_data->>'full_name',
        NEW.raw_user_meta_data->>'user_name',
        split_part(COALESCE(NEW.email, ''), '@', 1),
        ''
    );
    base_username := lower(regexp_replace(base_username, '[^a-zA-Z0-9]', '', 'g'));
    IF char_length(base_username) < 3 THEN
        base_username := 'player';
    END IF;
    base_username := left(base_username, 14);

    candidate_color := NEW.raw_user_meta_data->>'color';
    IF candidate_color IS NULL OR candidate_color !~ '^#[0-9a-fA-F]{6}$' THEN
        candidate_color := '#e5484d';
    END IF;

    LOOP
        IF suffix = 0 THEN
            candidate := base_username;
        ELSE
            candidate := left(base_username, 14 - char_length(suffix::text)) || suffix::text;
        END IF;

        INSERT INTO public.profiles (id, username, color, icon)
        VALUES (
            NEW.id,
            candidate,
            candidate_color,
            NULLIF(NEW.raw_user_meta_data->>'icon', '')
        )
        ON CONFLICT DO NOTHING
        RETURNING id INTO created_id;

        IF created_id IS NOT NULL THEN
            RETURN NEW;
        END IF;
        suffix := suffix + 1;
    END LOOP;
END;
$$;

COMMENT ON FUNCTION public.handle_new_user() IS 'Trusted auth.users trigger: assigns each new account a valid, case-insensitively unique profile handle.';
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Recreate trigger deterministically when this migration is applied again.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
