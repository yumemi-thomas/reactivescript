export type AnimationFactory = () => Animation | null | undefined;
export type SequenceControls = {
    play: () => void;
    cancel: () => void;
};
export declare function makeSequence(factories: AnimationFactory[]): SequenceControls;
