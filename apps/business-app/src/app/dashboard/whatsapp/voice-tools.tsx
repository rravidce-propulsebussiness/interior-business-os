'use client';
import { useState, useEffect, useRef } from 'react';
import { SalesPhoneSettings } from './sales-phone';
import { maxVoiceBytes, type VoiceFeatures } from '@/lib/whatsapp-voice';

const endpoint = (line: string) =>
  '/api/whatsapp/voice?line=' + encodeURIComponent(line);
function useFeatures(line: string, call = '') {
  const [features, setFeatures] = useState<
    (VoiceFeatures & { autoStart?: boolean }) | null
  >(null);
  useEffect(() => {
    const request = new AbortController();
    async function read() {
      try {
        const response = await fetch(
          endpoint(line) +
            (call ? '&notice=quality-v1&call=' + encodeURIComponent(call) : ''),
          { cache: 'no-store', signal: request.signal },
        );
        if (!response.ok) throw new Error();
        const next = await response.json();
        if (!request.signal.aborted) setFeatures(next);
      } catch {
        if (call && !request.signal.aborted)
          setFeatures({ record: false, assist: false, cloud: false });
      }
    }
    void read();
    const timer = call
      ? window.setInterval(() => void read(), 15000)
      : undefined;
    return () => {
      request.abort();
      window.clearInterval(timer);
    };
  }, [line, call]);
  return { features, setFeatures };
}
async function upload(
  line: string,
  blob: Blob,
  source: 'sim' | 'whatsapp',
  reference: string,
) {
  if (!blob.size || blob.size > maxVoiceBytes)
    throw new Error('Recording must be between 1 byte and 16 MB.');
  const res = await fetch(endpoint(line), {
    method: 'POST',
    headers: {
      'Content-Type': blob.type || 'audio/mpeg',
      ...(source === 'whatsapp'
        ? { 'X-Recording-Notice': 'quality-v1' }
        : { 'X-Recording-Consent': 'confirmed' }),
      'X-Voice-Source': source,
      [source === 'sim' ? 'X-Voice-Number' : 'X-Voice-Call']: reference,
    },
    body: blob,
  });
  if (!res.ok) throw new Error('Recording could not be saved.');
}
type Recording = { name: string; created: string };
export function VoicePreferences({ line }: { line: string }) {
  const { features, setFeatures } = useFeatures(line);
  async function toggle() {
    if (!features || busy) return;
    setBusy(true);
    try {
      const res = await fetch(endpoint(line), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !features.record }),
      });
      if (!res.ok || (await res.json()).record !== !features.record)
        throw new Error();
      setFeatures({ ...features, record: !features.record });
      setMessage('Recording preference saved.');
    } catch {
      setMessage('Could not save the recording preference.');
    } finally {
      setBusy(false);
    }
  }
  const [number, setNumber] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Recording[] | null>(null);
  async function list() {
    try {
      const res = await fetch(endpoint(line) + '&list=1', {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error();
      setItems(await res.json());
    } catch {
      setMessage('Could not load recordings.');
    }
  }
  async function submit(follow: boolean) {
    const phone = number.replace(/\D/g, '');
    if (!/^[1-9]\d{7,14}$/.test(phone))
      return setMessage('Include the country code.');
    if (
      !window.confirm(
        follow
          ? 'Place one AI call to +' +
              phone +
              '? Confirm the customer specifically requested this AI callback. Provider charges apply.'
          : 'Confirm everyone on this call agreed to recording and private storage in Business OS.',
      )
    )
      return;
    setBusy(true);
    try {
      if (follow) {
        const res = await fetch(endpoint(line), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'followup', phone, consent: true }),
        });
        if (!res.ok) throw new Error();
        setMessage('Follow-up requested.');
      } else if (file) {
        await upload(line, file, 'sim', phone);
        setMessage('Recording saved.');
        setFile(null);
        await list();
      }
      setNumber('');
    } catch {
      setMessage(
        follow
          ? 'Call not confirmed. Check the provider log before retrying.'
          : 'Could not save this file. Check the audio format and size.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="wa-pref wa-voice-prefs">
      <h4>Sales call recording</h4>
      <label className="wa-record-switch">
        <strong>
          {features
            ? features.record
              ? 'Automatic recording on'
              : 'Automatic recording off'
            : 'Checking recording…'}
        </strong>
        <input
          aria-label="Automatic recording for this number"
          type="checkbox"
          role="switch"
          checked={features?.record === true}
          disabled={busy || !features}
          onChange={() => void toggle()}
        />
      </label>
      {message && <p role="status">{message}</p>}
      <p>
        Applies to this number. Customers hear a recording notice before audio
        is saved.
      </p>
      <details>
        <summary>AI calls and recordings</summary>
        <p>
          This switch also controls new sales calls on a linked Exotel line with
          its incoming flow configured. Review cloud recordings in Exotel.
        </p>
        <p>
          All incoming and outgoing WhatsApp calls on this number will play
          “This call will be recorded for quality and training.” Recording
          starts after the notice on web and Android 1.0.29 or newer. Staff can
          stop it if someone objects. Obtain any required permissions before
          enabling.
        </p>
        <h4>WhatsApp Web</h4>
        <p>
          {features?.assist
            ? 'During a call, choose private suggestions or let the AI speak. Take over at any time.'
            : 'Connect a voice AI service to enable live suggestions and answered-call assistance.'}
        </p>
        <p>
          {features?.record
            ? 'Owners and platform developers can review saved audio.'
            : 'Recording is off for this number.'}
        </p>
        <h4>Business phone</h4>
        <SalesPhoneSettings key={line} line={line} />
        <p>
          {features?.cloud
            ? 'The configured Exotel flow handles AI follow-ups, consent and human transfer. Check incoming routing and recordings in Exotel.'
            : 'AI callbacks require a separately configured AI flow.'}
        </p>
        {(features?.cloud || features?.record) && (
          <label>
            Customer number
            <input
              type="tel"
              placeholder="+91…"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </label>
        )}
        {features?.cloud && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit(true)}
          >
            Start AI follow-up
          </button>
        )}
        <h4>Direct SIM calls</h4>
        <p>
          Use your phone’s dialer where recording is supported. Import a
          recording only with everyone’s consent.
        </p>
        {features?.record && (
          <>
            <input
              aria-label="Phone recording"
              type="file"
              accept="audio/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              disabled={busy || !file}
              onClick={() => void submit(false)}
            >
              Import recording
            </button>
          </>
        )}
        <>
          <button type="button" onClick={() => void list()}>
            Recent recordings
          </button>
          {items?.length === 0 && <p>No recordings yet.</p>}
          {items?.map((item) => (
            <div key={item.name}>
              <small>
                {item.name.startsWith('sim-') ? 'SIM' : 'WhatsApp'} · …
                {item.name.split('-')[1]} ·{' '}
                {new Date(item.created).toLocaleString()}
              </small>
              <audio
                preload="none"
                controls
                src={endpoint(line) + '&file=' + encodeURIComponent(item.name)}
              />
            </div>
          ))}
        </>
      </details>
    </section>
  );
}

type Media = {
  mic: MediaStream | null;
  remote: MediaStream | null;
  peer: RTCPeerConnection | null;
  call: string;
};
export function VoiceTools({
  line,
  media,
  notify,
}: {
  line: string;
  media: () => Media;
  notify: (message: string) => void;
}) {
  const { features } = useFeatures(line, media().call);
  const tried = useRef(false);
  const [stopped, setStopped] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [mode, setMode] = useState('');
  const [hint, setHint] = useState('');
  const stopRecording = useRef<(() => void) | null>(null);
  const stopAI = useRef<(() => void) | null>(null);
  const mix = useRef<{
    microphone: MediaStreamAudioSourceNode;
    context: AudioContext;
    destination: MediaStreamAudioDestinationNode;
  } | null>(null);
  const robot = useRef<MediaStream | null>(null);
  useEffect(
    () => () => {
      stopRecording.current?.();
      stopAI.current?.();
    },
    [],
  );
  async function record() {
    setStopped(false);
    const { mic, remote, call, peer } = media();
    const local = mic?.getAudioTracks()[0];
    const sender = peer?.getSenders().find((item) => item.track === local);
    if (
      !mic ||
      !remote ||
      !local ||
      !sender ||
      !call ||
      !window.MediaRecorder ||
      !window.AudioContext
    )
      return notify('Two-way recording is unavailable on this device.');
    const abort = new AbortController();
    const { signal } = abort;
    const context = new AudioContext();
    setAnnouncing(true);
    stopRecording.current = () => abort.abort();
    const timeout = window.setTimeout(() => abort.abort(), 12000);
    try {
      const res = await fetch('/call-audio/quality-v1.txt', { signal });
      if (!res.ok) throw new Error();
      const pcm = atob(await res.text());
      if (pcm.length !== 28400 || signal.aborted) throw new Error();
      const audio = context.createBuffer(1, pcm.length, 8000);
      const output = audio.getChannelData(0);
      for (let i = 0; i < pcm.length; i++)
        output[i] = ((pcm.charCodeAt(i) ^ 128) - 128) / 128;
      const notice = context.createBufferSource();
      notice.buffer = audio;
      const outgoing = context.createMediaStreamDestination();
      notice.connect(outgoing);
      notice.connect(context.destination);
      const track = outgoing.stream.getAudioTracks()[0];
      if (!track || context.state !== 'running') throw new Error();
      try {
        await sender.replaceTrack(track);
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) return reject();
          signal.addEventListener(
            'abort',
            () => {
              notice.stop();
              reject();
            },
            { once: true },
          );
          notice.onended = () => resolve();
          notice.start();
        });
      } finally {
        try {
          await sender.replaceTrack(local);
        } finally {
          track.stop();
        }
      }
      if (
        signal.aborted ||
        media().call !== call ||
        local.readyState !== 'live'
      )
        throw new Error();
      window.clearTimeout(timeout);
      setAnnouncing(false);
      const destination = context.createMediaStreamDestination();
      const microphone = context.createMediaStreamSource(mic);
      if (!robot.current) microphone.connect(destination);
      for (const stream of [remote, robot.current])
        if (stream)
          context.createMediaStreamSource(stream).connect(destination);
      // Store independently playable parts so a long call never reaches the
      // request size limit. A new part does not replay the opening notice.
      let active: MediaRecorder | null = null;
      const startPart = () => {
        const recorder = new MediaRecorder(destination.stream, {
          audioBitsPerSecond: 48000,
        });
        const chunks: Blob[] = [];
        let length = 0;
        recorder.ondataavailable = (e) => {
          chunks.push(e.data);
          length += e.data.size;
          if (
            active === recorder &&
            recorder.state === 'recording' &&
            length >= maxVoiceBytes / 8
          ) {
            recorder.stop();
            try {
              startPart();
            } catch {
              stopRecording.current?.();
              notify('Recording stopped. Check your microphone.');
            }
          }
        };
        recorder.onstop = () => {
          if (!length) return;
          void upload(
            line,
            new Blob(chunks, { type: recorder.mimeType }),
            'whatsapp',
            call,
          )
            .then(() => {
              if (!active) notify('Recording saved.');
            })
            .catch(() =>
              notify('Recording upload failed. This part was not saved.'),
            );
        };
        recorder.start(4000);
        active = recorder;
      };
      startPart();
      mix.current = { context, destination, microphone };
      setRecording(true);
      stopRecording.current = () => {
        stopRecording.current = null;
        mix.current = null;
        const last = active;
        active = null;
        if (last && last.state !== 'inactive') last.stop();
        void context.close();
        setRecording(false);
        setStopped(true);
      };
    } catch {
      window.clearTimeout(timeout);
      stopRecording.current = null;
      setAnnouncing(false);
      void context.close();
      setStopped(true);
      notify('Recording did not start. Check the call audio.');
    }
  }
  useEffect(() => {
    if (features && (!features.record || !features.autoStart))
      stopRecording.current?.();
    if (
      !features?.record ||
      !features.autoStart ||
      tried.current ||
      stopRecording.current
    )
      return;
    const attempt = () => {
      const current = media();
      if (
        !current.mic ||
        !current.remote ||
        !current.call ||
        !current.peer ||
        tried.current ||
        stopAI.current
      )
        return;
      tried.current = true;
      void record();
    };
    const initial = window.setTimeout(attempt, 0);
    const timer = window.setInterval(attempt, 500);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  });
  async function startAI(kind: 'agent' | 'assist') {
    if (announcing) return;
    const { remote, call, peer, mic } = media();
    const track = remote?.getAudioTracks()[0],
      local = mic?.getAudioTracks()[0];
    const sender = peer
      ?.getSenders()
      .find((item) => item.track?.kind === 'audio');
    if (!remote || !track || !call || !sender || !local)
      return notify('Call audio is not ready.');
    if (
      !window.confirm(
        'Explain that OpenAI will process customer audio ' +
          (kind === 'agent'
            ? 'and speak to qualify the enquiry'
            : 'for private suggestions') +
          '. Has everyone agreed?',
      )
    )
      return;
    const ai = new RTCPeerConnection();
    const abort = new AbortController();
    const channel = ai.createDataChannel('oai-events');
    let stopped = false;
    // An SDP answer can arrive before the media path is ready. Keep the
    // employee on the call until both the output track and channel are ready.
    let output: MediaStreamTrack | undefined;
    let ready = false;
    let switched = false;
    let source: MediaStreamAudioSourceNode | undefined;
    const finish = () => {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(timeout);
      stopAI.current = null;
      abort.abort();
      source?.disconnect();
      robot.current = null;
      ai.close();
      setMode('');
      setHint('');
      if (switched) {
        if (mix.current)
          mix.current.microphone.connect(mix.current.destination);
        void sender
          .replaceTrack(local)
          .catch(() => notify('Check your microphone before speaking.'));
      }
    };
    const fail = () => {
      if (!stopped) {
        finish();
        notify('AI stopped. Please continue the call.');
      }
    };
    const timeout = window.setTimeout(fail, 18000);
    stopAI.current = finish;
    setMode(kind);
    setHint('Connecting…');
    try {
      ai.addTrack(track, remote);
      ai.onconnectionstatechange = () => {
        if (['disconnected', 'failed'].includes(ai.connectionState)) fail();
      };
      const activate = () => {
        if (!ready || stopped || switched) return;
        if (kind === 'assist') {
          window.clearTimeout(timeout);
          setHint('Listening for customer questions…');
          return;
        }
        if (!output) return;
        switched = true;
        const stream = new MediaStream([output]);
        robot.current = stream;
        if (mix.current) {
          mix.current.microphone.disconnect();
          source = mix.current.context.createMediaStreamSource(stream);
          source.connect(mix.current.destination);
        }
        void sender
          .replaceTrack(output)
          .then(() => {
            if (stopped) return;
            window.clearTimeout(timeout);
            setHint('AI speaking · Take over to resume');
            channel.send(
              JSON.stringify({
                type: 'response.create',
                response: {
                  instructions:
                    'Introduce yourself as the AI assistant, offer a human at any time, and ask what project they are planning.',
                },
              }),
            );
          })
          .catch(fail);
      };
      ai.ontrack = (e) => {
        if (stopped || kind !== 'agent') return;
        output = e.track;
        output.onended = fail;
        activate();
      };
      channel.onclose = fail;
      channel.onopen = () => {
        ready = true;
        activate();
      };
      channel.onmessage = (e) => {
        const event = JSON.parse(e.data);
        if (event.type === 'error') fail();
        if (
          event.type === 'response.function_call_arguments.done' &&
          event.name === 'handoff'
        ) {
          finish();
          notify('The customer requested you. Please take over.');
        }
        if (
          event.type === 'response.output_text.done' ||
          event.type === 'response.output_audio_transcript.done'
        )
          setHint(event.text || event.transcript);
      };
      await ai.setLocalDescription(await ai.createOffer());
      const res = await fetch(endpoint(line), {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: kind,
          call,
          consent: true,
          sdp: ai.localDescription?.sdp,
        }),
      });
      if (!res.ok) throw new Error();
      await ai.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    } catch {
      fail();
    }
  }
  async function resumeRecording() {
    const call = media().call;
    if (
      !call ||
      stopRecording.current ||
      stopAI.current ||
      !features?.autoStart
    )
      return;
    try {
      const res = await fetch(
        endpoint(line) + '&notice=quality-v1&call=' + encodeURIComponent(call),
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error();
      const current = await res.json();
      if (!current.record || !current.autoStart)
        return notify('Recording is off for this call.');
      if (call === media().call && !stopRecording.current && !stopAI.current)
        await record();
    } catch {
      notify('Could not verify recording permission.');
    }
  }
  return (
    <div className="wa-live-tools">
      {!recording &&
        !announcing &&
        (features?.record && features.autoStart && stopped ? (
          <button
            type="button"
            disabled={!!mode}
            onClick={() => void resumeRecording()}
          >
            Start recording
          </button>
        ) : (
          <span role="status">
            {!features
              ? 'Checking recording…'
              : features.record && features.autoStart
                ? 'Preparing recording…'
                : 'Recording off'}
          </span>
        ))}
      {(recording || announcing) && (
        <button type="button" onClick={() => stopRecording.current?.()}>
          {recording
            ? '🔴 Stop recording'
            : 'Playing notice · Cancel recording'}
        </button>
      )}
      {!announcing &&
        features?.assist &&
        (mode ? (
          <button type="button" onClick={() => stopAI.current?.()}>
            {mode === 'agent' ? 'Take over' : 'Stop assist'}
          </button>
        ) : (
          <>
            <button type="button" onClick={() => void startAI('assist')}>
              AI suggestions
            </button>
            <button type="button" onClick={() => void startAI('agent')}>
              Let AI speak
            </button>
          </>
        ))}
      <p role="status">{hint}</p>
    </div>
  );
}
