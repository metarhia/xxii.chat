type Slot = string | number | Node;
type Slots = { [name: string]: Slot };

declare function fill(root?: ParentNode): void;
declare function sentence(key: string, slots?: Slots): DocumentFragment;

export { Slot, Slots };
export { fill, sentence };
