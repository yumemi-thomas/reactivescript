import type { AcceptPredicate, DragContextOptions, DragContextReturn, DragItem, DroppableItem, Transform } from "./types.js";
declare const DEFAULT_KEYBOARD_STEP = 25;
export type DragContextValue = {
    active: () => DragItem | null;
    over: () => DroppableItem | null;
    transform: () => Transform | null;
    _registerDroppable: (id: string | number, element: HTMLElement, data: unknown, accept?: AcceptPredicate) => void;
    _unregisterDroppable: (id: string | number) => void;
    _startDrag: (id: string | number, element: HTMLElement, data: unknown, event: PointerEvent) => void;
    _startKeyboardDrag: (id: string | number, element: HTMLElement, data: unknown) => void;
    _moveBy: (dx: number, dy: number) => void;
    _endDrag: () => void;
    _isActive: (id: string | number) => boolean;
    _isOver: (id: string | number) => boolean;
};
export declare function useDragContext(): DragContextValue | undefined;
export declare function createDragContext(options?: DragContextOptions): DragContextReturn;
export { DEFAULT_KEYBOARD_STEP };
