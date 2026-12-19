-- Regression coverage for atomic room creation, membership RLS, and safe settings.
-- Run locally with `npx supabase test db` after Docker/Podman is available.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(24);

-- Isolated identities; auth.users' trigger creates the associated profiles.
INSERT INTO auth.users (
    id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES
    ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'host-room-test@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{"username":"hostroomtest"}', now(), now()),
    ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'guest-room-test@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{"username":"guestroomtest"}', now(), now()),
    ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'third-room-test@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{"username":"thirdroomtest"}', now(), now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';

-- Every supported mode/capacity pair must be creatable, and invalid pairs rejected.
DO $$
DECLARE
    v_team_room public.rooms;
BEGIN
    v_team_room := public.create_room('team', 9, 8, 4, false);
    PERFORM set_config('test.team_room_id', v_team_room.id::text, true);
    PERFORM public.create_room('classic', 11, 8, 2, false);
    PERFORM public.create_room('classic', 13, 8, 2, false);
    PERFORM public.create_room('classic', 15, 8, 4, false);
    PERFORM public.create_room('classic', 17, 8, 4, false);
    PERFORM public.create_room('team', 19, 8, 6, false);
    PERFORM public.create_room('team', 21, 8, 8, true);
END;
$$;

SELECT extensions.ok(
    (SELECT count(*) = 7
       AND count(*) FILTER (WHERE mode = 'classic' AND max_players IN (2, 4)) = 4
       AND count(*) FILTER (WHERE mode = 'team' AND max_players IN (4, 6, 8)) = 3
     FROM public.rooms WHERE host_id = auth.uid()),
    'classic capacities 2/4 and team capacities 4/6/8 are accepted'
);
SELECT extensions.throws_ok(
    $$SELECT public.create_room('classic', 9, 8, 6, false)$$,
    'P0001', 'Invalid player count for mode', 'classic rejects unsupported capacities'
);
SELECT extensions.throws_ok(
    $$SELECT public.create_room('team', 9, 8, 2, false)$$,
    'P0001', 'Invalid player count for mode', 'team rejects unsupported capacities'
);

-- The host can see its own membership; seat/team values are initialized atomically.
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.room_players rp
     JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = auth.uid() AND r.board_size = 9 AND rp.user_id = auth.uid()),
    1, 'host can read their room_players row under RLS'
);
SELECT extensions.is(
    (SELECT seat FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = auth.uid() AND r.board_size = 9 AND rp.user_id = auth.uid()),
    0, 'team host is assigned seat zero'
);
SELECT extensions.is(
    (SELECT team FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = auth.uid() AND r.board_size = 9 AND rp.user_id = auth.uid()),
    0, 'team host is assigned team zero'
);
SELECT extensions.is(
    (SELECT seat FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = auth.uid() AND r.board_size = 11 AND rp.user_id = auth.uid()),
    0, 'classic host is assigned seat zero'
);
SELECT extensions.ok(
    (SELECT team FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = auth.uid() AND r.board_size = 11 AND rp.user_id = auth.uid()) IS NULL,
    'classic host has no team'
);

-- Guest joins team/classic rooms and receives the correct seat/team. Rejoining is idempotent.
SET LOCAL request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
BEGIN
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 9));
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 11));
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 9));
END;
$$;
SELECT extensions.is(
    (SELECT seat FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = '10000000-0000-4000-8000-000000000001' AND r.board_size = 9 AND rp.user_id = auth.uid()),
    1, 'second team player receives seat one'
);
SELECT extensions.is(
    (SELECT team FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = '10000000-0000-4000-8000-000000000001' AND r.board_size = 9 AND rp.user_id = auth.uid()),
    1, 'second team player receives the matching team'
);
SELECT extensions.is(
    (SELECT seat FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = '10000000-0000-4000-8000-000000000001' AND r.board_size = 11 AND rp.user_id = auth.uid()),
    1, 'second classic player receives seat one'
);
SELECT extensions.ok(
    (SELECT team FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = '10000000-0000-4000-8000-000000000001' AND r.board_size = 11 AND rp.user_id = auth.uid()) IS NULL,
    'classic player has no team'
);
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = '10000000-0000-4000-8000-000000000001' AND r.board_size = 9 AND rp.user_id = auth.uid()),
    1, 'rejoining the same room does not duplicate membership'
);

-- Fill a two-seat room and populate a four-seat room to test capacity/settings guards.
DO $$
BEGIN
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 13));
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 15));
END;
$$;
SET LOCAL request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
SET LOCAL request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';
DO $$
BEGIN
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 15));
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 17));
END;
$$;
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = '10000000-0000-4000-8000-000000000001' AND r.board_size = 9),
    0, 'non-member cannot read another room player list'
);
SELECT extensions.throws_ok(
    $$SELECT public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 13))$$,
    'P0001', 'Room is full', 'full room rejects another player'
);
DO $$
BEGIN
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 9));
END;
$$;

-- The host may not make settings incompatible with existing memberships.
SET LOCAL request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT extensions.throws_ok(
    $$UPDATE public.rooms SET max_players = 2 WHERE host_id = auth.uid() AND board_size = 15$$,
    'P0001', 'Cannot reduce room capacity below its occupied members or seats', 'cannot shrink capacity below members'
);
SELECT extensions.throws_ok(
    $$UPDATE public.rooms SET mode = 'team', max_players = 4 WHERE host_id = auth.uid() AND board_size = 15$$,
    'P0001', 'Cannot change room mode after other players have joined', 'cannot change mode after guests join'
);
SELECT extensions.throws_ok(
    $$UPDATE public.rooms SET max_players = 6 WHERE host_id = auth.uid() AND board_size = 9$$,
    'P0001', 'Capacity change would invalidate existing team assignments', 'team capacity change cannot invalidate assigned teams'
);
SELECT extensions.throws_ok(
    $$UPDATE public.rooms SET spawn_mixed = true WHERE host_id = auth.uid() AND board_size = 15$$,
    'P0001', 'Mixed spawning is available only in team mode', 'classic room rejects mixed spawning'
);

-- Leaving removes the host's waiting room; a guest departure releases the seat.
DO $$
BEGIN
    PERFORM public.leave_room((SELECT id FROM public.rooms WHERE host_id = auth.uid() AND board_size = 9));
END;
$$;
RESET ROLE;
SELECT extensions.ok(
    NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = current_setting('test.team_room_id')::uuid)
    AND NOT EXISTS (SELECT 1 FROM public.room_players WHERE room_id = current_setting('test.team_room_id')::uuid),
    'host departure atomically deletes the waiting room and its seats'
);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
SET LOCAL request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';
DO $$
BEGIN
    PERFORM public.leave_room((SELECT id FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 17));
END;
$$;
SET LOCAL request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
BEGIN
    PERFORM public.join_room_by_code((SELECT code FROM public.rooms WHERE host_id = '10000000-0000-4000-8000-000000000001' AND board_size = 17));
END;
$$;
SELECT extensions.is(
    (SELECT seat FROM public.room_players rp JOIN public.rooms r ON r.id = rp.room_id
     WHERE r.host_id = '10000000-0000-4000-8000-000000000001' AND r.board_size = 17 AND rp.user_id = auth.uid()),
    1, 'leaving a room frees the seat for the next member'
);

-- Client membership writes stay unavailable; only the secure RPCs may mutate rows.
SELECT extensions.throws_ok(
    $$INSERT INTO public.room_players (room_id, user_id, seat) VALUES ('10000000-0000-4000-8000-000000000001', auth.uid(), 7)$$,
    '42501', NULL, 'direct room_players insert is denied'
);
SELECT extensions.throws_ok(
    $$UPDATE public.room_players SET seat = seat WHERE user_id = auth.uid()$$,
    '42501', NULL, 'direct room_players update is denied'
);
SELECT extensions.throws_ok(
    $$DELETE FROM public.room_players WHERE user_id = auth.uid()$$,
    '42501', NULL, 'direct room_players delete is denied'
);

SELECT * FROM extensions.finish();
ROLLBACK;
