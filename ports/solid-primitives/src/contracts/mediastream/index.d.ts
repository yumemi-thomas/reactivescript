import { type Accessor } from "solid-js";
import { type FalsyValue, type MaybeAccessor } from "../../utils.js";
export type StreamSourceDescription = MediaDeviceInfo | MediaStreamConstraints | Accessor<MediaDeviceInfo | MediaStreamConstraints | FalsyValue> | FalsyValue;
export type StreamControls = {
    stop: () => void;
    mute: (muted?: boolean) => void;
};
export type StreamReturn = [stream: Accessor<MediaStream | undefined>, controls: StreamControls];
export declare const createStream: (streamSource: StreamSourceDescription) => StreamReturn;
export declare const createAmplitudeFromStream: (stream: MaybeAccessor<MediaStream | undefined>) => [amplitude: Accessor<number>, stop: () => void];
export declare const createAmplitudeStream: (streamSource?: StreamSourceDescription) => [amplitude: Accessor<number>, controls: {
    stream: Accessor<MediaStream | undefined>;
    stop: () => void;
}];
export interface DisplayMediaStreamConstraints {
    audio?: boolean | MediaTrackConstraints;
    video?: boolean | MediaTrackConstraints;
}
export declare const createScreen: (screenSource: MaybeAccessor<DisplayMediaStreamConstraints | undefined>) => StreamReturn;
export declare const createMediaPermissionRequest: (source?: MediaStreamConstraints | "audio" | "video") => Promise<void>;
