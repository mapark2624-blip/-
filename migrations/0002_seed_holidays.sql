-- 0002_seed_holidays.sql — 대한민국 공휴일 기준 데이터 (2025~2026)
-- 공휴일은 사용자가 만든 데이터가 아닌 참조 데이터이므로 라이브 DB에도 반드시 적용한다.
-- 휴가 사용 시 '공휴일 제외' 계산의 근거가 된다.

INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-01-01', '신정');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-01-27', '설날 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-01-28', '설날');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-01-29', '설날 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-01-30', '설날 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-03-01', '삼일절');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-03-03', '대체공휴일');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-05-05', '어린이날·부처님오신날');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-05-06', '대체공휴일');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-06-03', '대통령선거일');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-06-06', '현충일');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-08-15', '광복절');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-10-03', '개천절');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-10-05', '추석 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-10-06', '추석');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-10-07', '추석 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-10-08', '추석 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-10-09', '한글날');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2025-12-25', '성탄절');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-01-01', '신정');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-02-16', '설날 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-02-17', '설날');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-02-18', '설날 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-03-01', '삼일절');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-03-02', '대체공휴일');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-05-05', '어린이날');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-05-24', '부처님오신날');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-05-25', '대체공휴일');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-06-06', '현충일');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-08-15', '광복절');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-09-24', '추석 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-09-25', '추석');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-09-26', '추석 연휴');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-10-03', '개천절');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-10-09', '한글날');
INSERT OR IGNORE INTO holidays (date, name) VALUES ('2026-12-25', '성탄절');
