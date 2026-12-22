import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export declare const isNotificationSupported: () => boolean;
export declare function makeNotification(title: string, options?: NotificationOptions): [show: () => Notification | null, close: VoidFunction];
export type NotificationEventHandlers = {
    onClick?: (notification: Notification) => void;
    onClose?: (notification: Notification) => void;
    onError?: (notification: Notification) => void;
};
export declare function createNotification(title: MaybeAccessor<string>, options?: MaybeAccessor<NotificationOptions>, handlers?: NotificationEventHandlers): {
    show: () => Notification | null;
    close: VoidFunction;
    notification: Accessor<Notification | null>;
    supported: boolean;
};
export declare function createNotificationPermission(): {
    permission: Accessor<PermissionState | "unknown">;
    requestPermission: () => Promise<void>;
    pending: Accessor<boolean>;
};
