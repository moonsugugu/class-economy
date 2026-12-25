// 문제은행 뽑기 도우미. 브라우저와 Node 에서 함께 쓴다. 앱으로 복사해 쓰고, 고칠 일이 있으면 coderule/quizbank 의 원본부터 고친다.
// 자료 꼴 — 4지선다: { id, prompt, choices[4], answer(0~3), explanation, level(1 쉬움·2 보통·3 어려움), unit }
//           O/X:     { id, o(맞는 문장), x(틀린 문장), answer(정답 말), explanation, level, unit }

export function shuffled(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 단원마다 고르게 count 개를 뽑는다. units 가 비면 모든 단원, level 이 0이면 모든 난이도, maxLength 는 글자 수 한도. */
export function pick(questions, { count = 20, units = [], level = 0, maxLength = Infinity, random = Math.random } = {}) {
  const length = q => (q.o ? Math.max(q.o.length, q.x.length) : q.prompt.length);
  const groups = new Map();
  for (const q of shuffled(questions, random)) {
    if ((units.length && !units.includes(q.unit)) || (level && q.level !== level) || length(q) > maxLength) continue;
    if (!groups.has(q.unit)) groups.set(q.unit, []);
    groups.get(q.unit).push(q);
  }
  const out = [], lists = shuffled([...groups.values()], random);
  for (let i = 0; out.length < count && lists.some(list => i < list.length); i++)
    for (const list of lists) if (i < list.length && out.length < count) out.push(list[i]);
  return shuffled(out, random);
}

/** 보기 순서를 섞고 정답 번호를 맞춰 준다. */
export function mixChoices(q, random = Math.random) {
  const order = shuffled([0, 1, 2, 3], random);
  return { ...q, choices: order.map(i => q.choices[i]), answer: order.indexOf(q.answer) };
}

/** 한 쌍에서 맞는 문장과 틀린 문장 가운데 하나만 낸다(둘 다 내면 답이 드러난다). 틀린 문장이면 해설 앞에 정답을 알려 준다. */
export function toOx(q, random = Math.random) {
  const isTrue = random() < 0.5;
  return { id: q.id, text: isTrue ? q.o : q.x, answer: isTrue ? "O" : "X", unit: q.unit, level: q.level,
    explanation: [isTrue ? "" : `정답: ${q.answer}`, q.explanation].filter(Boolean).join(" · ") };
}
