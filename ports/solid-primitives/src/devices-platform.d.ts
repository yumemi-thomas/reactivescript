type Devices = () => MediaDeviceInfo[];
export function watchDevices(publish: (list: MediaDeviceInfo[]) => void): VoidFunction;
export function selected(read: Devices, equals: (prev: MediaDeviceInfo[], next: MediaDeviceInfo[]) => boolean): Devices;
