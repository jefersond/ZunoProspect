SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.guard_sdr_lead_mutations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_is_admin boolean;
  v_sdr_search_service boolean := false;
  v_old_sdr_lines text[];
  v_new_sdr_lines text[];
BEGIN
  -- Valida a sessão autenticada no banco de dados através da RPC canônica is_admin()
  v_is_admin := public.is_admin();

  -- Se for administrador autenticado, operações do SDR são liberadas
  IF v_is_admin THEN
    RETURN NEW;
  END IF;

  -- Only a verified backend service request for an admin's active search.
  IF coalesce(auth.jwt()->>'role', '') = 'service_role'
     AND NEW.foco = 'zuno_internal_prospecting'
     AND NEW.search_run_id IS NOT NULL
     AND public.is_admin(NEW.user_id) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.search_logs s
      WHERE s.search_run_id = NEW.search_run_id
        AND s.user_id = NEW.user_id
        AND s.focus = 'zuno_internal_prospecting'
        AND s.status = 'started'
        AND s.created_at >= now() - interval '15 minutes'
    ) INTO v_sdr_search_service;
  END IF;

  -- 1. Regras para INSERT
  IF TG_OP = 'INSERT' THEN
    IF NEW.foco = 'zuno_internal_prospecting' AND NOT v_sdr_search_service THEN
      RAISE EXCEPTION 'Acesso restrito: o foco zuno_internal_prospecting é exclusivo do fluxo SDR (somente ADM).'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'abertura_iniciada' THEN
      RAISE EXCEPTION 'Acesso restrito: o status abertura_iniciada é exclusivo do fluxo SDR (somente ADM).'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.notas IS NOT NULL AND NEW.notas LIKE '%[SDR WhatsApp%' THEN
      RAISE EXCEPTION 'Acesso restrito: marcadores [SDR WhatsApp] são exclusivos do fluxo SDR (somente ADM).'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  -- 2. Regras para UPDATE
  IF TG_OP = 'UPDATE' THEN
    IF NEW.foco = 'zuno_internal_prospecting' AND (OLD.foco IS DISTINCT FROM 'zuno_internal_prospecting') AND NOT v_sdr_search_service THEN
      RAISE EXCEPTION 'Acesso restrito: o foco zuno_internal_prospecting é exclusivo do fluxo SDR (somente ADM).'
        USING ERRCODE = '42501';
    END IF;

    -- Bloqueia se o novo status for 'abertura_iniciada' e o status anterior NÃO era 'abertura_iniciada'
    IF NEW.status = 'abertura_iniciada' AND (OLD.status IS DISTINCT FROM 'abertura_iniciada') THEN
      RAISE EXCEPTION 'Acesso restrito: a transição para o status abertura_iniciada é exclusiva do fluxo SDR (somente ADM).'
        USING ERRCODE = '42501';
    END IF;

    -- Preservação de notas no CRM: assinante comum não pode injetar nem alterar tags [SDR WhatsApp]
    IF (OLD.notas IS NOT NULL AND OLD.notas LIKE '%[SDR WhatsApp%') OR (NEW.notas IS NOT NULL AND NEW.notas LIKE '%[SDR WhatsApp%') THEN
      SELECT coalesce(array_agg(m[1]), '{}')
      INTO v_old_sdr_lines
      FROM regexp_matches(coalesce(OLD.notas, ''), '\[SDR WhatsApp[^\r\n]*', 'g') AS m;

      SELECT coalesce(array_agg(m[1]), '{}')
      INTO v_new_sdr_lines
      FROM regexp_matches(coalesce(NEW.notas, ''), '\[SDR WhatsApp[^\r\n]*', 'g') AS m;

      IF v_old_sdr_lines IS DISTINCT FROM v_new_sdr_lines THEN
        RAISE EXCEPTION 'Acesso restrito: registros de log [SDR WhatsApp] não podem ser inseridos, alterados ou forjados por assinantes comuns.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$function$
;
