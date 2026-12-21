// WhatsApp takes a single, non-trickle SDP. A callback can arrive before
// localDescription is updated. Only send candidates actually present in SDP.
export function publicCallSdp(raw: string) {
  const lines = raw.split(/\r?\n/);
  let usable = false;
  const safe = lines.filter((line) => {
    if (!line.startsWith('a=candidate:')) return true;
    if (!/\btyp (relay|srflx)(?:\s|$)/i.test(line)) return false;
    usable = true;
    return true;
  });
  return usable ? safe.join('\r\n') : '';
}

export function gatherCallSdp(
  peer: RTCPeerConnection,
  current: () => boolean,
  budget: number,
) {
  return new Promise<string>((resolve) => {
    const start = Date.now();
    let directAt: number | undefined;
    let completedAt: number | undefined;
    let timer: number;
    let finished = false;
    function finish(sdp: string) {
      finished = true;
      window.clearTimeout(timer);
      peer.removeEventListener('icecandidate', check);
      peer.removeEventListener('icegatheringstatechange', check);
      resolve(sdp);
    }
    function check() {
      if (finished) return;
      if (!current() || peer.connectionState === 'closed') return finish('');
      const now = Date.now();
      const sdp = publicCallSdp(peer.localDescription?.sdp ?? '');
      if (sdp) directAt ??= now;
      if (peer.iceGatheringState === 'complete') completedAt ??= now;
      if (
        now - start >= budget ||
        (completedAt !== undefined && (sdp || now - completedAt >= 150)) ||
        (sdp &&
          (/\btyp relay\b/i.test(sdp) ||
            (directAt !== undefined && now - directAt >= 1800)))
      )
        return finish(sdp);
      window.clearTimeout(timer);
      timer = window.setTimeout(check, 100);
    }
    peer.addEventListener('icecandidate', check);
    peer.addEventListener('icegatheringstatechange', check);
    check();
  });
}
