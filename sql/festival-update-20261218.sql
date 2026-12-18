-- 던파 공식 매거진의 1부 업데이트 발표 예정 시각(2026-11-20 20:00 KST 게시).
-- https://df.nexon.com/community/news/magazine/2929009
BEGIN;
SELECT pg_advisory_xact_lock(20261218, 20);
INSERT INTO events (name, type, announced_at, starts_at, ends_at, related_item_ids, source_url, note)
SELECT '2026 던파 페스티벌 업데이트 발표', '방송',
  '2026-11-20T20:00:00+09:00'::timestamptz, '2026-12-18T20:00:00+09:00'::timestamptz,
  NULL, NULL, 'https://df.nexon.com/community/news/magazine/2929009',
  '1부 공식 발표 예정 시각 20:00 KST. 실제 시작·종료 시각 확인 전. 2부 오프라인 행사 12월 19~20일과 구분.'
WHERE NOT EXISTS (
  SELECT 1 FROM events WHERE type='방송' AND source_url='https://df.nexon.com/community/news/magazine/2929009'
);
COMMIT;
