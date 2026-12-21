import { describe, expect, it } from 'vitest';
import { publicCallSdp } from './whatsapp-ice';

describe('WhatsApp non-trickle SDP', () => {
  const host = 'a=candidate:1 1 udp 1 10.0.0.5 10001 typ host';
  const direct = 'a=candidate:2 1 udp 2 192.0.2.1 10002 typ srflx';
  const relay = 'a=candidate:3 1 udp 3 192.0.2.2 10003 typ relay';
  it('keeps direct and relay paths for fallback without advertising local hosts', () => {
    expect(publicCallSdp(['v=0', host, direct, relay, ''].join('\n'))).toBe(
      ['v=0', direct, relay, ''].join('\r\n'),
    );
    expect(publicCallSdp(host)).toBe('');
    expect(publicCallSdp('v=0\na=other:typ relay')).toBe('');
  });
});
