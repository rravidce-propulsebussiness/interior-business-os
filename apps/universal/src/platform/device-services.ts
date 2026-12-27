import type { DeviceServiceOptions, DeviceServices } from './device-types.ts';
export type {
  DeviceServiceOptions,
  DeviceServices,
  LocalAttachment,
  DocumentSpec,
  NativePushToken,
} from './device-types.ts';

// Metro selects device-services.native.ts or device-services.web.ts. Never silently use a memory
// implementation for a real tenant when a platform adapter is missing.
export function createDeviceServices(
  _options: DeviceServiceOptions,
): DeviceServices {
  void _options;
  throw new Error('No supported device adapter is available in this runtime');
}
