// A permission change always requires an explicit connected submission.
// Never replay it on reconnect, even when the response was interrupted.
export async function changeClientAccess(input, phoneState, owner) {
  const blocked = {
    ok: false,
    message:
      'Turn on Sync and connect to change client access. No request was sent.',
  };
  const uncertain = {
    ok: false,
    message:
      'Client access was not confirmed. Refresh the project before trying again.',
  };
  const scope = owner();
  if (!scope) return blocked;
  let sent = false;
  let timer;
  try {
    if ((await phoneState()).syncConnected !== true || owner() !== scope)
      return blocked;
    const requestId = crypto.randomUUID();
    const command = {
      ...input,
      email: input.email.trim().toLowerCase(),
      requestId,
    };
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 20000);
    sent = true;
    const response = await fetch('/api/mobile/client-access', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Workspace-Scope': scope,
      },
      body: JSON.stringify(command),
    });
    if (!response.ok) return uncertain;
    const reply = await response.json();
    if (
      owner() !== scope ||
      reply?.ok !== true ||
      typeof reply.message !== 'string' ||
      !Object.entries(command).every(([key, value]) => reply[key] === value)
    )
      return uncertain;
    return { ok: true, message: reply.message };
  } catch {
    return sent ? uncertain : blocked;
  } finally {
    clearTimeout(timer);
  }
}
