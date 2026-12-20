type AndroidBridge = {
  postMessage: (message: string) => void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
};

function bridge() {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { BusinessOSAndroid?: AndroidBridge })
    .BusinessOSAndroid;
}

export function hasAndroidBridge() {
  return Boolean(bridge());
}

/** Use Android's validated connection state when Wi-Fi has no Internet access. */
export function isAndroidOffline() {
  if (!hasAndroidBridge()) return false;
  const phone = window as Window & { businessPhoneOffline?: () => boolean };
  return phone.businessPhoneOffline?.() ?? !navigator.onLine;
}

let serial = 0;
const pending = new Map<
  string,
  {
    resolve: (result: Record<string, unknown>) => void;
    reject: (error: Error) => void;
  }
>();

export async function androidCommand(
  action: string,
  data: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const native = bridge();
  if (!native) throw new Error('Android native integration is unavailable.');
  native.onmessage = (event) => {
    try {
      const result = JSON.parse(event.data) as Record<string, unknown>;
      const request = pending.get(String(result.id));
      if (!request) return;
      pending.delete(String(result.id));
      if (result.error) request.reject(new Error(String(result.error)));
      else request.resolve(result);
    } catch {
      // Ignore unexpected messages; a bounded timeout handles missing replies.
    }
  };
  const id = String(++serial);
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('Android integration timed out.'));
    }, 60_000);
    pending.set(id, {
      resolve: (result) => {
        window.clearTimeout(timeout);
        resolve(result);
      },
      reject: (error) => {
        window.clearTimeout(timeout);
        reject(error);
      },
    });
    try {
      native.postMessage(JSON.stringify({ id, action, ...data }));
    } catch (error) {
      window.clearTimeout(timeout);
      pending.delete(id);
      reject(error);
    }
  });
}
