export function remaining(entry, now) {
  const issued = entry?.verified;
  const expires =
    entry?.expires === undefined ? issued + 86400000 : entry.expires;
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(issued) ||
    !Number.isSafeInteger(expires) ||
    issued <= 0 ||
    issued > now ||
    expires - issued > 604800000
  )
    return 0;
  return Math.max(0, expires - now);
}

export function watchAccess(current, lock, options = {}) {
  const { page = document, host = window } = options;
  const wall = options.wall ?? (() => Date.now());
  const ticks = options.ticks ?? (() => performance.now());
  // Wall time includes sleep. Monotonic elapsed time bounds clock corrections
  // while the runtime stays mounted, including across workspace navigation.
  let previous = ticks();
  let effective = wall();
  let timer;
  let locked = false;
  function revoke() {
    if (locked) return;
    locked = true;
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', check);
    host.removeEventListener('pageshow', check);
    host.removeEventListener('business-access-revoked', revoke);
    lock();
  }
  function check() {
    if (locked) return false;
    clearTimeout(timer);
    const tick = ticks();
    effective = Math.max(wall(), effective + (tick - previous));
    previous = tick;
    const delay = remaining(current(), Math.floor(effective));
    if (!delay) {
      revoke();
      return false;
    }
    timer = setTimeout(check, Math.min(60000, delay));
    return true;
  }
  host.addEventListener('business-access-revoked', revoke);
  page.addEventListener('visibilitychange', check);
  host.addEventListener('pageshow', check);
  return check;
}

export function showLock(root) {
  root.textContent =
    'Workspace access needs verification. Reconnect and sync this workspace. Saved drafts remain on this device.';
  const retry = document.createElement('button');
  retry.textContent = 'Refresh access';
  retry.onclick = () => location.reload();
  root.appendChild(retry);
}

// Drop obsolete snapshots before spending the memory budget on valid views.
// Map insertion order is least recently used first, with the active view last.
export function evictionKeys(pages, current, memory, now) {
  const obsolete = [];
  const valid = [];
  for (const [key, entry] of pages) {
    if (
      (entry.module === current.module && entry.version !== current.version) ||
      !remaining(entry, now)
    )
      obsolete.push(key);
    else valid.push(key);
  }
  const limit = memory >= 6 ? 8 : 5;
  return obsolete.concat(valid.slice(0, Math.max(0, valid.length - limit)));
}

// Never adopt a cached destination without a fresh native response.
// Only a normal navigation from the still-mounted route can wait longer.
export function canHoldNavigation(navigation, target, now) {
  return Boolean(
    !navigation.resume &&
      !navigation.review &&
      !navigation.pop &&
      navigation.active === navigation.currentUrl &&
      target?.version &&
      remaining(target, now),
  );
}

export function matchesNavigationReply(waiting, reply, strict = false) {
  return Boolean(
    waiting &&
      reply &&
      waiting.url === reply.url &&
      ((!strict && reply.requestId === undefined) ||
        waiting.requestId === reply.requestId),
  );
}
