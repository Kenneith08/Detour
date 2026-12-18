-- Add only the multiplayer tables to Supabase Realtime, without weakening RLS.
-- ALTER PUBLICATION is guarded so this migration is safe to re-run.
DO $$
DECLARE
    table_name text;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_publication
        WHERE pubname = 'supabase_realtime'
    ) THEN
        RAISE EXCEPTION 'Required publication supabase_realtime does not exist';
    END IF;

    FOREACH table_name IN ARRAY ARRAY['rooms', 'room_players', 'games'] LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = table_name
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
        END IF;
    END LOOP;
END;
$$;
