import { type Accessor } from "solid-js";
export type AudioSource = string | undefined | MediaProvider;
export type AudioEventHandlers = {
    [K in keyof HTMLMediaElementEventMap]?: (event: HTMLMediaElementEventMap[K]) => void;
};
export type AudioControls = {
    play: () => Promise<void>;
    pause: VoidFunction;
    seek: (time: number) => void;
    setVolume: (volume: number) => void;
    player: HTMLAudioElement;
};
export type AudioReturn = {
    player: HTMLAudioElement;
    playing: Accessor<boolean>;
    setPlaying: (v: boolean) => void;
    volume: Accessor<number>;
    setVolume: (v: number) => void;
    currentTime: Accessor<number>;
    duration: Accessor<number>;
    seek: (time: number) => void;
};
export declare const makeAudio: (src: AudioSource | HTMLAudioElement, handlers?: AudioEventHandlers) => [player: HTMLAudioElement, cleanup: VoidFunction];
export declare const makeAudioPlayer: (src: AudioSource | HTMLAudioElement, handlers?: AudioEventHandlers) => [controls: AudioControls, cleanup: VoidFunction];
export declare const createAudio: (src: AudioSource | Accessor<AudioSource>) => AudioReturn;
