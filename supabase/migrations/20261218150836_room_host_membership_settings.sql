-- Create the host room-membership atomically with each room.
-- The host remains visible through the existing member-only room_players SELECT policy.
-- Recreate this check deterministically so databases with an earlier broad capacity
-- constraint receive the same mode/capacity rules as a clean installation.
ALTER TABLE public.rooms DROP CONSTRAINT IF EXISTS rooms_player_count_valid;
ALTER TABLE public.rooms
    ADD CONSTRAINT rooms_player_count_valid CHECK (
        (mode = 'classic' AND max_players IN (2, 4))
        OR (mode = 'team' AND max_players IN (4, 6, 8))
    );
COMMENT ON CONSTRAINT rooms_player_count_valid ON public.rooms
    IS 'Classic rooms support 2/4 players; team rooms support 4/6/8 players.';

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
    IF p_mode IS NULL OR p_mode NOT IN ('classic', 'team') THEN
        RAISE EXCEPTION 'Invalid mode';
    END IF;
    IF p_board_size IS NULL OR p_board_size NOT IN (9, 11, 13, 15, 17, 19, 21) THEN
        RAISE EXCEPTION 'Invalid board_size';
    END IF;
    IF p_walls_per_player IS NULL OR p_walls_per_player NOT BETWEEN 5 AND 20 THEN
        RAISE EXCEPTION 'Invalid walls_per_player';
    END IF;
    IF p_max_players IS NULL
       OR (p_mode = 'classic' AND p_max_players NOT IN (2, 4))
       OR (p_mode = 'team' AND p_max_players NOT IN (4, 6, 8)) THEN
        RAISE EXCEPTION 'Invalid player count for mode';
    END IF;
    IF p_spawn_mixed IS NULL OR (p_mode = 'classic' AND p_spawn_mixed) THEN
        RAISE EXCEPTION 'Mixed spawning is available only in team mode';
    END IF;

    -- Retry only the room insert on a code collision. Host membership insertion
    -- is deliberately outside this subtransaction so any failure aborts both rows.
    LOOP
        v_attempt := v_attempt + 1;
        BEGIN
            INSERT INTO public.rooms
                (code, host_id, mode, board_size, walls_per_player, max_players, spawn_mixed)
            VALUES
                (public.generate_room_code(), auth.uid(), p_mode, p_board_size,
                 p_walls_per_player, p_max_players, p_spawn_mixed)
            RETURNING * INTO v_room;
            EXIT;
        EXCEPTION WHEN unique_violation THEN
            IF v_attempt >= 10 THEN
                RAISE EXCEPTION 'Could not allocate a unique room code';
            END IF;
        END;
    END LOOP;

    INSERT INTO public.room_players (room_id, user_id, seat, team)
    VALUES (
        v_room.id,
        auth.uid(),
        0,
        CASE WHEN p_mode = 'team' THEN 0 ELSE NULL END
    );

    RETURN v_room;
END;
$$;

COMMENT ON FUNCTION public.create_room(text, integer, integer, integer, boolean)
    IS 'Creates a validated room and its host membership atomically; host receives seat zero.';
REVOKE ALL ON FUNCTION public.create_room(text, integer, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_room(text, integer, integer, integer, boolean) TO authenticated;

-- Validate setting changes against occupied seats while the UPDATE holds the
-- rooms row lock. join_room_by_code takes the same lock before allocating seats.
CREATE OR REPLACE FUNCTION public.guard_room_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_member_count integer;
    v_highest_seat integer;
    v_has_non_host boolean;
    v_team_mismatch boolean;
BEGIN
    IF OLD.status <> 'waiting' OR NEW.status <> 'waiting' THEN
        RAISE EXCEPTION 'Room settings can only change while waiting';
    END IF;

    IF NEW.mode IS NOT DISTINCT FROM OLD.mode
       AND NEW.max_players IS NOT DISTINCT FROM OLD.max_players
       AND NEW.spawn_mixed IS NOT DISTINCT FROM OLD.spawn_mixed THEN
        RETURN NEW;
    END IF;

    IF (NEW.mode = 'classic' AND NEW.max_players NOT IN (2, 4))
       OR (NEW.mode = 'team' AND NEW.max_players NOT IN (4, 6, 8)) THEN
        RAISE EXCEPTION 'Invalid player count for mode';
    END IF;
    IF NEW.mode = 'classic' AND NEW.spawn_mixed THEN
        RAISE EXCEPTION 'Mixed spawning is available only in team mode';
    END IF;

    SELECT count(*)::integer, COALESCE(max(rp.seat), -1),
           COALESCE(bool_or(rp.user_id <> NEW.host_id), false)
    INTO v_member_count, v_highest_seat, v_has_non_host
    FROM public.room_players AS rp
    WHERE rp.room_id = OLD.id;

    IF NEW.max_players < v_member_count OR NEW.max_players <= v_highest_seat THEN
        RAISE EXCEPTION 'Cannot reduce room capacity below its occupied members or seats';
    END IF;

    IF NEW.mode IS DISTINCT FROM OLD.mode AND v_has_non_host THEN
        RAISE EXCEPTION 'Cannot change room mode after other players have joined';
    END IF;

    IF NEW.mode = 'team' AND NEW.mode IS NOT DISTINCT FROM OLD.mode THEN
        SELECT EXISTS (
            SELECT 1
            FROM public.room_players AS rp
            WHERE rp.room_id = OLD.id
              AND rp.team IS DISTINCT FROM (rp.seat % (NEW.max_players / 2))
        ) INTO v_team_mismatch;
        IF v_team_mismatch THEN
            RAISE EXCEPTION 'Capacity change would invalidate existing team assignments';
        END IF;
    END IF;

    -- A mode change is permitted only while the host is alone; keep their seat
    -- valid in the newly selected mode without exposing membership UPDATE rights.
    IF NEW.mode IS DISTINCT FROM OLD.mode THEN
        UPDATE public.room_players
        SET team = CASE WHEN NEW.mode = 'team' THEN 0 ELSE NULL END
        WHERE room_id = OLD.id AND user_id = NEW.host_id;
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_room_settings()
    IS 'Serializes room setting changes with joins and rejects settings incompatible with occupied seats and teams.';
REVOKE ALL ON FUNCTION public.guard_room_settings() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_room_settings_before_update ON public.rooms;
CREATE TRIGGER guard_room_settings_before_update
    BEFORE UPDATE OF mode, max_players, spawn_mixed ON public.rooms
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_room_settings();
