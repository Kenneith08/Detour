-- Membership rows; writes are exposed only through validated join/leave functions.
CREATE TABLE IF NOT EXISTS public.room_players (
    room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    seat integer NOT NULL,
    team integer,
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (room_id, user_id),
    CONSTRAINT room_players_unique_seat UNIQUE (room_id, seat),
    CONSTRAINT room_players_seat_nonnegative CHECK (seat >= 0)
);

COMMENT ON TABLE public.room_players IS 'Room membership and seat assignment. Client changes must use join_room_by_code or leave_room.';
COMMENT ON COLUMN public.room_players.seat IS 'Zero-based seat, unique within a room.';
COMMENT ON COLUMN public.room_players.team IS 'Team index, or null for classic mode.';
CREATE INDEX IF NOT EXISTS room_players_user_id_idx ON public.room_players(user_id);

ALTER TABLE public.room_players ENABLE ROW LEVEL SECURITY;

-- SECURITY DEFINER avoids recursive RLS when checking whether the caller is a member.
CREATE OR REPLACE FUNCTION public.is_room_member(p_room_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL
       AND EXISTS (
           SELECT 1 FROM public.room_players rp
           WHERE rp.room_id = p_room_id AND rp.user_id = auth.uid()
       );
$$;
COMMENT ON FUNCTION public.is_room_member(uuid) IS 'RLS helper that checks membership without recursively invoking room_players policies.';
REVOKE ALL ON FUNCTION public.is_room_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_room_member(uuid) TO authenticated;

DROP POLICY IF EXISTS "room_players_select_members" ON public.room_players;
CREATE POLICY "room_players_select_members"
    ON public.room_players FOR SELECT TO authenticated
    USING (public.is_room_member(room_id));

-- No direct client INSERT/UPDATE/DELETE privileges or policies.
REVOKE ALL ON public.room_players FROM anon, authenticated;
GRANT SELECT (room_id, user_id, seat, team, joined_at) ON public.room_players TO authenticated;

-- Join by room code. The room row lock serializes capacity/seat allocation.
CREATE OR REPLACE FUNCTION public.join_room_by_code(code text)
RETURNS public.room_players
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_room public.rooms;
    v_seat integer;
    v_team integer;
    v_result public.room_players;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF $1 IS NULL OR upper(btrim($1)) !~ '^[A-Z0-9]{6}$' THEN
        RAISE EXCEPTION 'Invalid room code';
    END IF;

    SELECT * INTO v_room
    FROM public.rooms
    WHERE public.rooms.code = upper(btrim($1))
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Room not found';
    END IF;

    -- Repeated calls return the existing seat, including after the room starts.
    SELECT * INTO v_result
    FROM public.room_players
    WHERE room_id = v_room.id AND user_id = auth.uid();
    IF FOUND THEN
        RETURN v_result;
    END IF;

    IF v_room.status <> 'waiting' THEN
        RAISE EXCEPTION 'Room is not accepting players';
    END IF;

    SELECT s.seat INTO v_seat
    FROM generate_series(0, v_room.max_players - 1) AS s(seat)
    WHERE NOT EXISTS (
        SELECT 1 FROM public.room_players rp
        WHERE rp.room_id = v_room.id AND rp.seat = s.seat
    )
    ORDER BY s.seat
    LIMIT 1;
    IF v_seat IS NULL THEN
        RAISE EXCEPTION 'Room is full';
    END IF;

    IF v_room.mode = 'team' THEN
        v_team := v_seat % (v_room.max_players / 2);
    ELSE
        v_team := NULL;
    END IF;

    INSERT INTO public.room_players (room_id, user_id, seat, team)
    VALUES (v_room.id, auth.uid(), v_seat, v_team)
    RETURNING * INTO v_result;
    RETURN v_result;
END;
$$;
COMMENT ON FUNCTION public.join_room_by_code(text) IS 'Authenticated idempotent room join with row locking, waiting-state/capacity checks, and atomic seat allocation.';
REVOKE ALL ON FUNCTION public.join_room_by_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room_by_code(text) TO authenticated;

-- Leave only a waiting room; if the host leaves, delete the room atomically.
CREATE OR REPLACE FUNCTION public.leave_room(room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_room public.rooms;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT * INTO v_room
    FROM public.rooms
    WHERE id = $1
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Room not found';
    END IF;
    IF v_room.status <> 'waiting' THEN
        RAISE EXCEPTION 'Cannot leave after the game starts';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.room_players rp
        WHERE rp.room_id = $1 AND rp.user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'Not a member of this room';
    END IF;

    IF v_room.host_id = auth.uid() THEN
        DELETE FROM public.rooms WHERE id = $1;
    ELSE
        DELETE FROM public.room_players AS rp
        WHERE rp.room_id = $1 AND rp.user_id = auth.uid();
    END IF;
END;
$$;
COMMENT ON FUNCTION public.leave_room(uuid) IS 'Authenticated room exit; host departure atomically deletes the waiting room and its members.';
REVOKE ALL ON FUNCTION public.leave_room(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_room(uuid) TO authenticated;
