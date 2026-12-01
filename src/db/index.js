// 런타임 독립 DB 파사드.
// - 개발(Node): node:sqlite 드라이버
// - 배포(Cloudflare Worker): D1 드라이버
// 모든 호출은 async 이며, 파라미터는 ? 플레이스홀더 배열 바인딩을 사용한다.
let driver = null;

export function setDriver(next) {
  driver = next;
}

export function getDriver() {
  if (!driver) throw new Error('DB 드라이버가 설정되지 않았습니다.');
  return driver;
}

export function hasDriver() {
  return !!driver;
}

/** 여러 행 조회 */
export async function all(sql, ...params) {
  return getDriver().all(sql, params);
}

/** 한 행 조회 (없으면 null) */
export async function get(sql, ...params) {
  const row = await getDriver().get(sql, params);
  return row ?? null;
}

/** 쓰기. { lastInsertRowid, changes } 반환 */
export async function run(sql, ...params) {
  return getDriver().run(sql, params);
}

/** 단일 문장 실행 (DDL 등) */
export async function exec(sql) {
  return getDriver().exec(sql);
}

/**
 * 트랜잭션.
 * - Node 드라이버: BEGIN/COMMIT 으로 원자적 처리
 * - D1 드라이버: D1은 인터랙티브 트랜잭션을 지원하지 않으므로 순차 실행
 *   (검증은 트랜잭션 밖에서 끝나고, 실패 시 재계산으로 복구 가능한 구조)
 */
export async function tx(fn) {
  return getDriver().transaction(fn);
}

/** 카운트 헬퍼 */
export async function count(sql, ...params) {
  const row = await get(sql, ...params);
  if (!row) return 0;
  const v = row.c ?? Object.values(row)[0];
  return Number(v || 0);
}
