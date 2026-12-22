import type { Accessor } from "solid-js";
export type VideoSource = string | undefined | MediaProvider;
export type VideoEventHandlers = {
    [K in keyof HTMLVideoElementEventMap]?: (event: HTMLVideoElementEventMap[K]) => void;
};
export type VideoOptions = {
    autoPlay?: boolean;
    loop?: boolean;
    muted?: boolean;
    preload?: "" | "none" | "metadata" | "auto";
};
export type VideoControlsOptions = VideoOptions & {
    volume?: number;
    playbackRate?: number;
};
export type VideoControls = {
    play: () => Promise<void>;
    pause: VoidFunction;
    seek: (time: number) => void;
    setVolume: (volume: number) => void;
    setMuted: (muted: boolean) => void;
    setPlaybackRate: (rate: number) => void;
    setLoop: (loop: boolean) => void;
    player: HTMLVideoElement;
};
export type VideoReturn = {
    player: HTMLVideoElement;
    playing: Accessor<boolean>;
    setPlaying: (v: boolean) => void;
    currentTime: Accessor<number>;
    seek: (time: number) => void;
    ended: Accessor<boolean>;
    seeking: Accessor<boolean>;
    error: Accessor<MediaError | null>;
    duration: Accessor<number>;
};
export type VideoControlsReturn = VideoReturn & {
    volume: Accessor<number>;
    setVolume: (v: number) => void;
    muted: Accessor<boolean>;
    setMuted: (v: boolean) => void;
    playbackRate: Accessor<number>;
    setPlaybackRate: (rate: number) => void;
    loop: Accessor<boolean>;
    setLoop: (v: boolean) => void;
    buffered: Accessor<TimeRanges | undefined>;
    readyState: Accessor<number>;
    videoWidth: Accessor<number>;
    videoHeight: Accessor<number>;
};
