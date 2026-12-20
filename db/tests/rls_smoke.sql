-- Run as ro_runtime after db/grants.example.sql.
DO $smoke$
DECLARE
  alice UUID;
  bob UUID;
  visible_rows INTEGER;
BEGIN
  alice := ro.resolve_user_id('ci', 'alice-subject');
  bob := ro.resolve_user_id('ci', 'bob-subject');

  PERFORM set_config('ro.user_id', alice::text, true);
  INSERT INTO ro.user_profiles(user_id, display_name)
  VALUES (alice, 'CI Alice');

  SELECT count(*) INTO visible_rows
  FROM ro.user_profiles
  WHERE user_id = bob;
  IF visible_rows <> 0 THEN
    RAISE EXCEPTION 'RLS leaked another user profile';
  END IF;

  BEGIN
    INSERT INTO ro.user_profiles(user_id, display_name)
    VALUES (bob, 'Must not be inserted');
    RAISE EXCEPTION 'RLS accepted cross-user insert';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$smoke$;
