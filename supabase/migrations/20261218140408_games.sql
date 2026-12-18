-- games: active game instances linked to rooms
-- State stored as JSONB (validated by server-side Edge Function)
-- RLS: readable only by room members, no direct client writes

CREATE TABLE IF NOT EXISTS public.games (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id uuid NOT NULL UNIQUE REFERENCES public.rooms(id) ON DELETE CASCADE,
    state jsonb NOT NULL,
    turn_deadline timestamptz,
    winner_team integer,
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.games IS 'Active game state. One game per room. State JSONB validated by Edge Function.';
COMMENT ON COLUMN public.games.room_id IS 'Room this game belongs to (unique).';
COMMENT ON COLUMN public.games.state IS 'Full game state: pawns positions, walls, active turn, board config. Validated server-side.';
COMMENT ON COLUMN public.games.turn_deadline IS 'Deadline for current turn (30s default).';
COMMENT ON COLUMN public.games.winner_team IS 'Winning team index (null while playing).';
COMMENT ON COLUMN public.games.updated_at IS 'Last state update timestamp.';

CREATE INDEX IF NOT EXISTS idx_games_room_id ON public.games(room_id);

-- RLS
ALTER TABLE public.games ENABLE ROW LEVEL SECURITY;

-- Readable only by members of the associated room
DROP POLICY IF EXISTS "games_select_room_members" ON public.games;
CREATE POLICY "games_select_room_members"
    ON public.games
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.room_players rp
            WHERE rp.room_id = games.room_id
            AND rp.user_id = auth.uid()
        )
    );

-- No INSERT/UPDATE/DELETE policies for clients
-- Writes performed by Edge Function with service_role

REVOKE ALL ON public.games FROM anon, authenticated;
GRANT SELECT (id, room_id, state, turn_deadline, winner_team, updated_at) ON public.games TO authenticated;