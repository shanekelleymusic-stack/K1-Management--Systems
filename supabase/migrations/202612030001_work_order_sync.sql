BEGIN;

CREATE OR REPLACE FUNCTION public.k1_work_order_sync_ready(p_venue_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.k1_memberships m
    WHERE m.venue_id = p_venue_id
      AND m.user_id = auth.uid()
      AND m.role IN ('venue_admin', 'regional_admin', 'corporate_admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.k1_write_work_order(
  p_venue_id uuid, p_record_id text, p_expected_revision bigint,
  p_expected_payload jsonb, p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  saved public.k1_records%ROWTYPE;
BEGIN
  IF NOT public.k1_work_order_sync_ready(p_venue_id) THEN
    RAISE EXCEPTION 'Venue administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_record_id IS NULL OR p_record_id = '' OR
      jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR
      p_payload->>'id' IS DISTINCT FROM p_record_id THEN
    RAISE EXCEPTION 'Invalid work order' USING ERRCODE = '22023';
  END IF;

  IF p_expected_revision IS NULL THEN
    INSERT INTO public.k1_records (venue_id, dataset, record_id, payload)
    VALUES (p_venue_id, 'k1_workorders', p_record_id, p_payload)
    ON CONFLICT (venue_id, dataset, record_id) DO NOTHING
    RETURNING * INTO saved;
  ELSE
    UPDATE public.k1_records
    SET payload = p_payload, revision = revision + 1, updated_at = statement_timestamp()
    WHERE venue_id = p_venue_id
      AND dataset = 'k1_workorders'
      AND record_id = p_record_id
      AND revision = p_expected_revision
      AND payload = p_expected_payload
    RETURNING * INTO saved;
  END IF;

  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('record_id', saved.record_id, 'payload', saved.payload, 'revision', saved.revision);
END;
$$;

REVOKE ALL ON FUNCTION public.k1_work_order_sync_ready(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.k1_write_work_order(uuid, text, bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.k1_work_order_sync_ready(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.k1_write_work_order(uuid, text, bigint, jsonb, jsonb) TO authenticated;

COMMIT;
