import { type Accessor, type Setter } from "solid-js";
export type HTMLSelection = [node: HTMLElement | null, start: number, end: number];
export declare const getTextNodes: (startNode: Node) => Node[];
export declare const createSelection: () => [Accessor<HTMLSelection>, Setter<HTMLSelection>];
