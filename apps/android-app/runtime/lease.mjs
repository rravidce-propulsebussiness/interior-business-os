export function remaining(entry, now) {
  const issued = entry?.verified;
  const expires = entry?.expires ?? issued + 86400000;
  if (
    !Number.isSafeInteger(issued) ||
    !Number.isSafeInteger(expires) ||
    issued <= 0 ||
    issued > now ||
    expires - issued > 604800000
  )
    return 0;
  return Math.max(0, expires - now);
}

export function watchAccess(current, lock) {
  let timer;
  let locked = false;
  function revoke() {
    if (locked) return;
    locked = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pageshow', check);
    window.removeEventListener('business-access-revoked', revoke);
    lock();
  }
  function check() {
    if (locked) return false;
    clearTimeout(timer);
    const delay = remaining(current(), Date.now());
    if (!delay) {
      revoke();
      return false;
    }
    timer = setTimeout(check, Math.min(60000, delay));
    return true;
  }
  window.addEventListener('business-access-revoked', revoke);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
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
