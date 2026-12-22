export type TransitionMode = "out-in" | "in-out" | "parallel";
export type OnTransition<T> = (el: T, done: () => void) => void;
export type SwitchTransitionOptions<T> = {
    onEnter?: OnTransition<T>;
    onExit?: OnTransition<T>;
    mode?: TransitionMode;
    appear?: boolean;
};
export type OnListChange<T> = (payload: {
    list: T[];
    added: T[];
    removed: T[];
    unchanged: T[];
    finishRemoved: (els: T[]) => void;
}) => void;
export type ExitMethod = "remove" | "move-to-end" | "keep-index";
export type ListTransitionOptions<T> = {
    onChange: OnListChange<T>;
    appear?: boolean;
    exitMethod?: ExitMethod;
};
