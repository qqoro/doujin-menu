/** 서로 이어진 원소를 한 묶음으로 합친다 */
export class UnionFind {
  private readonly parent: number[];

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, index) => index);
  }

  find(index: number): number {
    let root = index;
    while (this.parent[root] !== root) root = this.parent[root];
    while (this.parent[index] !== root) {
      const next = this.parent[index];
      this.parent[index] = root;
      index = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const left = this.find(a);
    const right = this.find(b);
    // 작은 번호를 대표로 두어 결과 순서가 입력 순서를 따른다
    if (left < right) this.parent[right] = left;
    else this.parent[left] = right;
  }

  getGroups(): Map<number, number[]> {
    const groups = new Map<number, number[]>();
    for (let index = 0; index < this.parent.length; index++) {
      const root = this.find(index);
      const group = groups.get(root);
      if (group) group.push(index);
      else groups.set(root, [index]);
    }
    return groups;
  }
}
