import { NotReadyError } from "solid-js";
export function unavailable(message) { throw new NotReadyError(message); }
