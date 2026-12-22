import type { VideoControls, VideoControlsOptions, VideoControlsReturn, VideoEventHandlers, VideoOptions, VideoSource } from "./types.js";
import type { Accessor } from "solid-js";
export declare const makeVideoPlayer: (src: VideoSource | HTMLVideoElement, handlers?: VideoEventHandlers, options?: VideoOptions) => [controls: VideoControls, cleanup: VoidFunction];
export declare const createVideoPlayer: (src: VideoSource | Accessor<VideoSource>, options?: VideoControlsOptions) => VideoControlsReturn;
