import { untrack, createStore } from "solid-js";

export function connect({ gettersFor }) {
  function createAction(fn) {
    return (...args) => untrack(() => fn(...args));
  }
  function createActions(functions) {
    const actions = { ...functions };
    for (const [name, fn] of Object.entries(functions)) {
      actions[name] = createAction(fn);
    }
    return actions;
  }
  function createFluxStore(initialState, createMethods) {
    const [state, setState] = createStore(initialState);
    return {
      state,
      getters: gettersFor(createMethods, state),
      actions: createActions(createMethods.actions(setState, state)),
    };
  }
  function createFluxStoreFactory(fallbackState, createMethods) {
    return (initialValueOverride) =>
      createFluxStore(
        !!initialValueOverride
          ? typeof initialValueOverride === "function"
            ? untrack(() => initialValueOverride({ ...fallbackState }))
            : { ...initialValueOverride }
          : { ...fallbackState },
        createMethods,
      );
  }
  return {
    createAction,
    createActions,
    createFluxStore,
    createFluxStoreFactory,
  };
}
