import type { NetworkInformationConnection, NetworkInformationReturn, NetworkState } from "./connectivity.js";
export function listen(full: boolean, callback: (event: Event) => void): VoidFunction;
export function changes(map: (online: boolean, value?: NetworkInformationConnection) => NetworkState, notify: (state: NetworkState) => void): VoidFunction;
export function status(shared: boolean, read: (event: Event) => boolean): () => boolean;
export function network(shared: boolean, map: (online: boolean, value?: NetworkInformationConnection) => NetworkState): NetworkInformationReturn;
