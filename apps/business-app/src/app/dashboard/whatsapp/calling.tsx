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
import { requestWhatsAppMicrophone } from '@/lib/whatsapp-call-media';
import {
  androidCommand,
  hasAndroidBridge,
  isAndroidOffline,
} from '@/lib/android-bridge';
import { VoiceTools } from './voice-tools';
import { CallSurface, RecentCalls, type CallRecord } from './call-view';
import './call-view.css';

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
  customerName?: string;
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
  customerName?: string;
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
function callSdp(peer: RTCPeerConnection) {
  const lines = (peer.localDescription?.sdp ?? '').split(/\r?\n/);
  const preferRelay = lines.some(
    (l) => l.startsWith('a=candidate:') && /\btyp relay(?:\s|$)/.test(l),
  );
  return lines
    .filter(
      (l) =>
        !l.startsWith('a=candidate:') ||
        (preferRelay ? /\btyp relay(?:\s|$)/ : /\btyp srflx(?:\s|$)/).test(l),
    )
    .join('\r\n');
}
async function waitForIce(peer: RTCPeerConnection) {
  const sdpHasUsableCandidate = () => {
    const sdp = peer.localDescription?.sdp ?? '';
    return /^a=candidate:.*\btyp (srflx|relay)(?:\s|$)/m.test(sdp);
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
    let fallback: number | undefined;
    const cleanup = () => {
      window.clearTimeout(timeout);
      window.clearTimeout(fallback);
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
      else if (type === 'srflx' && !fallback)
        fallback = window.setTimeout(finish, 1800);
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

export function WhatsAppCalling({
  connectionId,
  selectedWaId,
  active,
  settingsActive,
  canManageAccounts = true,
  callRequest,
  canManage,
  onOpenSettings,
  onCallActivityChange,
}: {
  connectionId: string;
  selectedWaId: string;
  active: boolean;
  settingsActive: boolean;
  canManageAccounts?: boolean;
  callRequest: number;
  canManage: boolean;
  onOpenSettings: () => void;
  onCallActivityChange: (active: boolean) => void;
}) {
  const [settings, setSettings] = useState<Calling | null>(null);
  const [settingsError, setSettingsError] = useState('');
  const [relayConfigured, setRelayConfigured] = useState<boolean | null>(null);
  const [permissionTemplates, setPermissionTemplates] = useState<
    PermissionTemplate[]
  >([]);
  const [templateChoice, setTemplateChoice] = useState<{
    waId: string;
    templates: PermissionTemplate[];
  } | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [templateName, setTemplateName] = useState('call_permission_request');
  const [templateLanguage, setTemplateLanguage] = useState('en_US');
  const [templateBody, setTemplateBody] = useState(
    'May our team call you on WhatsApp to discuss your enquiry?',
  );
  const [queue, setQueue] = useState<QueueCall[]>([]);
  const [agents, setAgents] = useState<CallAgent[]>([]);
  const [history, setHistory] = useState<CallHistory[]>([]);
  const [detail, setDetail] = useState<CallRecord | null>(null);
  const [callIdentity, setCallIdentity] = useState('');
  const [pendingCall, setPendingCall] = useState<{
    waId: string;
    until: number;
    attempt: number;
  } | null>(null);
  const attemptRef = useRef(0);
  const handledRequestRef = useRef(callRequest);
  const preparingRef = useRef(false);
  const nativeStartInFlightRef = useRef(false);
  const [historyDraft, setHistoryDraft] = useState<{
    callId: string;
    disposition: string;
    notes: string;
  } | null>(null);
  const [pushConfigured, setPushConfigured] = useState<boolean | null>(null);
  const [pushPublicKey, setPushPublicKey] = useState('');
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushRegistrationPending, setPushRegistrationPending] = useState(false);
  const [deviceNotificationsAllowed, setDeviceNotificationsAllowed] = useState<
    boolean | null
  >(null);
  const [pushNotice, setPushNotice] = useState('');
  const [pushSettingsLabel, setPushSettingsLabel] = useState(
    'Android notification settings',
  );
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
    attemptRef.current += 1;
    preparingRef.current = false;
    setPendingCall(null);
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
    setBusy(false);
    setPlaybackBlocked(false);
    onCallActivityChange(false);
  }, [onCallActivityChange]);

  useEffect(() => {
    // When leaving WhatsApp, request termination before releasing local audio.
    // keepalive is best-effort during tab closure; customers can also hang up.
    const peer = peerRef;
    const stream = streamRef;
    const callId = activeCallRef;
    const terminateOnExit = () => {
      attemptRef.current += 1;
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
  }, [connectionId, canManage, get]);

  const applyAndroidCapabilities = useCallback(
    (result: Record<string, unknown>) => {
      if (typeof result.notificationsAllowed === 'boolean')
        setDeviceNotificationsAllowed(result.notificationsAllowed);
      if (typeof result.registrationPending === 'boolean')
        setPushRegistrationPending(result.registrationPending);
      setPushNotice(
        String(
          result.warning ||
            (result.registrationPending && !result.subscribed
              ? result.registrationMessage ||
                'Alerts will finish connecting when you’re online.'
              : ''),
        ),
      );
      setPushSettingsLabel(
        String(
          result.notificationSettingsLabel ?? 'Android notification settings',
        ),
      );
    },
    [],
  );

  const refreshPush = useCallback(async () => {
    if (!canManage) return;
    setPushNotice('');
    if (hasAndroidBridge()) {
      const result = await androidCommand('notification_status');
      applyAndroidCapabilities(result);
      // The native result includes confirmed, account-scoped registration and
      // any deferred retry. A second web request can fail only because data is off.
      setPushConfigured(result.configured === true);
      setPushSubscribed(result.subscribed === true);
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
      setPushNotice('This browser does not support background notifications.');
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
  }, [canManage, connectionId, applyAndroidCapabilities]);

  useEffect(() => {
    const handle = window.requestAnimationFrame(() => void refreshSettings());
    return () => window.cancelAnimationFrame(handle);
  }, [refreshSettings]);

  useEffect(() => {
    if (!connectionId || !canManage) return;
    const refresh = () =>
      void refreshPush().catch((error) => {
        if (isAndroidOffline()) return;
        setPushSubscribed(false);
        setPushConfigured(null);
        setPushNotice(errorText(error));
      });
    const first = window.setTimeout(refresh, 0);
    const settingsReturned = () => {
      if (!hasAndroidBridge()) return;
      void androidCommand('notification_capabilities')
        .then(applyAndroidCapabilities)
        .catch(refresh);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('android-alerts-ready', refresh);
    const networkChanged = () => {
      if (!isAndroidOffline()) refresh();
    };
    window.addEventListener('online', networkChanged);
    window.addEventListener('business-network-changed', networkChanged);
    window.addEventListener(
      'android-notification-settings-returned',
      settingsReturned,
    );
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('android-alerts-ready', refresh);
      window.removeEventListener('online', networkChanged);
      window.removeEventListener('business-network-changed', networkChanged);
      window.removeEventListener(
        'android-notification-settings-returned',
        settingsReturned,
      );
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, [connectionId, canManage, refreshPush, applyAndroidCapabilities]);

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
    if ((!active && !settingsActive) || !connectionId || !canManage) return;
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
    settingsActive,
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
        const attempt = attemptRef.current;
        const status = await androidCommand('native_call_status');
        if (disposed || attemptRef.current !== attempt) return;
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

  const beginAudio = useCallback(
    async (isCurrent: () => boolean = () => true) => {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('A secure browser and microphone access are required.');
      // Request media only after the server confirms that this attempt can call.
      const stream = await requestWhatsAppMicrophone(navigator.mediaDevices);
      let peer: RTCPeerConnection;
      try {
        if (!isCurrent()) throw new Error('Call request cancelled.');
        const ice = (await get('ice')) as {
          iceServers?: RTCIceServer[];
          relayConfigured?: boolean;
        };
        if (!Array.isArray(ice.iceServers) || ice.iceServers.length === 0)
          throw new Error('WebRTC network configuration is not available.');
        peer = new RTCPeerConnection({
          iceServers: ice.iceServers,
          iceTransportPolicy: 'all',
        });
        if (!isCurrent()) {
          peer.close();
          throw new Error('Call request cancelled.');
        }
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
          void audioRef.current.play().catch(() => setPlaybackBlocked(true));
        }
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState !== 'failed' || peerRef.current !== peer)
          return;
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
    },
    [closeMedia, get, post],
  );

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

  const connectPreparedCall = useCallback(
    async (waId: string, attempt: number) => {
      if (attemptRef.current !== attempt) return;
      setPendingCall(null);
      setPhase('connecting');
      try {
        const peer = await beginAudio(() => attemptRef.current === attempt);
        if (attemptRef.current !== attempt) {
          peer.close();
          peer.getSenders().forEach((sender) => sender.track?.stop());
          return;
        }
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        await waitForIce(peer);
        if (attemptRef.current !== attempt) return;
        const result = await post({
          action: 'connect',
          waId,
          sdp: callSdp(peer),
        });
        const callId = String(result.callId ?? '');
        if (attemptRef.current !== attempt) {
          if (callId) await post({ action: 'terminate', callId });
          return;
        }
        if (!callId)
          throw new Error('The call could not be started. Please retry.');
        activeCallRef.current = callId;
        setPhase('dialing');
        setNotice('');
      } catch (error) {
        if (attemptRef.current === attempt) {
          setNotice(errorText(error));
          closeMedia();
        }
      } finally {
        if (attemptRef.current === attempt) {
          preparingRef.current = false;
          setBusy(false);
        }
      }
    },
    [beginAudio, closeMedia, post],
  );

  const call = useCallback(
    async (
      waId = selectedWaId,
      template?: { name: string; language: string },
    ) => {
      if (
        !waId ||
        preparingRef.current ||
        nativeStartInFlightRef.current ||
        activeCallRef.current ||
        nativeActiveRef.current ||
        pendingCall ||
        incoming
      )
        return;
      preparingRef.current = true;
      setBusy(true);
      setNotice('');
      setTemplateChoice(null);
      setCallIdentity(waId);
      const attempt = ++attemptRef.current;
      onCallActivityChange(true);
      setPhase('checking');
      try {
        if (hasAndroidBridge()) {
          // The Android service owns preparation, permission waiting and media.
          nativeStartInFlightRef.current = true;
          const status = await androidCommand('native_call_start', {
            connectionId,
            recipient: waId,
            displayName:
              history.find((item) => item.waId === waId)?.customerName ?? '',
          });
          if (attemptRef.current !== attempt) {
            await androidCommand('native_call_end');
            return;
          }
          nativeActiveRef.current = true;
          setPhase(String(status.phase ?? 'connecting'));
          return;
        }
        const result = await post({
          action: 'prepare',
          waId,
          ...(template
            ? {
                templateName: template.name,
                templateLanguage: template.language,
              }
            : {}),
        });
        if (attemptRef.current !== attempt) return;
        if (result.ready === true && result.state === 'ready') {
          await connectPreparedCall(waId, attempt);
        } else if (
          result.state === 'permission_requested' ||
          result.state === 'permission_pending'
        ) {
          setPendingCall({ waId, until: Date.now() + 120_000, attempt });
          setPhase('permission_pending');
          setNotice(
            String(
              result.message ??
                'Waiting for the customer to approve this call.',
            ),
          );
        } else {
          if (
            result.state === 'template_required' &&
            Array.isArray(result.templates)
          ) {
            setTemplateChoice({
              waId,
              templates: result.templates as PermissionTemplate[],
            });
            setSelectedTemplate('');
          }
          setNotice(
            String(
              result.message ??
                'This contact cannot be called yet. Open call settings for details.',
            ),
          );
          closeMedia();
        }
      } catch (error) {
        if (attemptRef.current === attempt) {
          setNotice(errorText(error));
          closeMedia();
        }
      } finally {
        nativeStartInFlightRef.current = false;
        if (attemptRef.current === attempt) {
          preparingRef.current = false;
          setBusy(false);
        }
      }
    },
    [
      selectedWaId,
      history,
      pendingCall,
      incoming,
      connectionId,
      onCallActivityChange,
      post,
      connectPreparedCall,
      closeMedia,
    ],
  );

  useEffect(() => {
    if (!pendingCall) return;
    let disposed = false;
    let checking = false;
    const check = async () => {
      if (disposed || checking || attemptRef.current !== pendingCall.attempt)
        return;
      if (
        !active ||
        document.hidden ||
        incoming ||
        Date.now() >= pendingCall.until
      ) {
        setNotice(
          incoming
            ? ''
            : 'Call request stopped. Tap Call again when you are ready.',
        );
        closeMedia();
        return;
      }
      checking = true;
      try {
        const result = await get('permissions', pendingCall.waId);
        if (disposed || attemptRef.current !== pendingCall.attempt) return;
        if (result.ready === true && result.state === 'ready') {
          await connectPreparedCall(pendingCall.waId, pendingCall.attempt);
        } else if (result.state === 'call_limited') {
          setNotice(
            String(
              result.message ??
                'Calling is temporarily unavailable for this contact.',
            ),
          );
          closeMedia();
        }
      } catch (error) {
        if (!disposed && attemptRef.current === pendingCall.attempt) {
          setNotice(errorText(error));
          closeMedia();
        }
      } finally {
        checking = false;
      }
    };
    const first = window.setTimeout(() => void check(), 0);
    const timer = window.setInterval(() => void check(), 3000);
    return () => {
      disposed = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [pendingCall, active, incoming, closeMedia, connectPreparedCall, get]);

  useEffect(() => {
    if (!callRequest || handledRequestRef.current === callRequest) return;
    const timer = window.setTimeout(() => {
      handledRequestRef.current = callRequest;
      if (active && canManage && selectedWaId) void call(selectedWaId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [active, callRequest, canManage, selectedWaId, call]);

  useEffect(() => {
    if (
      active ||
      incoming ||
      hasAndroidBridge() ||
      phase === 'idle' ||
      activeCallRef.current
    )
      return;
    const timer = window.setTimeout(() => {
      closeMedia();
      setNotice('Call request cancelled.');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [active, incoming, phase, closeMedia]);

  useEffect(() => {
    if (hasAndroidBridge() || phase === 'idle' || activeCallRef.current) return;
    const cancelHiddenAttempt = () => {
      if (!document.hidden || activeCallRef.current) return;
      closeMedia();
      setNotice('Call request cancelled. Return here and tap Call when ready.');
    };
    document.addEventListener('visibilitychange', cancelHiddenAttempt);
    return () =>
      document.removeEventListener('visibilitychange', cancelHiddenAttempt);
  }, [phase, closeMedia]);

  async function answer() {
    const offer = incoming;
    if (
      !offer?.session?.sdp ||
      preparingRef.current ||
      nativeStartInFlightRef.current
    )
      return;
    const callId = offer.id;
    const attempt = ++attemptRef.current;
    const current = () => attemptRef.current === attempt;
    let claimed = false;
    let preAccepted = false;
    const release = async () => {
      if (preAccepted) {
        await post({ action: 'terminate', callId }).catch(() => undefined);
        preAccepted = false;
      } else if (claimed) {
        await post({ action: 'release', callId }).catch(() => undefined);
      }
      claimed = false;
    };
    preparingRef.current = true;
    setCallIdentity(offer.from);
    setBusy(true);
    setPhase('connecting');
    onCallActivityChange(true);
    try {
      if (hasAndroidBridge()) {
        nativeStartInFlightRef.current = true;
        const status = await androidCommand('native_call_answer', {
          connectionId,
          recipient: callId,
          displayName:
            history.find((item) => item.waId === offer.from)?.customerName ??
            '',
        });
        if (!current()) {
          await androidCommand('native_call_end');
          return;
        }
        nativeActiveRef.current = true;
        setPhase(String(status.phase ?? 'connecting'));
        setIncoming(null);
        return;
      }
      await post({ action: 'claim', callId });
      claimed = true;
      if (!current()) {
        await release();
        return;
      }
      const peer = await beginAudio(current);
      await peer.setRemoteDescription({
        type: 'offer',
        sdp: offer.session.sdp,
      });
      const answerSdp = await peer.createAnswer();
      await peer.setLocalDescription(answerSdp);
      await waitForIce(peer);
      if (!current()) {
        await release();
        return;
      }
      const sdp = callSdp(peer);
      if (!sdp)
        throw new Error('Could not prepare call audio. Please try again.');
      await post({ action: 'pre_accept', callId, sdp });
      preAccepted = true;
      if (!current()) {
        await release();
        return;
      }
      await post({ action: 'accept', callId, sdp });
      if (!current()) {
        await release();
        return;
      }
      activeCallRef.current = callId;
      dismissedCallsRef.current.add(callId);
      setIncoming(null);
      setPhase('connected');
      setNotice('');
    } catch (error) {
      await release();
      if (current()) {
        setNotice(errorText(error));
        closeMedia();
      }
    } finally {
      nativeStartInFlightRef.current = false;
      if (current()) {
        preparingRef.current = false;
        setBusy(false);
      }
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
      attemptRef.current += 1;
      try {
        await androidCommand('native_call_end');
        closeMedia();
        setNotice('Call ended.');
      } catch (error) {
        setNotice(errorText(error));
      }
      return;
    }
    if (!activeCallRef.current) {
      closeMedia();
      setNotice('Call request cancelled.');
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
        applyAndroidCapabilities(result);
        setPushSubscribed(result.subscribed === true);
        if (result.registrationPending === true) {
          setNotice(
            String(
              result.warning ||
                result.registrationMessage ||
                'Alerts will finish connecting when you’re online.',
            ),
          );
          window.dispatchEvent(new Event('android-enabled'));
          return;
        }
        if (result.subscribed !== true)
          throw new Error('Android alerts were not enabled.');
        window.dispatchEvent(new Event('android-enabled'));
        setNotice(
          String(
            result.warning || 'Android call and message alerts are enabled.',
          ),
        );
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
        setPushRegistrationPending(false);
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
      setDetail((current) =>
        current?.callId === historyDraft.callId
          ? {
              ...current,
              disposition: historyDraft.disposition,
              notes: historyDraft.notes,
            }
          : current,
      );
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

  const currentNumber = incoming?.from || callIdentity || selectedWaId;
  const currentName =
    history.find((item) => item.waId === currentNumber)?.customerName ||
    `+${currentNumber}`;
  return (
    <section
      aria-label="WhatsApp voice calling"
      className={settingsActive ? 'wa-call-prefs' : undefined}
    >
      <audio ref={audioRef} autoPlay playsInline className="hidden" />
      {active && (
        <RecentCalls
          businessLine={connectionId}
          rows={history}
          busy={busy}
          notice={notice}
          disabled={busy || phase !== 'idle' || Boolean(incoming) || sipEnabled}
          onCall={(waId) => void call(waId)}
          onRefresh={() =>
            void refreshHistory().catch((error) => setNotice(errorText(error)))
          }
          onSettings={onOpenSettings}
          onDetails={(item) => {
            setDetail(item);
            setHistoryDraft(null);
          }}
          detail={detail}
        >
          {detail && !historyDraft && (
            <button
              className={button}
              onClick={() =>
                setHistoryDraft({
                  callId: detail.callId,
                  disposition: detail.disposition ?? '',
                  notes: detail.notes ?? '',
                })
              }
            >
              Add outcome / notes
            </button>
          )}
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
        </RecentCalls>
      )}
      {active && templateChoice && (
        <div className="wa-call-template-choice">
          <label>
            Choose the approved call request
            <select
              className={field}
              value={selectedTemplate}
              onChange={(event) => setSelectedTemplate(event.target.value)}
            >
              <option value="">Select template</option>
              {templateChoice.templates.map((template) => (
                <option
                  key={`${template.name}|${template.language}`}
                  value={`${template.name}|${template.language}`}
                >
                  {template.name} · {template.language}
                </option>
              ))}
            </select>
          </label>
          <button
            className={primary}
            disabled={busy || !selectedTemplate}
            onClick={() => {
              const [name, language] = selectedTemplate.split('|');
              if (name && language)
                void call(templateChoice.waId, { name, language });
            }}
          >
            Request and wait
          </button>
          <button className={button} onClick={() => setTemplateChoice(null)}>
            Cancel
          </button>
        </div>
      )}
      {(incoming || phase !== 'idle') && (
        <CallSurface
          key={incoming?.id || callIdentity}
          tools={
            phase === 'connected' &&
            !nativeAudio && (
              <VoiceTools
                line={connectionId}
                notify={setNotice}
                media={() => ({
                  mic: streamRef.current,
                  remote: remoteStreamRef.current,
                  peer: peerRef.current,
                  call: activeCallRef.current,
                })}
              />
            )
          }
          name={currentName}
          phase={phase}
          incoming={Boolean(incoming) && phase === 'idle'}
          muted={muted}
          speaker={speaker}
          nativeAudio={nativeAudio}
          busy={busy}
          notice={notice}
          onAnswer={() => void answer()}
          onDecline={() => void reject()}
          onEnd={() => void hangup()}
          onMute={toggleMute}
          onSpeaker={() =>
            void androidCommand('native_call_speaker').catch((error) =>
              setNotice(errorText(error)),
            )
          }
          soundBlocked={soundBlocked}
          playbackBlocked={playbackBlocked}
          onPlayback={() => {
            void audioRef.current
              ?.play()
              .then(() => setPlaybackBlocked(false))
              .catch(() => setPlaybackBlocked(true));
          }}
          onSound={() => {
            unlockAudio();
            window.setTimeout(() => playIncomingTone(true), 100);
          }}
        />
      )}
      {settingsActive && (
        <div className="wa-pref">
          <p className="text-sm font-semibold text-stone-800">
            Call and message alerts
          </p>
          <p className="mt-1 text-xs leading-5 text-stone-500">
            Receive alerts while Business OS is closed.
          </p>
          {pushNotice && (
            <p className="mt-2 text-xs text-stone-600">{pushNotice}</p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-1 text-xs ${
                pushSubscribed && deviceNotificationsAllowed !== false
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-stone-100 text-stone-600'
              }`}
            >
              {pushSubscribed
                ? deviceNotificationsAllowed === false
                  ? 'Alerts blocked in Android settings'
                  : 'Enabled on this device'
                : pushRegistrationPending
                  ? 'Connecting when online'
                  : 'Not enabled'}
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
            ) : !pushRegistrationPending ? (
              <button
                className={primary}
                disabled={busy || pushConfigured !== true}
                onClick={() => void enablePush()}
              >
                Enable alerts
              </button>
            ) : null}
            {hasAndroidBridge() && (
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void androidCommand('notification_settings').catch((error) =>
                    setPushNotice(errorText(error)),
                  )
                }
              >
                {pushSettingsLabel}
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
      )}
      {settingsActive && canManageAccounts && (
        <>
          <details className="wa-pref">
            <summary>
              WhatsApp calling{' '}
              <small>
                {settings?.status === 'ENABLED'
                  ? 'Enabled'
                  : 'Meta status and agent queue'}
              </small>
            </summary>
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
                  &quot;Activate with Meta (private)&quot; to request
                  activation, then verify it in WhatsApp Manager. Meta currently
                  requires a messaging limit of at least 2,000
                  business-initiated conversations per 24 hours. If Meta rejects
                  the request, that eligibility or app permissions may be the
                  blocker.
                </p>
              )}
              {relayConfigured === false && (
                <p
                  role="status"
                  className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
                >
                  TURN relay is not configured. Calls may connect without audio
                  on restrictive networks. Add a TURN server before production
                  rollout.
                </p>
              )}
              <p className="text-xs leading-5 text-stone-500">
                Calling requires Meta approval, the calls webhook subscription,
                and an agent with microphone access. Do not enable the public
                call button without a tested answering workflow. Reliable audio
                across restrictive networks may require TURN relay.
              </p>
              <p className="mt-2 text-xs text-stone-500">
                On Android, allow Microphone for Chrome and this site before
                calling. Business OS retries with standard audio when advanced
                microphone processing is unavailable.
              </p>

              <div className="grid gap-3">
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
                    <button
                      className={button}
                      onClick={() => void refreshQueue()}
                    >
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
              </div>
            </div>
          </details>{' '}
          <details className="wa-pref">
            <summary className="cursor-pointer text-sm font-semibold text-stone-800">
              Call-permission template setup
            </summary>
            <p className="mt-3 text-xs text-stone-600">
              {permissionTemplates.length} approved call request templates
              available.
            </p>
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
          <details className="wa-pref">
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
        </>
      )}
      {notice && settingsActive && (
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
