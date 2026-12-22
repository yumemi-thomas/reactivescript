export declare function scrollCompensatedDelta(clientX: number, clientY: number, startX: number, startY: number, startScrollX: number, startScrollY: number): {
    x: number;
    y: number;
};
export declare function applyStyle(el: HTMLElement, style: Partial<CSSStyleDeclaration> | undefined): void;
export declare function removeStyle(el: HTMLElement, style: Partial<CSSStyleDeclaration> | undefined): void;
export declare function applyClass(el: HTMLElement, classes: string | undefined): void;
export declare function removeClass(el: HTMLElement, classes: string | undefined): void;
export declare function markAsDraggable(el: HTMLElement): void;
