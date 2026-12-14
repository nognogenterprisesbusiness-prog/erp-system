-- AI Guide Assistant: persistent per-user chat history + atomic Gemini free-tier rate limiting.

CREATE TABLE IF NOT EXISTS public.ai_chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New guide chat' CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_chat_sessions_user_updated_idx
  ON public.ai_chat_sessions (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ai_chat_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (char_length(content) <= 16000),
  links jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(links) = 'array'),
  page_path text,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_chat_messages_session_created_idx
  ON public.ai_chat_messages (session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS ai_chat_messages_user_created_idx
  ON public.ai_chat_messages (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_rate_limit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_rate_limit_events_created_idx
  ON public.ai_rate_limit_events (created_at DESC);

CREATE INDEX IF NOT EXISTS ai_rate_limit_events_user_created_idx
  ON public.ai_rate_limit_events (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION private.touch_ai_chat_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  UPDATE public.ai_chat_sessions
  SET updated_at = GREATEST(updated_at, NEW.created_at)
  WHERE id = NEW.session_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_chat_messages_touch_session ON public.ai_chat_messages;
CREATE TRIGGER ai_chat_messages_touch_session
  AFTER INSERT ON public.ai_chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION private.touch_ai_chat_session();

ALTER TABLE public.ai_chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_rate_limit_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_chat_sessions_own_all ON public.ai_chat_sessions;
CREATE POLICY ai_chat_sessions_own_all
  ON public.ai_chat_sessions
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS ai_chat_messages_own_select ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_own_select
  ON public.ai_chat_messages
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_chat_sessions s
      WHERE s.id = session_id AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_chat_messages_own_insert ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_own_insert
  ON public.ai_chat_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_chat_sessions s
      WHERE s.id = session_id AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_chat_messages_own_delete ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_own_delete
  ON public.ai_chat_messages
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- No direct policies on public.ai_rate_limit_events: accessed only via SECURITY DEFINER quota RPCs.

REVOKE ALL ON public.ai_chat_sessions FROM anon;
REVOKE ALL ON public.ai_chat_messages FROM anon;
REVOKE ALL ON public.ai_rate_limit_events FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chat_sessions TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.ai_chat_messages TO authenticated;

CREATE OR REPLACE FUNCTION public.get_ai_guide_quota(
  p_user_per_minute integer DEFAULT 5,
  p_user_per_day integer DEFAULT 40,
  p_global_per_minute integer DEFAULT 10,
  p_global_per_day integer DEFAULT 220
)
RETURNS TABLE (
  user_minute_used integer,
  user_minute_limit integer,
  user_day_used integer,
  user_day_limit integer,
  global_minute_used integer,
  global_minute_limit integer,
  global_day_used integer,
  global_day_limit integer,
  reset_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_now timestamptz := now();
  v_minute_start timestamptz := v_now - interval '1 minute';
  v_day_start timestamptz := (date_trunc('day', v_now AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila');
  v_next_day timestamptz := ((date_trunc('day', v_now AT TIME ZONE 'Asia/Manila') + interval '1 day') AT TIME ZONE 'Asia/Manila');
  v_user_min integer := 0;
  v_user_day integer := 0;
  v_global_min integer := 0;
  v_global_day integer := 0;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;

  SELECT
    count(*) FILTER (WHERE e.user_id = v_user AND e.created_at >= v_minute_start)::integer,
    count(*) FILTER (WHERE e.user_id = v_user AND e.created_at >= v_day_start)::integer,
    count(*) FILTER (WHERE e.created_at >= v_minute_start)::integer,
    count(*) FILTER (WHERE e.created_at >= v_day_start)::integer
  INTO v_user_min, v_user_day, v_global_min, v_global_day
  FROM public.ai_rate_limit_events e
  WHERE e.created_at >= LEAST(v_minute_start, v_day_start);

  RETURN QUERY SELECT
    v_user_min,
    GREATEST(1, p_user_per_minute),
    v_user_day,
    GREATEST(1, p_user_per_day),
    v_global_min,
    GREATEST(1, p_global_per_minute),
    v_global_day,
    GREATEST(1, p_global_per_day),
    v_next_day;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_ai_guide_quota(
  p_cooldown_seconds integer DEFAULT 4,
  p_user_per_minute integer DEFAULT 5,
  p_user_per_day integer DEFAULT 40,
  p_global_per_minute integer DEFAULT 10,
  p_global_per_day integer DEFAULT 220
)
RETURNS TABLE (
  allowed boolean,
  reason text,
  retry_after_seconds integer,
  user_minute_remaining integer,
  user_day_remaining integer,
  user_day_limit integer,
  global_day_remaining integer,
  reset_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_now timestamptz := now();
  v_minute_start timestamptz := v_now - interval '1 minute';
  v_day_start timestamptz := (date_trunc('day', v_now AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila');
  v_next_day timestamptz := ((date_trunc('day', v_now AT TIME ZONE 'Asia/Manila') + interval '1 day') AT TIME ZONE 'Asia/Manila');
  v_last_user_event timestamptz;
  v_oldest_user_min timestamptz;
  v_oldest_global_min timestamptz;
  v_user_min integer := 0;
  v_user_day integer := 0;
  v_global_min integer := 0;
  v_global_day integer := 0;
  v_cooldown integer := GREATEST(0, p_cooldown_seconds);
  v_u_min_limit integer := GREATEST(1, p_user_per_minute);
  v_u_day_limit integer := GREATEST(1, p_user_per_day);
  v_g_min_limit integer := GREATEST(1, p_global_per_minute);
  v_g_day_limit integer := GREATEST(1, p_global_per_day);
  v_retry integer := 0;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;

  -- Serialize quota checks across concurrent requests so free-tier caps cannot be bypassed by parallel tabs.
  PERFORM pg_advisory_xact_lock(hashtext('nognog_ai_guide_quota'));

  -- Keep table compact: prune events older than 48 hours.
  DELETE FROM public.ai_rate_limit_events
  WHERE created_at < v_now - interval '48 hours';

  SELECT
    max(e.created_at) FILTER (WHERE e.user_id = v_user),
    min(e.created_at) FILTER (WHERE e.user_id = v_user AND e.created_at >= v_minute_start),
    min(e.created_at) FILTER (WHERE e.created_at >= v_minute_start),
    count(*) FILTER (WHERE e.user_id = v_user AND e.created_at >= v_minute_start)::integer,
    count(*) FILTER (WHERE e.user_id = v_user AND e.created_at >= v_day_start)::integer,
    count(*) FILTER (WHERE e.created_at >= v_minute_start)::integer,
    count(*) FILTER (WHERE e.created_at >= v_day_start)::integer
  INTO
    v_last_user_event,
    v_oldest_user_min,
    v_oldest_global_min,
    v_user_min,
    v_user_day,
    v_global_min,
    v_global_day
  FROM public.ai_rate_limit_events e
  WHERE e.created_at >= LEAST(v_minute_start, v_day_start);

  IF v_cooldown > 0 AND v_last_user_event IS NOT NULL AND v_now - v_last_user_event < make_interval(secs => v_cooldown) THEN
    v_retry := GREATEST(1, ceil(extract(epoch FROM ((v_last_user_event + make_interval(secs => v_cooldown)) - v_now)))::integer);
    RETURN QUERY SELECT
      false,
      'cooldown'::text,
      v_retry,
      GREATEST(0, v_u_min_limit - v_user_min),
      GREATEST(0, v_u_day_limit - v_user_day),
      v_u_day_limit,
      GREATEST(0, v_g_day_limit - v_global_day),
      v_next_day;
    RETURN;
  END IF;

  IF v_user_min >= v_u_min_limit THEN
    v_retry := GREATEST(1, ceil(extract(epoch FROM ((v_oldest_user_min + interval '1 minute') - v_now)))::integer);
    RETURN QUERY SELECT
      false,
      'user_minute_limit'::text,
      v_retry,
      0,
      GREATEST(0, v_u_day_limit - v_user_day),
      v_u_day_limit,
      GREATEST(0, v_g_day_limit - v_global_day),
      v_next_day;
    RETURN;
  END IF;

  IF v_global_min >= v_g_min_limit THEN
    v_retry := GREATEST(1, ceil(extract(epoch FROM ((v_oldest_global_min + interval '1 minute') - v_now)))::integer);
    RETURN QUERY SELECT
      false,
      'global_minute_limit'::text,
      v_retry,
      GREATEST(0, v_u_min_limit - v_user_min),
      GREATEST(0, v_u_day_limit - v_user_day),
      v_u_day_limit,
      GREATEST(0, v_g_day_limit - v_global_day),
      v_next_day;
    RETURN;
  END IF;

  IF v_user_day >= v_u_day_limit THEN
    v_retry := GREATEST(60, ceil(extract(epoch FROM (v_next_day - v_now)))::integer);
    RETURN QUERY SELECT
      false,
      'user_day_limit'::text,
      v_retry,
      GREATEST(0, v_u_min_limit - v_user_min),
      0,
      v_u_day_limit,
      GREATEST(0, v_g_day_limit - v_global_day),
      v_next_day;
    RETURN;
  END IF;

  IF v_global_day >= v_g_day_limit THEN
    v_retry := GREATEST(60, ceil(extract(epoch FROM (v_next_day - v_now)))::integer);
    RETURN QUERY SELECT
      false,
      'global_day_limit'::text,
      v_retry,
      GREATEST(0, v_u_min_limit - v_user_min),
      GREATEST(0, v_u_day_limit - v_user_day),
      v_u_day_limit,
      0,
      v_next_day;
    RETURN;
  END IF;

  INSERT INTO public.ai_rate_limit_events (user_id, created_at)
  VALUES (v_user, v_now);

  RETURN QUERY SELECT
    true,
    'ok'::text,
    0,
    GREATEST(0, v_u_min_limit - (v_user_min + 1)),
    GREATEST(0, v_u_day_limit - (v_user_day + 1)),
    v_u_day_limit,
    GREATEST(0, v_g_day_limit - (v_global_day + 1)),
    v_next_day;
END;
$$;

REVOKE ALL ON FUNCTION public.get_ai_guide_quota(integer, integer, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.consume_ai_guide_quota(integer, integer, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ai_guide_quota(integer, integer, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ai_guide_quota(integer, integer, integer, integer, integer) TO authenticated;
