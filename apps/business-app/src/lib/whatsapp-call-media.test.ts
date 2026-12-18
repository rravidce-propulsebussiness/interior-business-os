import { describe, expect, it, vi } from 'vitest';
import {
  requestWhatsAppMicrophone,
  whatsappMicrophoneError,
} from './whatsapp-call-media';

function namedError(name: string, message = name) {
  return Object.assign(new Error(message), { name });
}

describe('WhatsApp microphone startup', () => {
  it('explains blocked microphone permission', () => {
    expect(whatsappMicrophoneError(namedError('NotAllowedError'))).toContain(
      'allow Microphone',
    );
  });

  it('explains a missing Android microphone', () => {
    expect(whatsappMicrophoneError(namedError('NotFoundError'))).toContain(
      'enable microphone access for Chrome',
    );
  });

  it('requests processed audio first', async () => {
    const stream = {} as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    await expect(requestWhatsAppMicrophone({ getUserMedia })).resolves.toBe(
      stream,
    );
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  });

  it('falls back to standard audio for mobile device mismatches', async () => {
    const stream = {} as MediaStream;
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(namedError('NotFoundError'))
      .mockResolvedValueOnce(stream);
    await expect(requestWhatsAppMicrophone({ getUserMedia })).resolves.toBe(
      stream,
    );
    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: true,
      video: false,
    });
  });
});
