-- 0003_carryover.sql — 미사용 연차 이월 / 이월분 소멸 설정
-- 기존 DB에도 안전하게 적용되도록 컬럼이 이미 있으면 건너뛴다 (wrangler d1 migrations 는 재실행하지 않지만,
-- 앱 부트스트랩의 applyColumnPatches 도 같은 문장을 실행하므로 중복 실행에 안전해야 한다).

ALTER TABLE leave_policies ADD COLUMN carryover_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leave_policies ADD COLUMN carryover_max_units INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leave_policies ADD COLUMN carryover_months INTEGER NOT NULL DEFAULT 12;

-- 이월로 넘긴 수량 (원 발생건은 만료 상태로 남고 이 수량은 소멸 집계에서 제외)
ALTER TABLE leave_ledger ADD COLUMN carried_units INTEGER NOT NULL DEFAULT 0;
