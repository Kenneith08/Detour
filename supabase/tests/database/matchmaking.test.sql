-- Matchmaking queue security, idempotency and atomic room creation.
-- Run locally with `npx supabase test db` after Docker/Podman is available.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(19);

INSERT INTO auth.users (
    id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES
    ('20000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'match-one@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{"username":"matchone"}', now(), now()),
    ('20000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'match-two@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{"username":"matchtwo"}', now(), now()),
    ('20000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'match-three@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{"username":"matchthree"}', now(), now());

SELECT extensions.ok(
    NOT pg_catalog.has_function_privilege('anon', 'public.join_matchmaking()', 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', 'public.cancel_matchmaking()', 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', 'public.get_matchmaking_status()', 'EXECUTE'),
    'anonymous role cannot execute matchmaking RPCs'
);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{"role":"authenticated"}';
SELECT extensions.throws_ok(
    $$SELECT public.join_matchmaking()$$,
    'P0001', 'Authentication required', 'join rejects an authenticated role without a user identity'
);

SET LOCAL request.jwt.claim.sub = '20000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT extensions.is(
    public.join_matchmaking()->>'status', 'queued', 'first player enters the queue'
);
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.matchmaking_queue WHERE user_id = auth.uid()),
    1, 'repeated queue request does not duplicate the caller ticket'
);
SELECT extensions.is(
    public.get_matchmaking_status()->>'status', 'queued', 'status RPC reports queued state'
);
SELECT extensions.throws_ok(
    $$INSERT INTO public.matchmaking_queue (user_id) VALUES (auth.uid())$$,
    '42501', NULL, 'authenticated clients cannot insert queue rows directly'
);

SET LOCAL request.jwt.claim.sub = '20000000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.is(
    public.join_matchmaking()->>'status', 'matched', 'second player atomically completes a pair'
);

SET LOCAL request.jwt.claim.sub = '20000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT extensions.is(
    public.get_matchmaking_status()->>'status', 'matched', 'first player observes the committed match'
);
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.room_players rp
     JOIN public.matchmaking_queue mq ON mq.room_id = rp.room_id
     WHERE mq.user_id = auth.uid()),
    2, 'the match room contains exactly two member seats'
);
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.room_players rp
     JOIN public.matchmaking_queue mq ON mq.room_id = rp.room_id
     WHERE mq.user_id = auth.uid() AND rp.seat IN (0, 1)),
    2, 'the paired users occupy seats zero and one'
);
SELECT extensions.is(
    (public.get_matchmaking_status()->'room'->>'status'),
    'waiting', 'a match result is not falsely marked as a playable game'
);
SELECT extensions.is(
    (public.get_matchmaking_status()->'opponent'->>'username'),
    'matchtwo', 'status returns the paired opponent profile'
);
SELECT extensions.is(
    (public.join_matchmaking()->>'room_id'),
    (public.get_matchmaking_status()->>'room_id'),
    'retrying after a match returns the same room'
);
SELECT extensions.throws_ok(
    $$SELECT public.cancel_matchmaking()$$,
    'P0001', 'Match already found', 'matched queue entry cannot be cancelled as an unmatched ticket'
);

SET LOCAL request.jwt.claim.sub = '20000000-0000-4000-8000-000000000003';
SET LOCAL request.jwt.claims = '{"sub":"20000000-0000-4000-8000-000000000003","role":"authenticated"}';
SELECT extensions.is(
    public.join_matchmaking()->>'status', 'queued', 'third player waits after the first pair is complete'
);
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.matchmaking_queue),
    1, 'queue RLS exposes only the caller’s own ticket'
);
SELECT extensions.is(
    public.cancel_matchmaking()->>'status', 'idle', 'caller can cancel their queued ticket'
);
SELECT extensions.is(
    (SELECT count(*)::integer FROM public.matchmaking_queue WHERE user_id = auth.uid()),
    0, 'cancel removes only the caller ticket'
);
SELECT extensions.is(
    public.get_matchmaking_status()->>'status', 'idle', 'status reports idle after cancellation'
);

SELECT * FROM extensions.finish();
ROLLBACK;
