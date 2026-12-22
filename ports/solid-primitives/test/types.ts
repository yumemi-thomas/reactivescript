// Strict TypeScript projections of the native public API. These are compile-time
// checks only. The .rx demo exercises the same calls in the runtime.
import { createIntervalCounter, createPolled } from "@rx-ports/solid-primitives/timer";
import { createPersisted, makeObjectStorage } from "@rx-ports/solid-primitives/storage";
import { createBreakpoints } from "@rx-ports/solid-primitives/media";
import { createControlledProps } from "@rx-ports/solid-primitives/controlled-props";
import { createEventListener, createEventSignal } from "@rx-ports/solid-primitives/event-listener";
import { createRootPool } from "@rx-ports/solid-primitives/rootless";
import { createHydratableSignal } from "@rx-ports/solid-primitives/utils";
import { update } from "@rx-ports/solid-primitives/utils/immutable";
import { parseColor, type Color } from "@rx-ports/solid-primitives/utils/colors";

const elapsed: number = createIntervalCounter(250);
const label: string = createPolled<string>(previous => previous ?? "ok", 250);
const saved = createPersisted<number>("age", 18, makeObjectStorage({}));
const volume: number = saved.value;
saved.set(n => n + 1);
// @ts-expect-error A persisted numeric signal rejects string updates.
saved.set("loud");
const { tiny, wide } = createBreakpoints({ tiny: "480px", wide: "80rem" });
const selected: boolean = tiny && wide;
const [controls] = createControlledProps({ active: false, amount: 1 });
controls.setActive(true);
controls.setAmount(n => n + 1);
// @ts-expect-error The setter is specialized to the property.
controls.setAmount(false);
createEventListener(window, "keydown", event => {
  const key: string = event.key;
  // @ts-expect-error KeyboardEvent has no pointer coordinates.
  event.clientX;
});
const press: MouseEvent | undefined = createEventSignal(document.body, "click");
const pool = createRootPool<number, string>(read => String(read()));
const one: string = pool(1);
// @ts-expect-error A numeric pool requires an argument.
pool();
const [read, write] = createHydratableSignal("initial", () => "hydrated");
write(read().toUpperCase());
const updated = update({ item: { count: 3 } }, ["item", "count"], v => v.toFixed());
const count: string = updated.item.count;
const color: Color = parseColor("#A10").withChannelValue("alpha", 0.5);
// @ts-expect-error Only color channel names are accepted.
color.getChannelValue("missing");

import { createBranch, createDisposable, createSubRoot } from "@rx-ports/solid-primitives/rootless";
import { createSpring } from "@rx-ports/solid-primitives/spring";
const branch: number = createBranch(() => 1, null, null);
const sub: string = createSubRoot(() => "value");
const dispose: VoidFunction = createDisposable(() => {}, null);
// @ts-expect-error Each owner is a separate argument.
createBranch(() => 1, [null]);
const [position, move] = createSpring({ x: 1, y: 2 });
const x: number = position().x;
move({ x: 2, y: 3 });
// @ts-expect-error The setter requires the same coordinates.
move({ x: 2 });

import { createPulse, frequencyToPattern, makeVibrate } from "@rx-ports/solid-primitives/vibrate";
import { accessWith } from "@rx-ports/solid-primitives/utils";
import { split } from "@rx-ports/solid-primitives/utils/immutable";
import { add, get } from "@rx-ports/solid-primitives/signal-builders";
const period: [number, number] = frequencyToPattern(3);
const stop: VoidFunction = makeVibrate(period)[1];
const running: boolean = createPulse(() => 4).pulsing();
// @ts-expect-error Patterns must contain numbers.
makeVibrate([1, "2"]);
const sum: number = add(1, () => 2);
const nested: number = get({ item: { count: 1 } }, "item", "count");
const result: string = accessWith((x: number) => String(x), 1);
const [first, second] = split({ a: 1, b: true }, "a");
const b: boolean = second.b;
// @ts-expect-error The second group excludes keys already picked.
second.a;
import { add as total, get as lookup, merge, splice } from "@rx-ports/solid-primitives/utils/immutable";
const duration: number = total(...period);
const itemCount: number = lookup({ item: { count: 2 } }, "item", "count");
const merged: { x: number; y: string } = merge({ x: 1 }, { y: "ok" });
const inserted: number[] = splice([1], 0, 0, ...period);
// @ts-expect-error Forward numeric arguments individually.
total(period);

import { createEventBus, createEventHub, createEmitter, createEventStack, toPromise } from "@rx-ports/solid-primitives/event-bus";
import { createEventDispatcher } from "@rx-ports/solid-primitives/event-dispatcher";
import { createMap, createWeakMap, ReactiveMap } from "@rx-ports/solid-primitives/map";
const records = createMap<string, number>([["x", 1]]);
const entries: [string, number][] = records();
const previous: number | undefined = new ReactiveMap(entries).get("x");
// @ts-expect-error Keys in this map are strings.
records.set(1, 2);
const weak = createWeakMap<object, boolean>();
weak.set(records, true);
const events = createEventBus<number>();
const nextNumber: Promise<number> = toPromise(events.listen);
const hub = createEventHub({ score: events });
hub.emit("score", 2);
// @ts-expect-error A number is required.
hub.emit("score", "two");
const emitter = createEmitter<{ ready: void; data: string }>();
emitter.emit("ready");
// @ts-expect-error This event needs a payload.
emitter.emit("data");
const messages = createEventStack<number, { id: number }>({ toValue: id => ({ id }) });
const id: number = messages.value()[0].id;
const dispatch = createEventDispatcher({ onSave: (e: CustomEvent<string>) => e.detail, title: "Name" });
const accepted: boolean = dispatch("save", "Ada");
// @ts-expect-error The payload is a string.
dispatch("save", 1);
// @ts-expect-error Only event handlers are dispatchable.
dispatch("title");

import { createLazyMemo, createReducer } from "@rx-ports/solid-primitives/memo";
import { debounce, createDebounced } from "@rx-ports/solid-primitives/scheduled";
const doubled: number = createLazyMemo(() => 2 * itemCount);
const [readTotal, increment] = createReducer((n: number, step: number) => n + step, 0);
const delayed: number = createDebounced(readTotal, 10);
const later = debounce(increment, 5);
later(2);
later.clear();
// @ts-expect-error The scheduled callback takes a number.
later("2");

import { createIdleTimer } from "@rx-ports/solid-primitives/idle";
import { createEventProps } from "@rx-ports/solid-primitives/event-props";
import { combineProps, partitionProps } from "@rx-ports/solid-primitives/props";
import { raceTimeout, untilAll, untilAny, retry } from "@rx-ports/solid-primitives/promise";
import { makeAbortable, fromStream, fromJSONStream, makeRetrying } from "@rx-ports/solid-primitives/async";
const activity = createIdleTimer({ events: ["mousemove", "keydown"], onActive: e => e.type });
activity.start();
// @ts-expect-error Require real event names.
createIdleTimer({ events: ["madeUpEvent"] });
const [inputEvents, bindings] = createEventProps("input", "keydown");
const key: string | undefined = inputEvents.keydown?.key;
// @ts-expect-error Unrequested handlers are absent.
bindings.onclick(new MouseEvent("click"));
const props = combineProps({ title: "first" }, { title: 3, value: true });
const labelValue: number = props.title;
const reversed = combineProps([{ title: "a" }, { value: 2 }], { reverseEventHandlers: true });
const visible: number = reversed.value;
const partitions = partitionProps(props, name => name === "title");
const ready: Promise<number[]> = untilAll([() => 1, () => 2]);
const winner: Promise<number> = raceTimeout(untilAny([() => 1]), 20, true);
const attempt: Promise<number> = retry(async () => 2, { delay: n => n * 5 });
const [beginRequest, cancelRequest] = makeAbortable();
const inputSignal: AbortSignal = beginRequest();
cancelRequest("done");
const stream = fromStream((url: string) => fetch(url));
const chunks: AsyncGenerator<string> = stream("/data");
// @ts-expect-error The URL argument is required.
stream();
const partial = fromJSONStream(() => new ReadableStream<Uint8Array>());
const values: AsyncGenerator<number> = makeRetrying(async () => 1)();

import { createFullscreen, makeFullscreen, fullscreen } from "@rx-ports/solid-primitives/fullscreen";
import { createPageLeaveBlocker, usePageVisibility } from "@rx-ports/solid-primitives/page-utilities";
import { isBlink, isWebKit } from "@rx-ports/solid-primitives/platform";
import { createScriptLoader } from "@rx-ports/solid-primitives/script-loader";
import { createTween } from "@rx-ports/solid-primitives/tween";
const tween: number = createTween(() => 5, { ease: t => t * t, duration: 100 });
const screenState = createFullscreen(() => document.body, { exitOnCleanup: true });
const entering: Promise<void> = screenState.enter({ navigationUI: "hide" });
const leaving: Promise<void> = makeFullscreen(document.body)[1]();
fullscreen()(document.body);
// @ts-expect-error Only creation accepts cleanup options.
screenState.enter({ exitOnCleanup: false });
const visiblePage: boolean = usePageVisibility();
createPageLeaveBlocker(() => visiblePage);
const blink: boolean = isBlink && !isWebKit;
const loader: HTMLScriptElement | undefined = createScriptLoader({ src: () => "/script.js", "data-id": "test" });
// @ts-expect-error Script content is supplied through src.
createScriptLoader({ textContent: "run()" });

import { createQueue, createTaskQueue, type ReactiveQueue } from "@rx-ports/solid-primitives/queue";
import { createForm } from "@rx-ports/solid-primitives/form";
import { arrayMove } from "@rx-ports/solid-primitives/drag-drop";
import { createVirtualList } from "@rx-ports/solid-primitives/virtual";
import { createSSE, type SSEReturn } from "@rx-ports/solid-primitives/sse";
import { createTanStackRelayPlugin } from "@rx-ports/solid-primitives/analytics/relay/tanstack";
import { createSolidStartRelayPlugin } from "@rx-ports/solid-primitives/analytics/relay/solidstart";
import { getOppositePlacement, type Placement } from "@rx-ports/solid-primitives/floating";
const backlog: ReactiveQueue<number> = createQueue([1, 2]);
backlog.add(3, 4);
// @ts-expect-error The queue element type is inferred from initial items.
backlog.add("oops");
const answerTask: Promise<number> = createTaskQueue<number>().enqueue(() => 42);
const address = createForm({ fields: { zip: { initial: 100 } } });
const postalCode: number = address.values().zip;
// @ts-expect-error zip is numeric.
address.setValues({ zip: "bad" });
const reordered: string[] = arrayMove(["a", "b"], 1, 0);
const virtualItems = createVirtualList({ items: ["a"], rowHeight: 10, rootHeight: 40 });
const firstRow: string = virtualItems[0]().visibleItems[0];
const streamOfNumbers: SSEReturn<number> = createSSE("/events", { transform: Number });
const opposite: Placement = getOppositePlacement("bottom-start");
// @ts-expect-error A placement has a side and optional alignment.
getOppositePlacement("middle");
createTanStackRelayPlugin(async ({ data }) => { console.log(data.meta.rid); });
createSolidStartRelayPlugin(async data => data.type, { events: ["track"] });

// Check the inferred signatures of rewritten implementations without widening
// the result to a separately declared interface first.
import { createListState, createMultiSelectListState } from "@rx-ports/solid-primitives/list-state";
import { translator, flatten, template, resolveTemplate } from "@rx-ports/solid-primitives/i18n";
import { closestCenter, type CollisionDetector } from "@rx-ports/solid-primitives/drag-drop";
const detector: CollisionDetector = closestCenter;
const inferredQueue = createQueue([1, 2]);
inferredQueue.push((a, b) => a - b, 4, 3);
// @ts-expect-error An empty queue has no first item.
const definitelyPresent: number = inferredQueue.first();
// @ts-expect-error Rest items must agree with the inferred element type.
inferredQueue.push((a, b) => a - b, 3, "wrong");
const single = createListState({ items: ["a", "b"] });
single.setActive(undefined);
const multi = createMultiSelectListState({ items: [1, 2] });
multi.setSelected([1]);
// @ts-expect-error Selection is numeric.
multi.toggleSelected("wrong");
const strings = flatten({ ui: { greeting: template<{ name: string }>("Hi {{name}}") } });
const translate = translator(() => strings, resolveTemplate);
const greeting: string = translate("ui.greeting", { name: "Ada" });
// @ts-expect-error The path must exist in the original dictionary.
translate("ui.missing");

import { Ref } from "@rx-ports/solid-primitives/refs";
import { createWritableMemo, createMemoCache } from "@rx-ports/solid-primitives/memo";
import { update as updateSignal } from "@rx-ports/solid-primitives/signal-builders";
const attachRef: Ref<HTMLDivElement> = el => el.focus();
void [attachRef, Ref];
const incremented: number = createLazyMemo(prev => prev + 1, 0);
const writableNumber: number = createWritableMemo(prev => prev + 1, 0)[0]();
// @ts-expect-error The first calculation can receive undefined without a seed.
createLazyMemo<number>(prev => prev + 1);
const keyed = createMemoCache(() => 1, key => String(key));
const unkeyed = createMemoCache((key: number) => String(key));
const memoValues: string[] = [keyed(), unkeyed(1)];
// @ts-expect-error A cache without a bound key requires one.
unkeyed();
// @ts-expect-error A bound cache takes no key.
keyed(1);
const tree = { nested: { n: 3 }, keep: true };
const changedTree = update(tree, "nested", "n", prev => prev.toFixed());
const signalTree = updateSignal(() => tree, "nested", () => "n" as const, prev => prev.toFixed());
const changedStrings: string[] = [changedTree.nested.n, signalTree.nested.n];
const kept: boolean = signalTree.keep;
// @ts-expect-error The changed field now holds a string.
const oldType: number = changedTree.nested.n;
// @ts-expect-error Unknown nested property.
update(tree, "nested", "missing", 1);
// @ts-expect-error The setter receives a number.
updateSignal(tree, "nested", "n", (prev: string) => prev);

import { createElementSize, getElementSize } from "@rx-ports/solid-primitives/resize-observer";
declare const elementTarget: Element;
const widths: number[] = [createElementSize(elementTarget).width, getElementSize(elementTarget).width];
// @ts-expect-error An accessor may temporarily return no element.
const dynamicWidth: number = createElementSize(() => elementTarget).width;
// @ts-expect-error No element yields a nullable fallback.
const missingWidth: number = getElementSize(null).width;
const indexed = update({ list: [{ count: 1 }] }, "list", 0, "count", n => n.toFixed());
const indexedValue: string = indexed.list[0].count;

const legacySignal: string = updateSignal(tree, ["nested", "n"], n => n.toFixed()).nested.n;
// @ts-expect-error Array paths must name existing fields too.
update(tree, ["nested", "missing"], 1);
// @ts-expect-error A numeric previous value has no string methods.
update(tree, "nested", "n", n => n.trim());
// @ts-expect-error Reactive paths preserve the same numeric input type.
updateSignal(tree, "nested", "n", n => n.trim());
