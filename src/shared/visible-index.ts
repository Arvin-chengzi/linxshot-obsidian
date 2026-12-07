/** Finds the boxes that cross a vertical band, so a viewer draws only what is on screen
 * (docs/lxshot-format.md §9). Boxes are sorted by top edge and found by binary search;
 * boxes taller than `tallLimit` are kept apart and always checked, so one tall box does
 * not force a wide search. */

export interface VerticalBox { y: number; height: number }

export class VisibleIndex {
  private readonly order: number[];
  private readonly tops: number[];
  private readonly tall: number[];

  constructor(private readonly boxes: readonly VerticalBox[], private readonly tallLimit: number) {
    const short: number[] = [];
    const tall: number[] = [];
    boxes.forEach((box, index) => (box.height > tallLimit ? tall : short).push(index));
    short.sort((a, b) => boxes[a].y - boxes[b].y);
    this.order = short;
    this.tops = short.map(index => boxes[index].y);
    this.tall = tall;
  }

  /** Indexes of boxes that touch [top, bottom], in ascending order. */
  query(top: number, bottom: number): number[] {
    const found: number[] = [];
    // A short box that reaches `top` starts no higher than top - tallLimit.
    for (let at = lowerBound(this.tops, top - this.tallLimit); at < this.order.length && this.tops[at] <= bottom; at++) {
      const index = this.order[at];
      if (this.boxes[index].y + this.boxes[index].height >= top) found.push(index);
    }
    for (const index of this.tall) {
      const box = this.boxes[index];
      if (box.y <= bottom && box.y + box.height >= top) found.push(index);
    }
    return found.sort((a, b) => a - b);
  }
}

function lowerBound(values: readonly number[], target: number): number {
  let low = 0, high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < target) low = middle + 1; else high = middle;
  }
  return low;
}
