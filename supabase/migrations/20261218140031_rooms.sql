-- rooms: private match lobbies with host-controlled settings
-- Code generated server-side with collision handling
-- RLS: authenticated read, host-only writes with status/column restrictions

CREATE TABLE IF NOT EXISTS public.rooms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{6}$'),
    host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    mode text NOT NULL CHECK (mode IN ('classic', 'team')),
    board_size integer NOT NULL CHECK (board_size IN (9, 11, 13, 15, 17, 19, 21)),
    walls_per_player integer NOT NULL CHECK (walls_per_player BETWEEN 5 AND 20),
    max_players integer NOT NULL,
    CONSTRAINT rooms_player_count_valid CHECK (
        (mode = 'classic' AND max_players IN (2, 4))
        OR (mode = 'team' AND max_players IN (4, 6, 8))
    ),
    spawn_mixed boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'finished')),
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.rooms IS 'Game rooms/lobbies. Host manages settings while waiting; status transitions are server-controlled.';
COMMENT ON COLUMN public.rooms.code IS '6-char uppercase room code, generated server-side.';
COMMENT ON COLUMN public.rooms.host_id IS 'Profile ID of room creator (enforced = auth.uid() on insert).';
COMMENT ON COLUMN public.rooms.mode IS 'Game mode: classic (FFA) or team (2v2, 3v3, 4v4).';
COMMENT ON COLUMN public.rooms.board_size IS 'Board dimension (odd numbers 9-21).';
COMMENT ON COLUMN public.rooms.walls_per_player IS 'Walls each player starts with (5-20).';
COMMENT ON COLUMN public.rooms.max_players IS 'Total player slots (2,4,6,8).';
COMMENT ON COLUMN public.rooms.spawn_mixed IS 'Team mode: teammates start separated.';
COMMENT ON COLUMN public.rooms.status IS 'Lifecycle: waiting -> playing -> finished (server-managed).';

-- Index for fast code lookups
-- The unique constraint on code provides its lookup index.
CREATE INDEX IF NOT EXISTS idx_rooms_host_id ON public.rooms(host_id);

-- RLS
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;

-- All authenticated users can read rooms (for lobby listing, joining)
DROP POLICY IF EXISTS "rooms_select_authenticated" ON public.rooms;
CREATE POLICY "rooms_select_authenticated"
    ON public.rooms
    FOR SELECT
    TO authenticated
    USING (true);

-- Create: host_id must equal auth.uid(), code generated server-side
DROP POLICY IF EXISTS "rooms_insert_host" ON public.rooms;
CREATE POLICY "rooms_insert_host"
    ON public.rooms
    FOR INSERT
    TO authenticated
    WITH CHECK (host_id = auth.uid());

-- Update: only host can update, only while waiting, and not status directly
-- Column-level restriction via GRANT below
DROP POLICY IF EXISTS "rooms_update_host_waiting" ON public.rooms;
CREATE POLICY "rooms_update_host_waiting"
    ON public.rooms
    FOR UPDATE
    TO authenticated
    USING (host_id = auth.uid() AND status = 'waiting')
    WITH CHECK (host_id = auth.uid() AND status = 'waiting');

-- Delete: only host can delete while waiting
DROP POLICY IF EXISTS "rooms_delete_host_waiting" ON public.rooms;
CREATE POLICY "rooms_delete_host_waiting"
    ON public.rooms
    FOR DELETE
    TO authenticated
    USING (host_id = auth.uid() AND status = 'waiting');

-- Column privileges: clients can only modify settings columns, not status
REVOKE ALL ON public.rooms FROM anon, authenticated;
GRANT SELECT (id, code, host_id, mode, board_size, walls_per_player, max_players, spawn_mixed, status, created_at) ON public.rooms TO authenticated;
GRANT INSERT (host_id, mode, board_size, walls_per_player, max_players, spawn_mixed) ON public.rooms TO authenticated;
GRANT UPDATE (mode, board_size, walls_per_player, max_players, spawn_mixed) ON public.rooms TO authenticated;
GRANT DELETE ON public.rooms TO authenticated;

-- Server-side function to generate unique room code
CREATE OR REPLACE FUNCTION public.generate_room_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    new_code text;
    attempts integer := 0;
BEGIN
    LOOP
        new_code := upper(substring(md5(gen_random_uuid()::text || clock_timestamp()::text) from 1 for 6));
        IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE code = new_code) THEN
            RETURN new_code;
        END IF;
        attempts := attempts + 1;
        IF attempts > 10 THEN
            RAISE EXCEPTION 'Failed to generate unique room code after 10 attempts';
        END IF;
    END LOOP;
END;
$$;

COMMENT ON FUNCTION public.generate_room_code() IS 'Generates a unique six-character uppercase room code; callable only by trusted functions.';
REVOKE ALL ON FUNCTION public.generate_room_code() FROM PUBLIC, anon, authenticated;

-- Secure function for room creation (handles code generation + host_id enforcement)
CREATE OR REPLACE FUNCTION public.create_room(
    p_mode text,
    p_board_size integer,
    p_walls_per_player integer,
    p_max_players integer,
    p_spawn_mixed boolean DEFAULT false
)
RETURNS public.rooms
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_room public.rooms;
    v_attempt integer := 0;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    -- Validate inputs
    IF p_mode NOT IN ('classic', 'team') THEN
        RAISE EXCEPTION 'Invalid mode';
    END IF;
    IF p_board_size NOT IN (9, 11, 13, 15, 17, 19, 21) THEN
        RAISE EXCEPTION 'Invalid board_size';
    END IF;
    IF p_walls_per_player < 5 OR p_walls_per_player > 20 THEN
        RAISE EXCEPTION 'Invalid walls_per_player';
    END IF;
    IF p_max_players NOT IN (2, 4, 6, 8) THEN
        RAISE EXCEPTION 'Invalid max_players';
    END IF;
    -- Team mode requires even players >= 4
    IF p_mode = 'team' AND (p_max_players < 4 OR p_max_players % 2 != 0) THEN
        RAISE EXCEPTION 'Team mode requires even max_players >= 4';
    END IF;

    LOOP
        v_attempt := v_attempt + 1;
        BEGIN
            INSERT INTO public.rooms (code, host_id, mode, board_size, walls_per_player, max_players, spawn_mixed)
            VALUES (public.generate_room_code(), auth.uid(), p_mode, p_board_size, p_walls_per_player, p_max_players, p_spawn_mixed)
            RETURNING * INTO v_room;
            RETURN v_room;
        EXCEPTION WHEN unique_violation THEN
            IF v_attempt >= 10 THEN
                RAISE EXCEPTION 'Could not allocate a unique room code';
            END IF;
        END;
    END LOOP;
END;
$$;

COMMENT ON FUNCTION public.create_room(text, integer, integer, integer, boolean) IS 'Authenticated room creation with validated settings, caller-derived host identity, and collision-retried code allocation.';
REVOKE EXECUTE ON FUNCTION public.create_room(text, integer, integer, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_room(text, integer, integer, integer, boolean) TO authenticated;