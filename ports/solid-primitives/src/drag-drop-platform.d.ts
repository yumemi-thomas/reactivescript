export function half(dimension: number): number;

export function rejectDrop(event: DragEvent): void;
export function listenDrop(element: HTMLElement, respond: (event: DragEvent) => void): VoidFunction;
export { listenDrop as bindDrop };
import type {DragContextReturn, DragItem, DroppableItem, DroppableRect, Point, AcceptPredicate} from "./contracts/drag-drop/index.js";
export type Id = string | number;
export type Context = Omit<DragContextReturn, "Provider"> & {
  begin(item: DragItem, position?: Point): void;
  moveBy(d: Point): void;
  end(cancel: boolean): void;
  register(item: DroppableItem, accept?: AcceptPredicate): void;
  unregister(id: Id): void;
};
export function provideDrag(value: Context): DragContextReturn["Provider"];
export function dragContext(warn: boolean): (Context & {isActive(id: Id): boolean; isOver(id: Id): boolean}) | undefined;
export function targets(): {
  add(item: DroppableItem, accept?: AcceptPredicate): void;
  remove(id: Id): void;
  measure(id: Id): void;
  get(id: Id): {item: DroppableItem; accept?: AcceptPredicate} | undefined;
  rects(): DroppableRect[];
};
export function scrollPosition(): Point;
export function viewportSize(): Point;
export function scrollWindow(p: Point): void;
export function trackDrag(move: (p: Point, auto: boolean) => void, end: (cancel: boolean) => void, refresh: VoidFunction): VoidFunction;
type Pointer = (event: PointerEvent) => void;
export function trackPointer(move: Pointer, end: Pointer): VoidFunction;
export function bindDrag(el: HTMLElement, respond: (event: PointerEvent) => boolean, onStart?: Pointer): VoidFunction;
export function bindPointerDrop(el: HTMLElement, respond: Pointer): VoidFunction;
export function listenDrag(el: HTMLElement, down: (el: HTMLElement, e: PointerEvent) => void, key: (el: HTMLElement, e: KeyboardEvent) => void): VoidFunction;
export function decorate(el: HTMLElement, enabled: boolean, style?: object, classes?: string): void;
export function markAsDraggable(el: HTMLElement): void;
