import { type Accessor } from "solid-js";
import type { VideoEventHandlers, VideoOptions, VideoReturn, VideoSource } from "./types.js";
export declare function setVideoSrc(el: HTMLVideoElement, src: VideoSource): void;
export declare const makeVideo: (src: VideoSource | HTMLVideoElement, handlers?: VideoEventHandlers, options?: VideoOptions) => [player: HTMLVideoElement, cleanup: VoidFunction];
export declare const createVideo: (src: VideoSource | Accessor<VideoSource>, options?: VideoOptions) => VideoReturn;
