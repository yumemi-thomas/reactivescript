// A counter a JS module makes: Solid's signal pair, handed back as it is (the known limit R7's program).
import { createSignal } from "solid-js";
export const makeCounter = () => createSignal(0);
