export type SetterValue<Prev, Next = Prev> = Next extends Function ? (prev: Prev) => Next : Next | ((prev: Prev) => Next);
