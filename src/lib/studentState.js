// 학생 문서는 기존 classes/{classId}/students/{studentId} 경로를 유지한다.
// 보관은 문서를 삭제하지 않고 archivedAt 필드만 추가하는 방식이다.
export const isActiveStudent = (student) => !student?.archivedAt;

/** 거래 안에서 읽은 학생 문서의 내용. 그사이 지워진 학생이면 알아볼 수 있는 안내로 멈춘다. */
export function studentData(snap) {
  if (!snap.exists()) throw new Error('학생 정보를 찾을 수 없어요. 다시 입장해 주세요.');
  return snap.data() || {};
}

/** 현금은 숫자로 읽고(비어 있으면 0), 소수 둘째 자리까지만 남긴다. */
export const cashOf = (student) => Number(student?.cash) || 0;
export const roundCash = (amount) => Math.round(amount * 100) / 100;

export const DAY_CHANGED = '날짜가 바뀌었어요. 다시 눌러 주세요.';
