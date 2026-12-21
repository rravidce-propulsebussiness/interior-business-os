export type VoiceFeatures = {
  record: boolean;
  assist: boolean;
  cloud: boolean;
};
export function voiceFeatures(
  org: string,
  line: string,
  env: Readonly<Record<string, string | undefined>>,
): VoiceFeatures {
  const scoped =
    !!org &&
    !!line &&
    org === env.BUSINESS_VOICE_ORG_ID &&
    line === env.BUSINESS_VOICE_LINE_ID;
  return {
    record: scoped && env.BUSINESS_RECORDING_ENABLED === 'true',
    assist:
      scoped && env.BUSINESS_AI_ENABLED === 'true' && !!env.OPENAI_API_KEY,
    cloud:
      scoped &&
      env.BUSINESS_AI_ENABLED === 'true' &&
      env.EXOTEL_FLOW_APPROVED === 'true' &&
      !!env.EXOTEL_KEY &&
      !!env.EXOTEL_TOKEN &&
      /^[\w-]+$/.test(env.EXOTEL_SID ?? '') &&
      /^\d+$/.test(env.EXOTEL_FLOW_ID ?? '') &&
      /^\+?\d{8,15}$/.test(env.EXOTEL_PHONE ?? ''),
  };
}
export const maxVoiceBytes = 16 * 1024 * 1024;
export function voiceType(bytes: Uint8Array) {
  const head = String.fromCharCode(...bytes.slice(0, 12));
  if (head.startsWith('RIFF') && head.endsWith('WAVE')) return 'audio/wav';
  if (head.startsWith('OggS')) return 'audio/ogg';
  if (head.slice(4, 8) === 'ftyp') return 'audio/mp4';
  if (
    head.startsWith('ID3') ||
    (bytes[0] === 255 && ((bytes[1] ?? 0) & 224) === 224)
  )
    return 'audio/mpeg';
  if (head.startsWith('\x1a\x45\xdf\xa3')) return 'audio/webm';
  return null;
}
export function voiceSession(mode: 'assist' | 'agent') {
  return {
    type: 'realtime',
    model: 'gpt-realtime-2.1',
    output_modalities: [mode === 'assist' ? 'text' : 'audio'],
    instructions:
      (mode === 'assist'
        ? 'Give the human sales agent one brief suggested next question, privately, after each customer turn.'
        : 'Identify yourself as the AI assistant immediately. Ask one question at a time. If asked for a person say you will let the team member take over and invoke handoff.') +
      ' Qualify a construction or interiors enquiry by location, project type, plot or built area, floors and preferred callback time. Use the customer’s language. Never promise a price, timeline, booking or discount. Never request payment details, secrets or verification codes.',
    ...(mode === 'agent'
      ? {
          tools: [
            {
              type: 'function',
              name: 'handoff',
              description: 'Return the call to its human agent.',
              parameters: { type: 'object', properties: {} },
            },
          ],
        }
      : {}),
  };
}
