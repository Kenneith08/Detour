-- moves: move history for each game
-- Append-only log of player actions (move/wall)
-- RLS: readable by room members, no direct client writes

CREATE TABLE IF NOT EXISTS public.moves (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    game_id uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    type text NOT NULL CHECK (type IN ('move', 'wall')),
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.moves IS 'Immutable move log for replay and audit. Written by Edge Function only.';
COMMENT ON COLUMN public.moves.game_id IS 'Game reference.';
COMMENT ON COLUMN public.moves.user_id IS 'Player who made the move.';
COMMENT ON COLUMN public.moves.type IS 'Action type: move (pawn) or wall (placement).';
COMMENT ON COLUMN public.moves.payload IS 'Action details: {from, to} for move; {x, y, orientation} for wall.';
COMMENT ON COLUMN public.moves.created_at IS 'Timestamp of move.';

CREATE INDEX IF NOT EXISTS idx_moves_game_id ON public.moves(game_id);
CREATE INDEX IF NOT EXISTS idx_moves_user_id ON public.moves(user_id);
CREATE INDEX IF NOT EXISTS idx_moves_created_at ON public.moves(created_at);

-- RLS
ALTER TABLE public.moves ENABLE ROW LEVEL SECURITY;

-- Readable only by members of the associated room (via game -> room)
DROP POLICY IF EXISTS "moves_select_room_members" ON public.moves;
CREATE POLICY "moves_select_room_members"
    ON public.moves
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.games g
            JOIN public.room_players rp ON rp.room_id = g.room_id
            WHERE g.id = moves.game_id
            AND rp.user_id = auth.uid()
        )
    );

-- No INSERT/UPDATE/DELETE policies for clients
-- Writes performed by Edge Function with service_role

REVOKE ALL ON public.moves FROM anon, authenticated;
GRANT SELECT (id, game_id, user_id, type, payload, created_at) ON public.moves TO authenticated;