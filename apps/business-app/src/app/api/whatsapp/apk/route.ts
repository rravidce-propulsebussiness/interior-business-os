import { createHash, randomBytes } from 'node:crypto';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { APK_CHUNK, APK_LIMIT, APK_TYPE, apkName } from '@/lib/whatsapp-apk';
import {
  getConnection,
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const dynamic = 'force-dynamic';

const day = 24 * 60 * 60 * 1000;
const prefix = 'whatsapp-apk-shares';
const tokenFormat = /^(\d{13})-[a-f0-9]{48}$/;
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const headers = {
  ...privateHeaders,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};
const fail = (message: string, status: number) =>
  Response.json({ message }, { status, headers });
const invalid = () => fail('Choose a valid Android APK file.', 400);
const missing = () => fail('This APK link is invalid or has expired.', 404);

function storage() {
  return createOwnerProvisioningDatabase().storage.from('business-chat-files');
}
type Store = ReturnType<typeof storage>;
type Metadata = { name: string; size: number; binding: string };

// Only the sender and the resulting message receive the random capability.
// Never use a client-provided filename, user ID or raw download token as a storage path.
function directory(token: string) {
  const stamp = tokenFormat.exec(token)?.[1];
  if (!stamp || Date.now() < Number(stamp) || Date.now() >= Number(stamp) + day)
    return '';
  return prefix + '/' + stamp + '-' + digest(token);
}

async function read(store: Store, path: string) {
  const { data, error } = await store.download(path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}

async function metadata(store: Store, path: string) {
  const bytes = await read(store, path);
  if (!bytes) return null;
  const info = JSON.parse(bytes.toString()) as Metadata;
  return typeof info.name === 'string' &&
    info.name &&
    apkName(info.name) === info.name &&
    Number.isSafeInteger(info.size) &&
    info.size > 0 &&
    info.size <= APK_LIMIT
    ? info
    : null;
}

async function put(store: Store, path: string, data: Buffer) {
  const result = await store.upload(path, data, {
    contentType: 'application/octet-stream',
    upsert: false,
    cacheControl: '0',
  });
  if (result.error) throw new Error('APK_STORAGE_FAILED');
}

// Expiry is enforced even when there are no new uploads. Reclaim both
// completed shares and abandoned uploads on subsequent sends, in small batches.
async function cleanExpired(store: Store) {
  const folders = await store.list(prefix, {
    limit: 5,
    sortBy: { column: 'name', order: 'asc' },
  });
  for (const row of folders.data ?? []) {
    if (
      !/^\d{13}-[a-f0-9]{64}$/.test(row.name) ||
      Number(row.name.slice(0, 13)) + day > Date.now()
    )
      continue;
    const root = prefix + '/' + row.name;
    const files = await store.list(root);
    const paths = (files.data ?? [])
      .filter((f) => /^(?:\d{1,2}|pending|ready)$/.test(f.name))
      .map((f) => root + '/' + f.name);
    if (paths.length) await store.remove(paths);
  }
}

// Inspect the ZIP directory without extracting or executing any app code.
// The final ZIP entries can straddle the boundary of two uploaded parts.
async function hasManifest(
  store: Store,
  root: string,
  index: number,
  last: Buffer,
  size: number,
) {
  let tail = last;
  let previous = index - 1;
  async function extend() {
    const bytes = await read(store, root + '/' + previous--);
    if (!bytes || bytes.length !== APK_CHUNK) return false;
    tail = Buffer.concat([bytes, tail]);
    return true;
  }
  if (tail.length < 65557 && previous >= 0 && !(await extend())) return false;
  const end = tail.lastIndexOf(Buffer.from([80, 75, 5, 6]));
  if (
    end < 0 ||
    end + 22 > tail.length ||
    end + 22 + tail.readUInt16LE(end + 20) !== tail.length
  )
    return false;
  const offset = tail.readUInt32LE(end + 16);
  const length = tail.readUInt32LE(end + 12);
  if (
    !length ||
    length > APK_CHUNK ||
    offset + length !== size - tail.length + end
  )
    return false;
  if (offset < size - tail.length && (previous < 0 || !(await extend())))
    return false;
  let at = offset - (size - tail.length);
  const stop = at + length;
  while (at + 46 <= stop && tail.readUInt32LE(at) === 0x02014b50) {
    const nameLength = tail.readUInt16LE(at + 28);
    if (at + 46 + nameLength > stop) return false;
    if (
      tail.toString('utf8', at + 46, at + 46 + nameLength) ===
      'AndroidManifest.xml'
    )
      return true;
    at +=
      46 + nameLength + tail.readUInt16LE(at + 30) + tail.readUInt16LE(at + 32);
  }
  return false;
}

export async function POST(request: Request) {
  if (!validSameOrigin(request))
    return fail('Request origin was not accepted.', 403);
  const bytes = Number(request.headers.get('content-length'));
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > APK_CHUNK + 65536)
    return fail('Invalid upload size.', 413);
  try {
    const form = await request.formData();
    const line = String(form.get('connectionId') ?? '');
    const to = String(form.get('to') ?? '');
    const name = apkName(String(form.get('name') ?? ''));
    const size = Number(form.get('size'));
    const index = Number(form.get('index'));
    const part = form.get('part');
    const first = index === 0;
    if (
      !/^[0-9a-f-]{36}$/i.test(line) ||
      !/^\+[1-9]\d{7,14}$/.test(to) ||
      !name ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size > APK_LIMIT ||
      !form.has('index') ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index * APK_CHUNK >= size ||
      !(part instanceof File) ||
      part.size !== Math.min(APK_CHUNK, size - index * APK_CHUNK)
    )
      return invalid();
    const { organizationId, userId, client } = await whatsappContext(
      'automation.manage',
      line,
    );
    const token = first
      ? Date.now() + '-' + randomBytes(24).toString('hex')
      : String(form.get('upload') ?? '');
    const root = directory(token);
    if (!root) return missing();
    const last = (index + 1) * APK_CHUNK >= size;
    const info = {
      name,
      size,
      binding: digest(
        JSON.stringify([userId, organizationId, line, to, name, size]),
      ),
    };
    const store = storage();
    if (!first) {
      const pending = await metadata(store, root + '/pending');
      if (!pending || pending.binding !== info.binding)
        return fail(
          'This upload belongs to a different chat or has expired.',
          403,
        );
    }
    if (first || last) {
      const connection = await getConnection(organizationId, line);
      const allowed = await client.rpc('whatsapp_window_open', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_wa_id: to.slice(1),
      });
      if (allowed.error || !allowed.data)
        return fail(
          'Send a link within 24 hours of the customer’s last message.',
          400,
        );
    }
    const data = Buffer.from(await part.arrayBuffer());
    if (first) {
      if (data.length < 4 || data.readUInt32LE(0) !== 0x04034b50)
        return invalid();
      await cleanExpired(store).catch(() => undefined);
    }
    if (last && !(await hasManifest(store, root, index, data, size)))
      return invalid();
    if (first && !last)
      await put(store, root + '/pending', Buffer.from(JSON.stringify(info)));
    await put(store, root + '/' + index, data);
    if (last) {
      const all = await store.list(root);
      const parts = new Map(
        (all.data ?? []).map((item) => [
          item.name,
          Number(item.metadata?.size),
        ]),
      );
      for (let i = 0; i <= index; i++) {
        if (parts.get(String(i)) !== Math.min(APK_CHUNK, size - i * APK_CHUNK))
          return fail('The upload is incomplete. Try again.', 409);
      }
      await put(store, root + '/ready', Buffer.from(JSON.stringify(info)));
    }
    return Response.json({ upload: token, ready: last }, { headers });
  } catch (error) {
    const failure = whatsappFailure(error);
    if (failure.status === 401 || failure.status === 403)
      return Response.json(failure.body, { status: failure.status, headers });
    return fail(
      'Could not prepare the app link. Your draft is still here.',
      503,
    );
  }
}

export async function GET(request: Request) {
  const root = directory(
    new URL(request.url).searchParams.get('download') ?? '',
  );
  if (!root) return missing();
  try {
    const store = storage();
    const info = await metadata(store, root + '/ready');
    if (!info) return missing();
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const data = await read(store, root + '/' + offset / APK_CHUNK);
        if (!data || data.length !== Math.min(APK_CHUNK, info.size - offset)) {
          controller.error(new Error('APK download interrupted'));
          return;
        }
        controller.enqueue(data);
        offset += data.length;
        if (offset === info.size) controller.close();
      },
    });
    return new Response(body, {
      headers: {
        ...headers,
        'Content-Type': APK_TYPE,
        'Content-Length': String(info.size),
        'Content-Disposition': 'attachment; filename="' + info.name + '"',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch {
    return missing();
  }
}
