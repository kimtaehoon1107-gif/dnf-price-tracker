-- 전역 작업이 있는 운영 B에서만 매일 KST 11:37에 R2 보관을 호출한다.
-- C에는 이미 동일 워크플로가 B에서 두 담당 DB를 보관하므로 예약하지 않는다.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cron.job
    WHERE jobname = 'dnf-pages-dispatch' AND active
      AND command LIKE '%/actions/workflows/pages.yml/dispatches%'
  ) THEN
    RAISE EXCEPTION 'B의 운영 사이트 예약을 확인한 뒤 설치하세요.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'gh_dispatch_token') THEN
    RAISE EXCEPTION '기존 GitHub dispatch 연결을 확인하세요.';
  END IF;
END;
$$;

-- 이름이 같은 예약은 갱신된다. 다른 수집·분석 예약은 변경하지 않는다.
SELECT cron.schedule('dnf-archive-dispatch', '37 2 * * *', $dispatch$
  SELECT net.http_post(
    url := 'https://api.github.com/repos/kimtaehoon1107-gif/dnf-price-tracker/actions/workflows/archive-research.yml/dispatches',
    body := '{"ref":"main"}'::jsonb,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'gh_dispatch_token'),
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'dnf-price-tracker-cron'
    )
  );
$dispatch$);
