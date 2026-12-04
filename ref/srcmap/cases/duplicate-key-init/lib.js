// a store whose setter hands its callback the state itself, a helper that changes what it is given, a component that
// calls its handler as it renders, a helper that throws, and rows with one key twice (computed: the checker cannot see it)
export const createStore = init => { const state = init; return [state, f => { f(state); }]; };
export const reverseIt = list => { list.reverse(); };
export const Run = props => { props.go(); return ""; };
export const boom = why => { throw new Error(`boom: ${why}`); };
export const dupRows = () => [{ id: 1, text: "a" }, { id: 1, text: "b" }];
// …and a component that calls its handler once the program has mounted (a write outside any owner, as an event is)
export const Later = props => { setTimeout(() => props.go(), 0); return ""; };
