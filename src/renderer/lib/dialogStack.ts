/**
 * 열려 있는 미리보기 창의 순서. 책 정보 창 위에 갤러리 상세가 겹쳐 뜨면 둘 다
 * window 이벤트를 듣고 있어서, 맨 위 창만 반응하도록 가리는 데 쓴다.
 */
const stack: symbol[] = [];

export const enterDialog = (id: symbol): void => {
  leaveDialog(id);
  stack.push(id);
};

export const leaveDialog = (id: symbol): void => {
  const index = stack.indexOf(id);
  if (index >= 0) stack.splice(index, 1);
};

export const isTopDialog = (id: symbol): boolean => stack.at(-1) === id;
