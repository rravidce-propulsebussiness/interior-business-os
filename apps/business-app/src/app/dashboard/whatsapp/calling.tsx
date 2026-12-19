'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  playIncomingTone,
  ringUntil,
  unlockAudio,
  soundReady,
} from './alert-audio';
import { readApiResponse } from '@/lib/whatsapp-response';
import {
  canRequestWhatsAppCallingEnable,
  isWhatsAppCallingEnabled,
} from '@/lib/whatsapp-calling-status';
import {
  canStartWhatsAppCall,
  metaCallActionAllowed,
  type MetaCallPermission,
} from '@/lib/whatsapp-calling-permission';
import { requestWhatsAppMicrophone } from '@/lib/whatsapp-call-media';
import { androidCommand, hasAndroidBridge } from '@/lib/android-bridge';

type Calling = {
  status?: string;
  call_icon_visibility?: string;
  callback_permission_status?: string;
  call_permission_mode?: string;
  sip?: {
    status?: string;
    webhook_delivery?: string;
    servers?: Array<{
      hostname?: string;
      port?: number;
      request_uri_user_params?: Record<string, string>;
    }>;
    sip_user_password?: string;
  } | null;
};
type Permission = MetaCallPermission;
type PermissionTemplate = {
  id?: string;
  name: string;
  language: string;
  status?: string;
  components?: Array<{ type?: string; text?: string }>;
};
type CallEvent = {
  id: string;
  event: string;
  direction: string;
  from: string;
  to: string;
  timestamp: number;
  session?: { sdp_type?: string; sdp?: string };
};
type QueueCall = {
  id: string;
  callId: string;
  direction: string;
  waId: string;
  signaling: 'graph' | 'sip';
  status: string;
  assignedUserId?: string | null;
  assignedName?: string;
  assignedToMe?: boolean;
  startedAt: string;
};
type CallAgent = {
  userId: string;
  name: string;
  status: 'available' | 'busy' | 'offline';
  lastSeenAt: string;
  me?: boolean;
};
type CallHistory = {
  id: string;
  callId: string;
  direction: string;
  waId: string;
  signaling: 'graph' | 'sip';
  status: string;
  agentName?: string;
  startedAt: string;
  answeredAt?: string | null;
  endedAt?: string | null;
  durationSeconds: number;
  disposition?: string;
  notes?: string;
};
const button =
  'rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-800 hover:border-[#BD5C3F] disabled:cursor-not-allowed disabled:opacity-40';
const primary =
  'rounded-xl bg-[#88352B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#6f2b23] disabled:cursor-not-allowed disabled:opacity-40';
const field =
  'w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-[#BD5C3F]';

function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'WhatsApp calling could not complete the action.';
}
async function waitForIce(peer: RTCPeerConnection) {
  const sdpHasUsableCandidate = () => {
    const sdp = peer.localDescription?.sdp ?? '';
    return sdp.includes(' typ srflx ') || sdp.includes(' typ relay ');
  };
  const error = () =>
    new Error(
      'Could not gather a usable network candidate. Check that TURN is reachable on this network.',
    );

  if (peer.iceGatheringState === 'complete') {
    if (sdpHasUsableCandidate()) return;
    throw error();
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let usableCandidateSeen = false;
    const cleanup = () => {
      window.clearTimeout(timeout);
      peer.removeEventListener('icegatheringstatechange', check);
      peer.removeEventListener('icecandidate', candidate);
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (usableCandidateSeen || sdpHasUsableCandidate()) resolve();
      else reject(error());
    };
    const timeout = window.setTimeout(finish, 15000);
    function check() {
      if (peer.iceGatheringState === 'complete') finish();
    }
    function candidate(event: RTCPeerConnectionIceEvent) {
      const type = event.candidate?.type;
      if (type === 'srflx' || type === 'relay') usableCandidateSeen = true;
      // A relay candidate is sufficient for Meta's non-trickle SDP. Do not
      // wait for blocked transports to time out on Android cellular networks.
      if (type === 'relay') finish();
    }
    peer.addEventListener('icegatheringstatechange', check);
    peer.addEventListener('icecandidate', candidate);
    check();
  });
}
function applicationServerKey(value: string) {
  const padded = `${value}${'='.repeat((4 - (value.length % 4)) % 4)}`;
  const bytes = window.atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bytes, (character) => character.charCodeAt(0))
    .buffer as ArrayBuffer;
}

function durationLabel(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(Math.floor(safe % 60)).padStart(2, '0')}`;
}

export function WhatsAppCalling({
  connectionId,
  selectedWaId,
  active,
  canManage,
  onOpen,
  onCallActivityChange,
}: {
  connectionId: string;
  selectedWaId: string;
  active: boolean;
  canManage: boolean;
  onOpen: () => void;
  onCallActivityChange: (active: boolean) => void;
}) {
  const [settings, setSettings] = useState<Calling | null>(null);
  const [settingsError, setSettingsError] = useState('');
  const [relayConfigured, setRelayConfigured] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<Permission | null>(null);
  const [permissionFor, setPermissionFor] = useState('');
  const [permissionError, setPermissionError] = useState('');
  const [permissionTemplates, setPermissionTemplates] = useState<
    PermissionTemplate[]
  >([]);
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [templateName, setTemplateName] = useState('call_permission_request');
  const [templateLanguage, setTemplateLanguage] = useState('en_US');
  const [templateBody, setTemplateBody] = useState(
    'May our team call you on WhatsApp to discuss your enquiry?',
  );
  const [queue, setQueue] = useState<QueueCall[]>([]);
  const [agents, setAgents] = useState<CallAgent[]>([]);
  const [history, setHistory] = useState<CallHistory[]>([]);
  const [historyDraft, setHistoryDraft] = useState<{
    callId: string;
    disposition: string;
    notes: string;
  } | null>(null);
  const [pushConfigured, setPushConfigured] = useState<boolean | null>(null);
  const [pushPublicKey, setPushPublicKey] = useState('');
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [sipHostname, setSipHostname] = useState('');
  const [sipPort, setSipPort] = useState('5061');
  const [sipTgrp, setSipTgrp] = useState('');
  const [sipTrunkContext, setSipTrunkContext] = useState('');
  const [sipPassword, setSipPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('idle');
  const [notice, setNotice] = useState('');
  const [incoming, setIncoming] = useState<CallEvent | null>(null);
  const [muted, setMuted] = useState(false);
  const [nativeAudio, setNativeAudio] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const nativeActiveRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const activeCallRef = useRef('');
  const appliedAnswerRef = useRef('');
  const dismissedCallsRef = useRef(new Set<string>());
  const queueRef = useRef<QueueCall[]>([]);

  const closeMedia = useCallback(() => {
    peerRef.current?.close();
    peerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    remoteStreamRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
    activeCallRef.current = '';
    appliedAnswerRef.current = '';
    setPhase('idle');
    setMuted(false);
    onCallActivityChange(false);
  }, [onCallActivityChange]);

  useEffect(() => {
    // When leaving WhatsApp, request termination before releasing local audio.
    // keepalive is best-effort during tab closure; customers can also hang up.
    const peer = peerRef;
    const stream = streamRef;
    const callId = activeCallRef;
    const terminateOnExit = () => {
      const id = callId.current;
      if (!id) return;
      callId.current = '';
      try {
        void fetch('/api/whatsapp/calling', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'terminate',
            connectionId,
            callId: id,
          }),
          keepalive: true,
          credentials: 'same-origin',
        }).catch(() => undefined);
      } catch {
        // The peer is closed even if the network is no longer available.
      }
    };
    window.addEventListener('pagehide', terminateOnExit);
    return () => {
      window.removeEventListener('pagehide', terminateOnExit);
      terminateOnExit();
      peer.current?.close();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, [connectionId]);

  const get = useCallback(
    async (action: string, waId?: string) => {
      const params = new URLSearchParams({ connectionId, action });
      if (waId) params.set('waId', waId);
      const response = await fetch(`/api/whatsapp/calling?${params}`, {
        cache: 'no-store',
      });
      const result = (await readApiResponse(response)) as Record<
        string,
        unknown
      >;
      if (!response.ok)
        throw new Error(String(result.message ?? 'Meta calling check failed.'));
      return result;
    },
    [connectionId],
  );

  const post = useCallback(
    async (payload: Record<string, unknown>) => {
      const response = await fetch('/api/whatsapp/calling', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, connectionId }),
      });
      const result = (await readApiResponse(response)) as Record<
        string,
        unknown
      >;
      if (!response.ok)
        throw new Error(
          String(result.message ?? 'Meta rejected the calling request.'),
        );
      return result;
    },
    [connectionId],
  );

  const refreshSettings = useCallback(async () => {
    if (!connectionId || !canManage) return null;
    let next: Calling | null = null;
    try {
      const result = await get('settings');
      next = (result.calling as Calling | null) ?? { status: 'NOT_CONFIGURED' };
      setSettings(next);
      setSettingsError('');
    } catch (error) {
      setSettings(null);
      setSettingsError(errorText(error));
    }
    try {
      const ice = await get('ice');
      setRelayConfigured(ice.relayConfigured === true);
    } catch {
      setRelayConfigured(false);
    }
    return next;
  }, [connectionId, canManage, get]);

  const refreshPermission = useCallback(async () => {
    if (!connectionId || !canManage || !selectedWaId) return;
    try {
      const result = await get('permissions', selectedWaId);
      setPermission((result.permission as Permission | null) ?? null);
      setPermissionFor(selectedWaId);
      setPermissionError('');
    } catch (error) {
      setPermissionError(errorText(error));
      setPermission(null);
      setPermissionFor('');
    }
  }, [connectionId, canManage, selectedWaId, get]);

  const refreshQueue = useCallback(async () => {
    if (!connectionId || !canManage) return;
    const result = await get('queue');
    const nextQueue = (result.calls as QueueCall[] | undefined) ?? [];
    queueRef.current = nextQueue;
    setQueue(nextQueue);
    setAgents((result.agents as CallAgent[] | undefined) ?? []);
  }, [connectionId, canManage, get]);

  const refreshHistory = useCallback(async () => {
    if (!connectionId || !canManage) return;
    const result = await get('history');
    setHistory((result.rows as CallHistory[] | undefined) ?? []);
  }, [connectionId, canManage, get]);

  const refreshTemplates = useCallback(async () => {
    if (!connectionId || !canManage) return;
    const result = await get('permission_templates');
    const templates =
      (result.templates as PermissionTemplate[] | undefined) ?? [];
    setPermissionTemplates(templates);
    setSelectedTemplate((current) =>
      current &&
      templates.some(
        (template) => `${template.name}|${template.language}` === current,
      )
        ? current
        : templates[0]
          ? `${templates[0].name}|${templates[0].language}`
          : '',
    );
  }, [connectionId, canManage, get]);

  const refreshPush = useCallback(async () => {
    if (!canManage) return;
    if (hasAndroidBridge()) {
      const result = await androidCommand('notification_status');
      const server = await fetch('/api/whatsapp/calling/android-push', {
        cache: 'no-store',
      });
      if (!server.ok)
        throw new Error('Could not check Android alert settings.');
      const config = await server.json();
      setPushConfigured(
        result.configured === true && config.configured === true,
      );
      setPushSubscribed(
        config.configured === true && result.subscribed === true,
      );
      return;
    }
    const response = await fetch('/api/whatsapp/calling/push', {
      cache: 'no-store',
    });
    const result = (await readApiResponse(response)) as {
      configured?: boolean;
      publicKey?: string;
      message?: string;
    };
    if (!response.ok)
      throw new Error(result.message ?? 'Could not check call alerts.');
    setPushConfigured(result.configured === true);
    setPushPublicKey(result.publicKey ?? '');
    if (
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !('Notification' in window)
    ) {
      setNotice('This browser does not support background notifications.');
      setPushSubscribed(false);
      return;
    }
    const registration = await navigator.serviceWorker.getRegistration(
      '/whatsapp-call-sw.js',
    );
    const subscription = await registration?.pushManager.getSubscription();
    if (
      subscription &&
      Notification.permission === 'granted' &&
      result.configured === true &&
      connectionId
    ) {
      const synced = await fetch('/api/whatsapp/calling/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'subscribe',
          connectionId,
          subscription: subscription.toJSON(),
        }),
      });
      setPushSubscribed(synced.ok);
      return;
    }
    setPushSubscribed(false);
  }, [canManage, connectionId]);

  useEffect(() => {
    const handle = window.requestAnimationFrame(() => void refreshSettings());
    return () => window.cancelAnimationFrame(handle);
  }, [refreshSettings]);
  useEffect(() => {
    const handle = window.requestAnimationFrame(() => {
      setPermission(null);
      setPermissionFor('');
      setPermissionError('');
      if (active && selectedWaId && isWhatsAppCallingEnabled(settings?.status))
        void refreshPermission();
    });
    return () => window.cancelAnimationFrame(handle);
  }, [active, selectedWaId, refreshPermission, settings?.status]);

  useEffect(() => {
    if (!connectionId || !canManage) return;
    const refresh = () =>
      void refreshPush().catch((error) => {
        setPushSubscribed(false);
        setPushConfigured(null);
        setNotice(errorText(error));
      });
    const first = window.setTimeout(refresh, 0);
    window.addEventListener('focus', refresh);
    window.addEventListener('android-alerts-ready', refresh);
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('android-alerts-ready', refresh);
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, [connectionId, canManage, refreshPush]);

  const [soundBlocked, setSoundBlocked] = useState(false);
  const ringingId = incoming?.id;
  const ringingAt = incoming?.timestamp;
  useEffect(() => {
    if (!ringingId || !ringingAt || phase !== 'idle') return;
    unlockAudio();
    const native = hasAndroidBridge();
    const stop = ringUntil(ringingAt * 1000 + 60000, () => {
      if (native) {
        if (!document.hidden)
          void androidCommand('ring_start', { callId: ringingId }).catch(() =>
            playIncomingTone(true),
          );
      } else {
        setSoundBlocked(!soundReady());
        playIncomingTone(true);
      }
    });
    return () => {
      stop();
      if (native) void androidCommand('ring_stop').catch(() => undefined);
    };
  }, [ringingId, ringingAt, phase]);

  useEffect(() => {
    if (!active || !connectionId || !canManage) return;
    const refresh = () => {
      void refreshQueue().catch(() => undefined);
      void refreshHistory().catch(() => undefined);
    };
    const first = window.setTimeout(() => {
      refresh();
      void refreshTemplates().catch(() => undefined);
    }, 0);
    const handle = window.setInterval(refresh, 5000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(handle);
    };
  }, [
    active,
    connectionId,
    canManage,
    refreshHistory,
    refreshQueue,
    refreshTemplates,
  ]);

  useEffect(() => {
    if (!connectionId || !canManage) return;
    if (hasAndroidBridge()) return; // Native service owns active-call presence.
    const heartbeat = (status: 'available' | 'busy' | 'offline') =>
      post({ action: 'heartbeat', status }).catch(() => undefined);
    const report = () =>
      void heartbeat(activeCallRef.current ? 'busy' : 'available');
    const first = window.setTimeout(report, 0);
    const handle = window.setInterval(report, 20_000);
    const offline = () => {
      try {
        void fetch('/api/whatsapp/calling', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'heartbeat',
            connectionId,
            status: 'offline',
          }),
          credentials: 'same-origin',
          keepalive: true,
        });
      } catch {
        // Presence expires automatically if the browser has already closed.
      }
    };
    window.addEventListener('pagehide', offline);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(handle);
      window.removeEventListener('pagehide', offline);
      offline();
    };
  }, [connectionId, canManage, post]);

  useEffect(() => {
    if (!connectionId || !canManage || !hasAndroidBridge()) return;
    let disposed = false;
    let pending = false;
    const sync = async () => {
      if (pending) return;
      pending = true;
      try {
        const status = await androidCommand('native_call_status');
        if (disposed) return;
        setNativeAudio(true);
        const next = String(status.phase ?? 'idle');
        const running = next !== 'idle';
        const changed = nativeActiveRef.current !== running;
        nativeActiveRef.current = running;
        if (changed) onCallActivityChange(running);
        setPhase(next);
        setMuted(status.muted === true);
        setSpeaker(status.speaker === true);
        if (running) setIncoming(null);
        if (changed && typeof status.message === 'string' && status.message)
          setNotice(status.message);
      } catch {
        // Do not start a second media engine if native status is unavailable.
      } finally {
        pending = false;
      }
    };
    const first = window.setTimeout(() => void sync(), 0);
    const timer = window.setInterval(() => void sync(), 1000);
    return () => {
      disposed = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [connectionId, canManage, onCallActivityChange]);

  const beginAudio = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error('A secure browser and microphone access are required.');
    // Keep the microphone request directly attached to the user's tap. Mobile
    // Chrome can lose device activation if ICE is fetched before getUserMedia.
    const stream = await requestWhatsAppMicrophone(navigator.mediaDevices);
    let peer: RTCPeerConnection;
    try {
      const ice = (await get('ice')) as {
        iceServers?: RTCIceServer[];
        relayConfigured?: boolean;
      };
      if (!Array.isArray(ice.iceServers) || ice.iceServers.length === 0)
        throw new Error('WebRTC network configuration is not available.');
      peer = new RTCPeerConnection({
        iceServers: ice.iceServers,
        iceTransportPolicy: ice.relayConfigured === true ? 'relay' : 'all',
      });
      setRelayConfigured(ice.relayConfigured === true);
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      throw error;
    }
    stream.getAudioTracks().forEach((track) => peer.addTrack(track, stream));
    peer.ontrack = (event) => {
      if (audioRef.current) {
        remoteStreamRef.current =
          event.streams[0] ?? new MediaStream([event.track]);
        audioRef.current.srcObject = remoteStreamRef.current;
        void audioRef.current
          .play()
          .catch(() =>
            setNotice('Tap the audio player to allow call playback.'),
          );
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState !== 'failed') return;
      const callId = activeCallRef.current;
      if (callId) {
        // A failed peer connection is terminal. Release the Meta call
        // immediately so the business number does not remain busy.
        void post({ action: 'terminate', callId }).catch(() => undefined);
      }
      setNotice('Audio connection failed. The WhatsApp call was ended.');
      closeMedia();
    };
    streamRef.current = stream;
    peerRef.current = peer;
    return peer;
  }, [closeMedia, get, post]);

  const poll = useCallback(async () => {
    if (!connectionId || !canManage) return;
    try {
      const result = await get('events');
      const events = ((result.events as CallEvent[] | undefined) ?? []).filter(
        (event) => event.id,
      );
      if (nativeActiveRef.current) return;
      const current = activeCallRef.current;
      if (current) {
        const updated = events.find(
          (event) => event.id === current && event.event === 'terminate',
        );
        if (updated) {
          setNotice('Call ended.');
          closeMedia();
          setIncoming(null);
          return;
        }
        const answer = events.find(
          (event) =>
            event.id === current &&
            event.event === 'connect' &&
            event.direction === 'BUSINESS_INITIATED' &&
            event.session?.sdp_type === 'answer',
        );
        if (
          answer?.session?.sdp &&
          appliedAnswerRef.current !== current &&
          peerRef.current
        ) {
          appliedAnswerRef.current = current;
          try {
            await peerRef.current.setRemoteDescription({
              type: 'answer',
              sdp: answer.session.sdp,
            });
            setPhase('connected');
          } catch (error) {
            setNotice(errorText(error));
          }
        }
        return;
      }
      const incomingCall = events.find((event) => {
        const queued = queueRef.current.find(
          (item) => item.callId === event.id,
        );
        return (
          event.direction === 'USER_INITIATED' &&
          event.event === 'connect' &&
          event.session?.sdp_type === 'offer' &&
          Boolean(event.session.sdp) &&
          Date.now() - event.timestamp * 1000 < 60_000 &&
          !dismissedCallsRef.current.has(event.id) &&
          (!queued?.assignedUserId || queued.assignedToMe === true) &&
          !events.some(
            (other) => other.id === event.id && other.event === 'terminate',
          )
        );
      });
      setIncoming(incomingCall ?? null);
    } catch {
      /* Inbox can continue if Meta webhook data is momentarily unavailable. */
    }
  }, [connectionId, canManage, closeMedia, get]);

  useEffect(() => {
    // A transient Meta settings error must not suppress webhook offers.
    if (!connectionId || !canManage) return;
    const first = window.setTimeout(() => void poll(), 0);
    const handle = window.setInterval(() => void poll(), 2500);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(handle);
    };
  }, [connectionId, canManage, poll]);

  useEffect(() => {
    if (!audioRef.current || !remoteStreamRef.current) return;
    audioRef.current.srcObject = remoteStreamRef.current;
    void audioRef.current.play().catch(() => undefined);
  }, [active, phase, incoming]);

  async function requestPermission() {
    if (!selectedWaId) return;
    setBusy(true);
    try {
      const [name, language] = selectedTemplate.split('|');
      await post({
        action: 'request_permission',
        waId: selectedWaId,
        ...(name && language
          ? { templateName: name, templateLanguage: language }
          : {}),
      });
      setNotice(
        'WhatsApp call permission request sent. The customer must approve it.',
      );
      await refreshPermission();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function enable() {
    if (
      !window.confirm(
        'Request WhatsApp Calling activation for this business number? The customer call button will remain HIDDEN until your relay, calls webhook and answering agents are ready. Meta may reject the request if the account is not eligible.',
      )
    )
      return;
    setBusy(true);
    try {
      await post({ action: 'enable' });
      const current = await refreshSettings();
      setNotice(
        isWhatsAppCallingEnabled(current?.status)
          ? 'Meta Calling is enabled. The public call button remains hidden until you explicitly publish it.'
          : 'Meta accepted the setup request, but its enabled status is not yet confirmed. Check WhatsApp Manager and refresh the status.',
      );
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function changePublicCallButton(show: boolean) {
    if (
      !window.confirm(
        show
          ? 'Show the WhatsApp call button to customers? Confirm the calls webhook is subscribed and an agent is online to answer. Incoming calls may arrive immediately.'
          : 'Hide the WhatsApp call button from customers? Existing active calls will not be disconnected.',
      )
    )
      return;
    setBusy(true);
    try {
      await post({ action: show ? 'publish' : 'hide' });
      const current = await refreshSettings();
      setNotice(
        current?.call_icon_visibility === (show ? 'DEFAULT' : 'DISABLE_ALL')
          ? show
            ? 'Customer call button is visible in Meta.'
            : 'Customer call button is hidden in Meta.'
          : 'Meta accepted the request; refresh status in a moment to verify the call button setting.',
      );
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function call() {
    if (
      !selectedWaId ||
      permissionFor !== selectedWaId ||
      !canStartWhatsAppCall(permission)
    )
      return;
    setBusy(true);
    try {
      if (hasAndroidBridge()) {
        const status = await androidCommand('native_call_start', {
          connectionId,
          recipient: selectedWaId,
        });
        nativeActiveRef.current = true;
        onCallActivityChange(true);
        setPhase(String(status.phase ?? 'connecting'));
        return;
      }
      const peer = await beginAudio();
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      await waitForIce(peer);
      const result = await post({
        action: 'connect',
        waId: selectedWaId,
        sdp: peer.localDescription?.sdp,
      });
      activeCallRef.current = String(result.callId ?? '');
      onCallActivityChange(true);
      setPhase('dialing');
      setNotice('Calling customer. Waiting for their answer…');
    } catch (error) {
      setNotice(errorText(error));
      closeMedia();
    } finally {
      setBusy(false);
    }
  }

  async function answer() {
    if (!incoming?.session?.sdp) return;
    const callId = incoming.id;
    let claimed = false;
    setBusy(true);
    try {
      if (hasAndroidBridge()) {
        const status = await androidCommand('native_call_answer', {
          connectionId,
          recipient: callId,
        });
        nativeActiveRef.current = true;
        onCallActivityChange(true);
        setPhase(String(status.phase ?? 'connecting'));
        setIncoming(null);
        return;
      }
      await post({ action: 'claim', callId });
      claimed = true;
      await refreshQueue();
      const peer = await beginAudio();
      await peer.setRemoteDescription({
        type: 'offer',
        sdp: incoming.session.sdp,
      });
      const answerSdp = await peer.createAnswer();
      await peer.setLocalDescription(answerSdp);
      await waitForIce(peer);
      // Meta Calling API negotiates inbound media with pre_accept followed
      // by accept; the SDP answer includes all non-trickle ICE candidates.
      const sdp = peer.localDescription?.sdp;
      if (!sdp) throw new Error('WebRTC did not create an SDP answer.');
      await post({ action: 'pre_accept', callId, sdp });
      await post({ action: 'accept', callId, sdp });
      activeCallRef.current = callId;
      onCallActivityChange(true);
      dismissedCallsRef.current.add(callId);
      setIncoming(null);
      setPhase('connected');
      setNotice('Call connected.');
    } catch (error) {
      if (claimed)
        await post({ action: 'release', callId }).catch(() => undefined);
      setNotice(errorText(error));
      closeMedia();
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!incoming) return;
    const callId = incoming.id;
    let claimed = false;
    setBusy(true);
    try {
      await post({ action: 'claim', callId });
      claimed = true;
      await post({ action: 'reject', callId });
      dismissedCallsRef.current.add(callId);
      setIncoming(null);
      setNotice('Incoming call declined.');
      await Promise.all([refreshQueue(), refreshHistory()]);
    } catch (error) {
      if (claimed)
        await post({ action: 'release', callId }).catch(() => undefined);
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function hangup() {
    if (hasAndroidBridge()) {
      try {
        await androidCommand('native_call_end');
      } catch (error) {
        setNotice(errorText(error));
      }
      return;
    }
    const id = activeCallRef.current;
    if (!id) return;
    setBusy(true);
    try {
      await post({ action: 'terminate', callId: id });
      closeMedia();
      setNotice('Call ended.');
      await Promise.all([refreshQueue(), refreshHistory()]);
    } catch (error) {
      // Keep the End Call control visible. The session may still be connected
      // and billable at Meta until termination succeeds.
      setNotice(
        `Could not end the call with Meta: ${errorText(error)}. Retry End call or ask the customer to hang up.`,
      );
    } finally {
      setBusy(false);
    }
  }

  function toggleMute() {
    if (hasAndroidBridge()) {
      void androidCommand('native_call_mute').catch((error) =>
        setNotice(errorText(error)),
      );
      return;
    }
    const next = !muted;
    streamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !next;
    });
    setMuted(next);
  }

  async function createPermissionTemplate() {
    setBusy(true);
    try {
      const result = await post({
        action: 'create_permission_template',
        name: templateName,
        language: templateLanguage,
        body: templateBody,
      });
      setNotice(
        `Call-permission template submitted to Meta (${String(result.status ?? 'PENDING')}). It can be used after approval.`,
      );
      await refreshTemplates();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function testRing() {
    try {
      if (hasAndroidBridge()) {
        await androidCommand('ring_start');
        window.setTimeout(
          () => void androidCommand('ring_stop').catch(() => undefined),
          2000,
        );
      } else {
        unlockAudio();
        window.setTimeout(playIncomingTone, 100);
      }
    } catch {
      playIncomingTone();
    }
  }

  async function enablePush() {
    setBusy(true);
    try {
      if (hasAndroidBridge()) {
        const result = await androidCommand('notification_enable');
        setPushSubscribed(result.subscribed === true);
        if (result.subscribed !== true)
          throw new Error('Android alerts were not enabled.');
        window.dispatchEvent(new Event('android-enabled'));
        setNotice('Android call and message alerts are enabled.');
        return;
      }
      if (!pushConfigured || !pushPublicKey)
        throw new Error(
          'Call alerts are not configured on the server. Add the VAPID keys first.',
        );
      if (
        !('serviceWorker' in navigator) ||
        !('PushManager' in window) ||
        !('Notification' in window)
      )
        throw new Error('This browser does not support push notifications.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted')
        throw new Error('Notification permission was not granted.');
      const registration = await navigator.serviceWorker.register(
        '/whatsapp-call-sw.js?v=3',
        { scope: '/', updateViaCache: 'none' },
      );
      await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(pushPublicKey),
        }));
      const response = await fetch('/api/whatsapp/calling/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'subscribe',
          connectionId,
          subscription: subscription.toJSON(),
        }),
      });
      const result = (await readApiResponse(response)) as { message?: string };
      if (!response.ok)
        throw new Error(result.message ?? 'Could not enable call alerts.');
      setPushSubscribed(true);
      setNotice(
        'Call and message alerts are enabled. On Android, keep this site notification channel set to Alert with sound and vibration.',
      );
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function disablePush() {
    setBusy(true);
    try {
      if (hasAndroidBridge()) {
        await androidCommand('notification_disable');
        setPushSubscribed(false);
        setNotice('Android alerts are disabled.');
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration(
        '/whatsapp-call-sw.js',
      );
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const response = await fetch('/api/whatsapp/calling/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'unsubscribe',
            endpoint: subscription.endpoint,
          }),
        });
        if (!response.ok) {
          const result = (await readApiResponse(response)) as {
            message?: string;
          };
          throw new Error(result.message ?? 'Could not disable call alerts.');
        }
        await subscription.unsubscribe();
      }
      setPushSubscribed(false);
      setNotice('Call and message alerts are disabled on this device.');
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function configureSip() {
    if (
      !window.confirm(
        'Enable SIP/PBX mode? This disables browser-based Graph API calling for this number. Your PBX must support TLS SIP and be ready to receive calls.',
      )
    )
      return;
    setBusy(true);
    try {
      await post({
        action: 'configure_sip',
        hostname: sipHostname,
        port: Number(sipPort),
        requestUriUserParams: {
          ...(sipTgrp ? { tgrp: sipTgrp } : {}),
          ...(sipTrunkContext ? { 'trunk-context': sipTrunkContext } : {}),
        },
      });
      setNotice(
        'SIP/PBX mode enabled. Configure the generated credential in your PBX.',
      );
      await refreshSettings();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function disableSip() {
    if (!window.confirm('Disable SIP/PBX mode for this WhatsApp number?'))
      return;
    setBusy(true);
    try {
      await post({ action: 'disable_sip' });
      setSipPassword('');
      setNotice('SIP/PBX mode disabled.');
      await refreshSettings();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function revealSipCredential() {
    setBusy(true);
    try {
      const result = await get('sip_credentials');
      const sip = result.sip as Calling['sip'];
      const password = sip?.sip_user_password ?? '';
      if (!password)
        throw new Error('Meta did not return a SIP password for this number.');
      setSipPassword(password);
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveDisposition() {
    if (!historyDraft) return;
    setBusy(true);
    try {
      await post({ action: 'disposition', ...historyDraft });
      setHistoryDraft(null);
      setNotice('Call outcome saved.');
      await refreshHistory();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  const sipEnabled = settings?.sip?.status?.toUpperCase() === 'ENABLED';

  if (!canManage) {
    return active ? (
      <p className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-stone-600">
        Calling requires WhatsApp management permission.
      </p>
    ) : null;
  }

  if (!active && !incoming && phase === 'idle')
    return (
      <>
        <audio ref={audioRef} autoPlay playsInline className="hidden" />
        {connectionId && !pushSubscribed && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 px-3 py-2 text-xs text-stone-800"
            role="status"
          >
            <span>
              {pushConfigured === false
                ? hasAndroidBridge()
                  ? 'Background alerts need Firebase setup on the server and APK.'
                  : 'Background alerts need Web Push setup.'
                : 'Get WhatsApp calls and messages when Business OS is closed.'}
            </span>
            {pushConfigured === true && (
              <button
                className={primary}
                disabled={busy}
                onClick={() => void enablePush()}
              >
                Enable alerts
              </button>
            )}
            {notice && <span>{notice}</span>}
          </div>
        )}
      </>
    );
  return (
    <section
      className={
        active
          ? 'mb-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm'
          : 'fixed bottom-5 right-5 z-[80] max-w-sm rounded-2xl border border-[#BD5C3F] bg-white p-4 shadow-xl'
      }
      aria-label="WhatsApp voice calling"
    >
      <audio
        ref={audioRef}
        autoPlay
        playsInline
        controls={phase === 'connected'}
        className="mb-2 w-full"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-[#88352B]">WhatsApp voice calling</h3>
          <p className="mt-1 text-xs text-stone-500">
            {phase === 'idle'
              ? 'Meta Cloud API · live readiness checks'
              : `Call status: ${phase}`}
          </p>
        </div>
        {!active && (
          <button className={button} onClick={onOpen}>
            Open calls
          </button>
        )}
      </div>
      {incoming && (
        <div
          role="alert"
          className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p className="font-semibold">
            Incoming WhatsApp call · +{incoming.from}
          </p>
          {soundBlocked && (
            <button
              className={button}
              onClick={() => {
                unlockAudio();
                window.setTimeout(() => playIncomingTone(true), 100);
              }}
            >
              Turn on ringtone
            </button>
          )}
          <div className="mt-3 flex gap-2">
            <button
              className={primary}
              onClick={() => void answer()}
              disabled={busy}
            >
              Answer
            </button>
            <button
              className={button}
              onClick={() => void reject()}
              disabled={busy}
            >
              Decline
            </button>
          </div>
        </div>
      )}
      {phase !== 'idle' && (
        <div className="mt-3 flex gap-2">
          <button className={button} onClick={toggleMute}>
            {muted ? 'Unmute' : 'Mute'}
          </button>
          {nativeAudio && (
            <button
              className={button}
              onClick={() =>
                void androidCommand('native_call_speaker').catch((error) =>
                  setNotice(errorText(error)),
                )
              }
            >
              {speaker ? 'Speaker off' : 'Speaker on'}
            </button>
          )}
          <button
            className="rounded-xl bg-red-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            disabled={busy}
            onClick={() => void hangup()}
          >
            End call
          </button>
        </div>
      )}
      {active && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-stone-700">
              Number calling:{' '}
              <strong>
                {settings?.status ??
                  (settingsError ? 'Could not check' : 'Checking…')}
              </strong>
            </span>
            <button
              className={button}
              disabled={busy}
              onClick={() => void refreshSettings()}
            >
              Refresh Meta status
            </button>
            {canRequestWhatsAppCallingEnable(settings?.status) && (
              <button
                className={primary}
                disabled={busy}
                onClick={() => void enable()}
              >
                Activate with Meta (private)
              </button>
            )}
            {isWhatsAppCallingEnabled(settings?.status) &&
              settings?.call_icon_visibility !== 'DEFAULT' && (
                <button
                  className={primary}
                  disabled={busy || relayConfigured !== true}
                  onClick={() => void changePublicCallButton(true)}
                  title={
                    relayConfigured
                      ? 'Requires a subscribed calls webhook and available answering agents.'
                      : 'Configure a TURN relay before displaying the customer call button.'
                  }
                >
                  Show customer call button
                </button>
              )}
            {isWhatsAppCallingEnabled(settings?.status) &&
              settings?.call_icon_visibility === 'DEFAULT' && (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => void changePublicCallButton(false)}
                >
                  Hide customer call button
                </button>
              )}
          </div>
          {settingsError && (
            <p className="text-xs text-red-700">{settingsError}</p>
          )}
          {canRequestWhatsAppCallingEnable(settings?.status) && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
            >
              Meta Calling is not yet active on this number. Select
              &quot;Activate with Meta (private)&quot; to request activation,
              then verify it in WhatsApp Manager. Meta currently requires a
              messaging limit of at least 2,000 business-initiated conversations
              per 24 hours. If Meta rejects the request, that eligibility or app
              permissions may be the blocker.
            </p>
          )}
          {relayConfigured === false && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
            >
              TURN relay is not configured. Calls may connect without audio on
              restrictive networks. Add a TURN server before production rollout.
            </p>
          )}
          <p className="text-xs leading-5 text-stone-500">
            Calling requires Meta approval, the calls webhook subscription, and
            an agent with microphone access. Do not enable the public call
            button without a tested answering workflow. Reliable audio across
            restrictive networks may require TURN relay.
          </p>
          <p className="mt-2 text-xs text-stone-500">
            On Android, allow Microphone for Chrome and this site before
            calling. Business OS retries with standard audio when advanced
            microphone processing is unavailable.
          </p>
          {selectedWaId ? (
            <div className="rounded-xl border border-stone-200 p-4">
              <p className="text-sm font-semibold text-stone-800">
                Customer +{selectedWaId}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Meta call permission:{' '}
                {permission?.permission?.status ?? 'Unknown'}
              </p>
              {permissionError && (
                <p className="mt-1 text-xs text-red-700">{permissionError}</p>
              )}
              {canStartWhatsAppCall(permission) ? (
                <p className="mt-3 text-xs font-medium text-emerald-700">
                  Call approved by Meta. No permission template is required.
                </p>
              ) : (
                <label className="mt-3 block text-xs font-medium text-stone-600">
                  Approved template for permission requests outside 24 hours
                  <select
                    className={`${field} mt-1`}
                    value={selectedTemplate}
                    onChange={(event) =>
                      setSelectedTemplate(event.target.value)
                    }
                  >
                    <option value="">No approved template available</option>
                    {permissionTemplates.map((template) => (
                      <option
                        key={`${template.id ?? template.name}-${template.language}`}
                        value={`${template.name}|${template.language}`}
                      >
                        {template.name} · {template.language}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  className={button}
                  disabled={busy || !isWhatsAppCallingEnabled(settings?.status)}
                  onClick={() => void refreshPermission()}
                >
                  Check permission
                </button>
                {!canStartWhatsAppCall(permission) && (
                  <button
                    className={button}
                    disabled={
                      busy ||
                      !isWhatsAppCallingEnabled(settings?.status) ||
                      permissionFor !== selectedWaId ||
                      !metaCallActionAllowed(
                        permission,
                        'send_call_permission_request',
                      )
                    }
                    onClick={() => void requestPermission()}
                  >
                    Request permission
                  </button>
                )}
                <button
                  className={primary}
                  disabled={
                    busy ||
                    phase !== 'idle' ||
                    sipEnabled ||
                    !isWhatsAppCallingEnabled(settings?.status) ||
                    permissionFor !== selectedWaId ||
                    !canStartWhatsAppCall(permission)
                  }
                  onClick={() => void call()}
                >
                  Call customer
                </button>
              </div>
              {sipEnabled && (
                <p className="mt-2 text-xs text-amber-800">
                  Browser calling is unavailable while SIP/PBX mode is enabled.
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-stone-500">
              Open a conversation and select Call to check that contact&apos;s
              permissions.
            </p>
          )}

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-stone-200 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-stone-800">
                    Agent queue
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    First claim wins; stale claims are automatically
                    recoverable.
                  </p>
                </div>
                <button className={button} onClick={() => void refreshQueue()}>
                  Refresh
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {agents.length ? (
                  agents.map((agent) => (
                    <span
                      key={agent.userId}
                      className={`rounded-full px-2.5 py-1 text-xs ${
                        agent.status === 'available'
                          ? 'bg-emerald-50 text-emerald-800'
                          : agent.status === 'busy'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-stone-100 text-stone-500'
                      }`}
                    >
                      {agent.name}
                      {agent.me ? ' (you)' : ''} · {agent.status}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-stone-500">
                    No other agents online.
                  </span>
                )}
              </div>
              <div className="mt-3 space-y-2">
                {queue.length ? (
                  queue.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-lg bg-stone-50 p-2.5 text-xs"
                    >
                      <span>
                        {item.direction === 'USER_INITIATED'
                          ? 'Incoming'
                          : 'Outgoing'}{' '}
                        · +{item.waId || 'unknown'} ·{' '}
                        {item.signaling.toUpperCase()}
                      </span>
                      <strong>
                        {item.assignedToMe
                          ? 'Yours'
                          : item.assignedName || item.status}
                      </strong>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-stone-500">No active calls.</p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 p-4">
              <p className="text-sm font-semibold text-stone-800">
                Call and message alerts
              </p>
              <p className="mt-1 text-xs leading-5 text-stone-500">
                Receive calls and messages when Business OS is closed. Check
                sound and vibration in your device notification settings. iPhone
                and iPad require the installed web app.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-1 text-xs ${
                    pushSubscribed
                      ? 'bg-emerald-50 text-emerald-800'
                      : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  {pushSubscribed ? 'Enabled on this device' : 'Not enabled'}
                </span>
                <button
                  className={button}
                  disabled={busy || !!incoming || phase !== 'idle'}
                  onClick={() => void testRing()}
                >
                  Test ringtone
                </button>
                {pushSubscribed ? (
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => void disablePush()}
                  >
                    Disable alerts
                  </button>
                ) : (
                  <button
                    className={primary}
                    disabled={busy || pushConfigured !== true}
                    onClick={() => void enablePush()}
                  >
                    Enable alerts
                  </button>
                )}
              </div>
              {pushConfigured === false && (
                <p className="mt-2 text-xs text-amber-800">
                  {hasAndroidBridge()
                    ? 'Check Firebase configuration on the server and in the APK.'
                    : 'Web Push needs to be configured on the server.'}
                </p>
              )}
            </div>
          </div>

          <details className="rounded-xl border border-stone-200 p-4">
            <summary className="cursor-pointer text-sm font-semibold text-stone-800">
              Call-permission template setup
            </summary>
            <p className="mt-2 text-xs leading-5 text-stone-500">
              Create the special Meta template used when the customer has not
              messaged within 24 hours. Meta must approve it before use.
            </p>
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              <label className="text-xs text-stone-600">
                Template name
                <input
                  className={`${field} mt-1`}
                  value={templateName}
                  onChange={(event) => setTemplateName(event.target.value)}
                />
              </label>
              <label className="text-xs text-stone-600">
                Language
                <input
                  className={`${field} mt-1`}
                  value={templateLanguage}
                  onChange={(event) => setTemplateLanguage(event.target.value)}
                />
              </label>
            </div>
            <label className="mt-2 block text-xs text-stone-600">
              Message
              <textarea
                className={`${field} mt-1 min-h-20`}
                value={templateBody}
                onChange={(event) => setTemplateBody(event.target.value)}
              />
            </label>
            <button
              className={`${primary} mt-3`}
              disabled={busy}
              onClick={() => void createPermissionTemplate()}
            >
              Submit template to Meta
            </button>
          </details>

          <details className="rounded-xl border border-stone-200 p-4">
            <summary className="cursor-pointer text-sm font-semibold text-stone-800">
              SIP/PBX integration · {sipEnabled ? 'Enabled' : 'Disabled'}
            </summary>
            <p className="mt-2 text-xs leading-5 text-stone-500">
              Route WhatsApp calls through an enterprise PBX. TLS is mandatory;
              SIP mode and browser Graph calling cannot operate together.
            </p>
            {!sipEnabled ? (
              <>
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  <label className="text-xs text-stone-600">
                    PBX hostname
                    <input
                      className={`${field} mt-1`}
                      placeholder="pbx.example.com"
                      value={sipHostname}
                      onChange={(event) => setSipHostname(event.target.value)}
                    />
                  </label>
                  <label className="text-xs text-stone-600">
                    TLS port
                    <input
                      className={`${field} mt-1`}
                      inputMode="numeric"
                      value={sipPort}
                      onChange={(event) => setSipPort(event.target.value)}
                    />
                  </label>
                  <label className="text-xs text-stone-600">
                    Trunk group (optional)
                    <input
                      className={`${field} mt-1`}
                      value={sipTgrp}
                      onChange={(event) => setSipTgrp(event.target.value)}
                    />
                  </label>
                  <label className="text-xs text-stone-600">
                    Trunk context (optional)
                    <input
                      className={`${field} mt-1`}
                      value={sipTrunkContext}
                      onChange={(event) =>
                        setSipTrunkContext(event.target.value)
                      }
                    />
                  </label>
                </div>
                <button
                  className={`${primary} mt-3`}
                  disabled={busy || !sipHostname}
                  onClick={() => void configureSip()}
                >
                  Enable SIP/PBX mode
                </button>
              </>
            ) : (
              <div className="mt-3 space-y-2">
                <p className="text-xs text-stone-600">
                  Webhook delivery:{' '}
                  {settings?.sip?.webhook_delivery ?? 'Unknown'}
                </p>
                {settings?.sip?.servers?.map((server) => (
                  <p
                    key={`${server.hostname}-${server.port}`}
                    className="rounded-lg bg-stone-50 p-2 text-xs text-stone-700"
                  >
                    {server.hostname}:{server.port ?? 5061}
                  </p>
                ))}
                {sipPassword && (
                  <label className="block text-xs text-stone-600">
                    SIP password
                    <input
                      className={`${field} mt-1 font-mono`}
                      readOnly
                      value={sipPassword}
                    />
                  </label>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => void revealSipCredential()}
                  >
                    Reveal PBX credential
                  </button>
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => void disableSip()}
                  >
                    Disable SIP
                  </button>
                </div>
              </div>
            )}
          </details>

          <div className="rounded-xl border border-stone-200 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-stone-800">
                  Call history
                </p>
                <p className="mt-1 text-xs text-stone-500">
                  Durable records for browser and SIP calls.
                </p>
              </div>
              <button className={button} onClick={() => void refreshHistory()}>
                Refresh
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {history.length ? (
                history.slice(0, 25).map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-stone-100 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-stone-800">
                        {item.direction === 'USER_INITIATED'
                          ? 'Incoming'
                          : 'Outgoing'}{' '}
                        · +{item.waId || 'unknown'}
                      </span>
                      <span className="text-stone-500">
                        {item.status} · {durationLabel(item.durationSeconds)} ·{' '}
                        {item.signaling.toUpperCase()}
                      </span>
                    </div>
                    <p className="mt-1 text-stone-500">
                      {new Date(item.startedAt).toLocaleString()} ·{' '}
                      {item.agentName || 'Unassigned'}
                      {item.disposition ? ` · ${item.disposition}` : ''}
                    </p>
                    <button
                      className="mt-2 text-xs font-semibold text-[#88352B]"
                      onClick={() =>
                        setHistoryDraft({
                          callId: item.callId,
                          disposition: item.disposition ?? '',
                          notes: item.notes ?? '',
                        })
                      }
                    >
                      Add outcome / notes
                    </button>
                  </div>
                ))
              ) : (
                <p className="text-xs text-stone-500">No calls recorded yet.</p>
              )}
            </div>
            {historyDraft && (
              <div className="mt-3 rounded-lg bg-stone-50 p-3">
                <div className="grid gap-2 md:grid-cols-2">
                  <label className="text-xs text-stone-600">
                    Outcome
                    <input
                      className={`${field} mt-1`}
                      placeholder="Qualified, follow-up, no answer…"
                      value={historyDraft.disposition}
                      onChange={(event) =>
                        setHistoryDraft({
                          ...historyDraft,
                          disposition: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="text-xs text-stone-600">
                    Notes
                    <input
                      className={`${field} mt-1`}
                      value={historyDraft.notes}
                      onChange={(event) =>
                        setHistoryDraft({
                          ...historyDraft,
                          notes: event.target.value,
                        })
                      }
                    />
                  </label>
                </div>
                <div className="mt-2 flex gap-2">
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() => void saveDisposition()}
                  >
                    Save outcome
                  </button>
                  <button
                    className={button}
                    onClick={() => setHistoryDraft(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="mt-3 rounded-xl bg-stone-50 p-3 text-xs text-stone-700"
        >
          {notice}
        </p>
      )}
    </section>
  );
}
