-- Private queue state. Matching is performed exclusively by authenticated RPCs.
CREATE TABLE IF NOT EXISTS public.matchmaking_queue (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    queued_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'matched')),
    room_id uuid REFERENCES public.rooms(id) ON DELETE CASCADE,
    CONSTRAINT matchmaking_queue_state_room CHECK (
        (status = 'queued' AND room_id IS NULL)
        OR (status = 'matched' AND room_id IS NOT NULL)
    )
);

COMMENT ON TABLE public.matchmaking_queue IS 'One active matchmaking request or result per user; mutations are available only through matchmaking RPCs.';
CREATE INDEX IF NOT EXISTS matchmaking_queue_waiting_idx
    ON public.matchmaking_queue (queued_at, user_id) WHERE status = 'queued';

ALTER TABLE public.matchmaking_queue ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS matchmaking_queue_select_own ON public.matchmaking_queue;
CREATE POLICY matchmaking_queue_select_own
    ON public.matchmaking_queue FOR SELECT TO authenticated
    USING (user_id = auth.uid());
REVOKE ALL ON public.matchmaking_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT (user_id, queued_at, status, room_id)
    ON public.matchmaking_queue TO authenticated;

-- The global transaction lock serializes queue admission/pairing and cancellation.
-- Row locks still protect the selected ticket, while the primary key prevents duplicate tickets.
CREATE OR REPLACE FUNCTION public.join_matchmaking()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := auth.uid();
    v_opponent uuid;
    v_room public.rooms;
    v_state public.matchmaking_queue;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(731024, 1);

    SELECT * INTO v_state
    FROM public.matchmaking_queue
    WHERE user_id = v_user
    FOR UPDATE;

    IF FOUND AND v_state.status = 'matched' THEN
        RETURN pg_catalog.jsonb_build_object('status', 'matched', 'room_id', v_state.room_id);
    END IF;

    IF NOT FOUND THEN
        INSERT INTO public.matchmaking_queue (user_id) VALUES (v_user)
        ON CONFLICT (user_id) DO NOTHING;
    END IF;

    SELECT user_id INTO v_opponent
    FROM public.matchmaking_queue
    WHERE status = 'queued' AND user_id <> v_user
    ORDER BY queued_at, user_id
    LIMIT 1
    FOR UPDATE;

    IF v_opponent IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('status', 'queued');
    END IF;

    -- Room and seats are created in this transaction; failure rolls back both tickets too.
    v_room := public.create_room('classic', 9, 8, 2, false);
    INSERT INTO public.room_players (room_id, user_id, seat, team)
    VALUES (v_room.id, v_opponent, 1, NULL);

    UPDATE public.matchmaking_queue
    SET status = 'matched', room_id = v_room.id
    WHERE user_id IN (v_user, v_opponent);

    RETURN pg_catalog.jsonb_build_object('status', 'matched', 'room_id', v_room.id);
END;
$$;
COMMENT ON FUNCTION public.join_matchmaking() IS 'Idempotently queues the caller and atomically pairs the oldest waiting user into a two-seat classic room.';
REVOKE ALL ON FUNCTION public.join_matchmaking() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_matchmaking() TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_matchmaking()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := auth.uid();
    v_state public.matchmaking_queue;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(731024, 1);
    SELECT * INTO v_state
    FROM public.matchmaking_queue
    WHERE user_id = v_user
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('status', 'idle');
    END IF;
    IF v_state.status = 'matched' THEN
        RAISE EXCEPTION 'Match already found';
    END IF;

    DELETE FROM public.matchmaking_queue WHERE user_id = v_user;
    RETURN pg_catalog.jsonb_build_object('status', 'idle');
END;
$$;
COMMENT ON FUNCTION public.cancel_matchmaking() IS 'Cancels only the caller’s queued request; a completed match cannot be cancelled as a queue operation.';
REVOKE ALL ON FUNCTION public.cancel_matchmaking() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_matchmaking() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_matchmaking_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := auth.uid();
    v_state public.matchmaking_queue;
    v_opponent jsonb;
    v_room jsonb;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT * INTO v_state
    FROM public.matchmaking_queue
    WHERE user_id = v_user;
    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('status', 'idle');
    END IF;
    IF v_state.status = 'queued' THEN
        RETURN pg_catalog.jsonb_build_object('status', 'queued', 'queued_at', v_state.queued_at);
    END IF;

    SELECT pg_catalog.jsonb_build_object(
        'username', p.username, 'color', p.color, 'icon', p.icon
    ) INTO v_opponent
    FROM public.room_players rp
    JOIN public.profiles p ON p.id = rp.user_id
    WHERE rp.room_id = v_state.room_id AND rp.user_id <> v_user;

    SELECT pg_catalog.jsonb_build_object(
        'id', r.id, 'code', r.code, 'status', r.status,
        'mode', r.mode, 'board_size', r.board_size
    ) INTO v_room
    FROM public.rooms r WHERE r.id = v_state.room_id;

    RETURN pg_catalog.jsonb_build_object(
        'status', 'matched', 'room_id', v_state.room_id,
        'room', v_room, 'opponent', v_opponent
    );
END;
$$;
COMMENT ON FUNCTION public.get_matchmaking_status() IS 'Returns only the authenticated caller’s queue state and, if matched, their room and opponent profile.';
REVOKE ALL ON FUNCTION public.get_matchmaking_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_matchmaking_status() TO authenticated;

-- Realtime events are hints; clients refetch status through the secured RPC.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_publication
        WHERE pubname = 'supabase_realtime'
    ) THEN
        RAISE EXCEPTION 'Required publication supabase_realtime does not exist';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'matchmaking_queue'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.matchmaking_queue;
    END IF;
END;
$$;
