import { type Accessor } from "solid-js";
export declare const makeVideoFrameCallback: (video: HTMLVideoElement, callback: VideoFrameRequestCallback) => [running: () => boolean, start: VoidFunction, stop: VoidFunction];
export declare const createVideoFrameCallback: (el: Accessor<HTMLVideoElement | undefined>, callback: VideoFrameRequestCallback) => [running: Accessor<boolean>, start: VoidFunction, stop: VoidFunction];
