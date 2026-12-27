import { Directory, File, FileMode, Paths } from 'expo-file-system';
import {
  createTemporaryExportRegistry,
  isTemporaryExportName,
  isTemporaryExportNamespace,
  sweepTemporaryExports,
  TEMPORARY_EXPORT_ROOT,
} from './temporary-export-policy.ts';
import type {
  TemporaryExportCursor,
  TemporaryExportMaintenance,
  TemporaryExportResource,
  TemporaryExportStorage,
} from './temporary-export-policy.ts';

const registry = createTemporaryExportRegistry({
  now: Date.now,
  elapsed: () => performance.now(),
  schedule: (callback, delay) => {
    setTimeout(callback, delay);
  },
});
const cursor: TemporaryExportCursor = {
  namespace: 0,
  round: 0,
};
const sameDirectory = (left: string, right: string) =>
  left.replace(/\/+$/, '') === right.replace(/\/+$/, '');
const rootDirectory = () => new Directory(Paths.cache, TEMPORARY_EXPORT_ROOT);

function namespaceDirectory(namespace: string): Directory {
  if (!isTemporaryExportNamespace(namespace))
    throw new Error('Invalid temporary export namespace');
  return new Directory(rootDirectory(), namespace);
}
function exportFile(namespace: string, name: string): File {
  if (!isTemporaryExportName(name))
    throw new Error('Invalid temporary export name');
  return new File(namespaceDirectory(namespace), name);
}
function retentionFile(file: File): File {
  return new File(file.parentDirectory, file.name + '.retention');
}
function readRetention(file: File): string | null {
  const marker = retentionFile(file);
  if (!marker.exists) return null;
  const handle = marker.open(FileMode.ReadOnly);
  try {
    // A marker contains only a fixed state/deadline. Never read payload files.
    const bytes = handle.readBytesSync(65);
    return bytes.byteLength <= 64 ? new TextDecoder().decode(bytes) : null;
  } finally {
    handle.close();
  }
}

const storage: TemporaryExportStorage = {
  namespaces() {
    const root = rootDirectory();
    if (!root.exists) return [];
    // Expo58 list() materializes an unpaged array. The sweep bounds subsequent
    // metadata/deletion work, not native enumeration memory or I/O latency.
    return root
      .list()
      .filter(
        (entry) =>
          entry instanceof Directory &&
          isTemporaryExportNamespace(entry.name) &&
          sameDirectory(entry.parentDirectory.uri, root.uri),
      )
      .map((entry) => entry.name);
  },
  entries(namespace) {
    const directory = namespaceDirectory(namespace);
    if (!directory.exists) return [];
    return directory
      .list()
      .filter(
        (entry) =>
          entry instanceof File &&
          isTemporaryExportName(entry.name) &&
          sameDirectory(entry.parentDirectory.uri, directory.uri),
      )
      .map((entry) => entry.name);
  },
  inspect(namespace, name) {
    const file = exportFile(namespace, name);
    if (!file.exists) return null;
    return {
      retention: readRetention(file),
    };
  },
  isProtected: (key) => registry.isProtected(key),
  adopt(namespace, name, record) {
    const file = exportFile(namespace, name);
    if (!file.exists) return;
    const marker = retentionFile(file);
    if (!marker.exists) marker.create({ overwrite: false });
    marker.writeSync(record);
  },
  remove(namespace, name) {
    const file = exportFile(namespace, name);
    const marker = retentionFile(file);
    if (file.exists) file.delete();
    if (marker.exists) marker.delete();
  },
};

let users = 0;
let generation = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let requested = false;

function queueScan(delay: number, replace = false): void {
  if (!users) return;
  if (running) {
    requested = true;
    return;
  }
  if (timer !== null) {
    if (!replace) return;
    clearTimeout(timer);
    timer = null;
  }
  try {
    const attempt = generation;
    const scheduled = setTimeout(() => {
      if (timer !== scheduled || !users || attempt !== generation) return;
      timer = null;
      if (running) {
        requested = true;
        return;
      }
      running = (async () => {
        try {
          await sweepTemporaryExports({
            storage,
            cursor,
            now: Date.now,
            cancelled: () => !users || attempt !== generation,
            yieldControl: () =>
              new Promise<void>((resolve) => setTimeout(resolve, 0)),
          });
        } catch {
          // Cache maintenance cannot block workspace initialization or exports.
        } finally {
          running = null;
          const delay = requested ? 0 : 60_000;
          requested = false;
          if (users) queueScan(delay);
        }
      })();
    }, delay);
    timer = scheduled;
  } catch {
    // A subsequent foreground refresh can retry without changing user data.
  }
}

export function startTemporaryExportMaintenance(): TemporaryExportMaintenance {
  let closed = false;
  if (users++ === 0) generation++;
  queueScan(0, true);
  return {
    refresh() {
      if (!closed) queueScan(0, true);
    },
    close() {
      if (closed) return;
      closed = true;
      if (--users === 0) {
        generation++;
        requested = false;
        if (timer !== null) clearTimeout(timer);
        timer = null;
      }
    },
  };
}

export function withTemporaryNativeExport(
  resource: TemporaryExportResource,
  callback: () => Promise<void>,
): Promise<void> {
  return registry.use(resource, callback);
}
