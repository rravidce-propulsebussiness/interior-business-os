type AudioMediaDevices = Pick<MediaDevices, 'getUserMedia'>;

function browserErrorName(error: unknown) {
  return error && typeof error === 'object' && 'name' in error
    ? String((error as { name?: unknown }).name ?? '')
    : '';
}

export function whatsappMicrophoneError(error: unknown) {
  const name = browserErrorName(error);
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Microphone access is blocked. Open this site’s permissions in Chrome, allow Microphone, then try the call again.';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError')
    return 'No microphone was found. On Android, enable microphone access for Chrome and this site, close other calling apps, then reload Business OS.';
  if (name === 'NotReadableError' || name === 'TrackStartError')
    return 'The microphone is busy or unavailable. End other calls or recording apps, then try again.';
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError')
    return 'This microphone does not support the requested audio settings. Business OS retried with standard audio, but the device still could not start.';
  if (name === 'AbortError')
    return 'Microphone startup was interrupted. Reload Business OS and try again.';
  return error instanceof Error
    ? error.message
    : 'The microphone could not be started.';
}

/**
 * Request audio while the user's tap is still active. Some mobile browsers are
 * less reliable when a network request happens before getUserMedia. The second
 * attempt removes optional processing constraints for older Android devices.
 */
export async function requestWhatsAppMicrophone(
  mediaDevices: AudioMediaDevices,
) {
  try {
    return await mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  } catch (firstError) {
    const name = browserErrorName(firstError);
    if (
      name !== 'NotFoundError' &&
      name !== 'DevicesNotFoundError' &&
      name !== 'OverconstrainedError' &&
      name !== 'ConstraintNotSatisfiedError'
    )
      throw new Error(whatsappMicrophoneError(firstError), {
        cause: firstError,
      });
    try {
      return await mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (fallbackError) {
      throw new Error(whatsappMicrophoneError(fallbackError), {
        cause: fallbackError,
      });
    }
  }
}
