import type { Component, Setter } from "solid-js";
import type { JSX } from "@solidjs/web";
export function entries(value: object): [string, any][];
export function array(value: unknown): value is any[];
type Fields = [Component<any>, Component<any>, Component<any>, Component<any>, Component<any>];
type Options<T> = { initialValue?: T; options?: unknown; type?: string };
export function one<T>(name: string, input: Options<T> | T | undefined, describe: (value: any) => object, ...fields: Fields):
  [() => T, Setter<T>, Component];
type Prop<T> = T extends { initialValue: infer I } ? I : T extends boolean ? boolean : T;
export type Group<T> = { [K in keyof T]: () => Prop<T[K]> } & {
  [K in keyof T as `set${Capitalize<K & string>}`]: Setter<Prop<T[K]>>;
};
export function many<T extends object>(
  inputs: T, setter: (name: string) => string, describe: (value: any) => object, ...fields: Fields
): [Group<T>, JSX.Element[]];
