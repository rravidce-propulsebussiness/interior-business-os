'use client';

import { SalesCall } from './sales-phone';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type CallRecord = {
  id: string;
  callId: string;
  direction: string;
  waId: string;
  customerName?: string;
  status: string;
  agentName?: string;
  startedAt: string;
  answeredAt?: string | null;
  endedAt?: string | null;
  durationSeconds: number;
  disposition?: string;
  notes?: string;
};

export type ConversationCall = {
  id: string;
  direction: string;
  status: string;
  duration_seconds: number;
  started_at: string;
  answered_at?: string | null;
  ended_at?: string | null;
};

export function callDuration(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

export function callOutcome(status: string, incoming: boolean) {
  if (status === 'missed') return 'Missed voice call';
  if (status === 'rejected' || status === 'declined')
    return 'Declined voice call';
  if (status === 'failed') return 'Call failed';
  if (status === 'ringing' || status === 'connecting') return 'Voice call';
  return incoming ? 'Incoming voice call' : 'Outgoing voice call';
}

function initials(name: string) {
  if (!name || /^\+?[\d\s]+$/.test(name)) return '';
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

export function CallIcon({
  kind = 'phone',
}: {
  kind?:
    | 'phone'
    | 'end'
    | 'mute'
    | 'speaker'
    | 'person'
    | 'back'
    | 'settings'
    | 'search'
    | 'refresh'
    | 'incoming'
    | 'outgoing'
    | 'minimize';
}) {
  const paths = {
    phone:
      'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z',
    end: 'M3 17a2 2 0 0 1-2-2v-3c6-6 16-6 22 0v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a15 15 0 0 0-8 0v3a2 2 0 0 1-2 2H3Z',
    mute: 'm2 2 20 20M9 9v3a3 3 0 0 0 5.1 2.1M15 9V5a3 3 0 0 0-5.8-1M5 10v2a7 7 0 0 0 12 4.9M19 10v2M12 19v3M8 22h8',
    speaker: 'm11 5-6 4H2v6h3l6 4V5ZM15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14',
    person: 'M20 21v-2a7 7 0 0 0-14 0v2M13 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
    back: 'm15 18-6-6 6-6',
    settings:
      'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 2h6l1 3 3 1 3 3v6l-3 3-3 1-1 3H9l-1-3-3-1-3-3V9l3-3 3-1 1-3Z',
    search: 'M21 21l-5-5M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z',
    refresh: 'M20 7a9 9 0 1 0 1 9M20 2v5h-5',
    incoming: 'M19 5 5 19M5 9v10h10',
    outgoing: 'M5 19 19 5M9 5h10v10',
    minimize: 'm8 2 0 6H2m20 8h-6v6M8 8 2 2m14 14 6 6',
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[kind]} />
    </svg>
  );
}

function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const text = initials(name);
  return (
    <span
      className={`wa-call-avatar${large ? ' wa-call-avatar-large' : ''}`}
      aria-hidden="true"
    >
      {text || <CallIcon kind="person" />}
    </span>
  );
}

export function CallTimelineCard({
  call,
  onCall,
}: {
  call: ConversationCall;
  onCall?: (() => void) | undefined;
}) {
  const incoming =
    call.direction === 'USER_INITIATED' || call.direction === 'inbound';
  const missed =
    call.status === 'missed' ||
    call.status === 'rejected' ||
    call.status === 'declined' ||
    call.status === 'failed';
  return (
    <div className={`wa-call-message${missed ? ' wa-call-missed' : ''}`}>
      <span className="wa-call-message-icon">
        <CallIcon kind={incoming ? 'incoming' : 'outgoing'} />
      </span>
      <div>
        <strong>{callOutcome(call.status, incoming)}</strong>
        <small>
          {['ringing', 'dialing', 'claimed', 'connecting'].includes(call.status)
            ? 'Ringing…'
            : call.status === 'connected'
              ? 'In progress'
              : call.answered_at || call.duration_seconds > 0
                ? callDuration(call.duration_seconds)
                : 'No answer'}
        </small>
      </div>
      {onCall && (
        <button
          type="button"
          className="wa-call-icon-button"
          onClick={onCall}
          aria-label={incoming ? 'Call back' : 'Call again'}
        >
          <CallIcon />
        </button>
      )}
    </div>
  );
}

export function RecentCalls({
  businessLine,
  rows,
  busy,
  notice,
  disabled,
  onCall,
  onRefresh,
  onSettings,
  onDetails,
  detail,
  children,
}: {
  businessLine?: string;
  rows: CallRecord[];
  busy: boolean;
  notice: string;
  disabled: boolean;
  onCall: (waId: string) => void;
  onRefresh: () => void;
  onSettings: () => void;
  onDetails: (call: CallRecord | null) => void;
  detail: CallRecord | null;
  children?: ReactNode;
}) {
  const [search, setSearch] = useState('');
  const [dialing, setDialing] = useState(false);
  const [number, setNumber] = useState('');
  const query = search.trim().toLowerCase();
  const visible = rows.filter((row) =>
    `${row.customerName ?? ''} ${row.waId}`.toLowerCase().includes(query),
  );
  return (
    <section className="wa-calls-page" aria-label="Calls">
      <header className="wa-calls-heading">
        <h2>Calls</h2>
        <div>
          <button
            type="button"
            className="wa-call-icon-button"
            onClick={onRefresh}
            disabled={busy}
            aria-label="Refresh calls"
          >
            <CallIcon kind="refresh" />
          </button>
          <button
            type="button"
            className="wa-call-icon-button"
            onClick={onSettings}
            aria-label="Call settings"
          >
            <CallIcon kind="settings" />
          </button>
        </div>
      </header>
      <div className="wa-calls-toolbar">
        <label className="wa-call-search">
          <CallIcon kind="search" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search calls"
            aria-label="Search calls"
          />
        </label>
        <button
          type="button"
          className="wa-call-new"
          onClick={() => setDialing((value) => !value)}
          disabled={disabled}
        >
          <CallIcon /> New call
        </button>
      </div>
      {dialing && (
        <form
          className="wa-call-dial"
          onSubmit={(event) => {
            event.preventDefault();
            const waId = number.replace(/\D/g, '');
            if (waId.length >= 7 && waId.length <= 15) {
              setDialing(false);
              onCall(waId);
            }
          }}
        >
          <label>
            Phone number with country code
            <input
              type="tel"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
              placeholder="+91 …"
              required
              autoFocus
            />
          </label>
          <button
            className="wa-call-new"
            disabled={
              disabled ||
              number.replace(/\D/g, '').length < 7 ||
              number.replace(/\D/g, '').length > 15
            }
          >
            <CallIcon /> Call
          </button>
          {businessLine && (
            <SalesCall
              key={businessLine}
              line={businessLine}
              number={number}
              disabled={disabled}
            />
          )}
        </form>
      )}
      {notice && (
        <p className="wa-call-notice" role="status">
          {notice}
        </p>
      )}
      <h3 className="wa-calls-recent-title">Recent</h3>
      <div className="wa-calls-list">
        {visible.map((item) => {
          const incoming = item.direction === 'USER_INITIATED';
          const missed = ['missed', 'declined', 'rejected', 'failed'].includes(
            item.status,
          );
          const name =
            item.customerName ||
            (item.waId ? `+${item.waId}` : 'Unknown caller');
          return (
            <article
              key={item.id}
              className={`wa-call-row${missed ? ' wa-call-missed' : ''}`}
            >
              <button
                className="wa-call-row-detail"
                type="button"
                onClick={() => onDetails(item)}
                aria-label={`Call details for ${name}`}
              >
                <Avatar name={name} />
                <span>
                  <strong>{name}</strong>
                  <small>
                    <CallIcon kind={incoming ? 'incoming' : 'outgoing'} />
                    <span>
                      {missed
                        ? `${item.status === 'missed' ? 'Missed' : item.status === 'rejected' || item.status === 'declined' ? 'Declined' : 'Failed'} · `
                        : ''}
                      {new Date(item.startedAt).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  </small>
                </span>
              </button>
              <button
                className="wa-call-icon-button"
                type="button"
                disabled={disabled || !item.waId}
                onClick={() => onCall(item.waId)}
                aria-label={`Call ${name}`}
              >
                <CallIcon />
              </button>
            </article>
          );
        })}
        {!visible.length && (
          <p className="wa-calls-empty">
            {query
              ? 'No calls match your search.'
              : 'Your incoming, outgoing and missed calls will appear here.'}
          </p>
        )}
      </div>
      {detail && (
        <CallDetails
          detail={detail}
          disabled={disabled}
          onCall={onCall}
          onClose={() => onDetails(null)}
        >
          {children}
        </CallDetails>
      )}
    </section>
  );
}

function CallDetails({
  detail,
  disabled,
  onCall,
  onClose,
  children,
}: {
  detail: CallRecord;
  disabled: boolean;
  onCall: (waId: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => previous?.focus();
  }, []);
  const name = detail.customerName || `+${detail.waId}`;
  return (
    <div className="wa-call-dialog-backdrop" onClick={onClose}>
      <div
        ref={ref}
        className="wa-call-details"
        role="dialog"
        aria-modal="true"
        aria-label="Call details"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <header>
          <button
            type="button"
            className="wa-call-icon-button"
            onClick={onClose}
            aria-label="Close call details"
          >
            <CallIcon kind="back" />
          </button>
          <h3>Call details</h3>
        </header>
        <div className="wa-call-contact">
          <Avatar name={name} />
          <strong>{name}</strong>
          {detail.customerName && <span>+{detail.waId}</span>}
          <button
            type="button"
            className="wa-call-new"
            disabled={disabled || !detail.waId}
            onClick={() => {
              onClose();
              onCall(detail.waId);
            }}
          >
            <CallIcon /> Call
          </button>
        </div>
        <dl>
          <div>
            <dt>
              {callOutcome(
                detail.status,
                detail.direction === 'USER_INITIATED',
              )}
            </dt>
            <dd>{new Date(detail.startedAt).toLocaleString()}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{callDuration(detail.durationSeconds)}</dd>
          </div>
          {detail.agentName && (
            <div>
              <dt>Team member</dt>
              <dd>{detail.agentName}</dd>
            </div>
          )}
          {detail.disposition && (
            <div>
              <dt>Outcome</dt>
              <dd>{detail.disposition}</dd>
            </div>
          )}
          {detail.notes && (
            <div>
              <dt>Notes</dt>
              <dd>{detail.notes}</dd>
            </div>
          )}
        </dl>
        {children}
      </div>
    </div>
  );
}

export function CallSurface({
  tools,
  name,
  phase,
  incoming,
  muted,
  speaker,
  nativeAudio,
  busy,
  notice,
  onAnswer,
  onDecline,
  onEnd,
  onMute,
  onSpeaker,
  soundBlocked,
  onSound,
  playbackBlocked,
  onPlayback,
}: {
  name: string;
  phase: string;
  tools?: ReactNode;
  incoming: boolean;
  muted: boolean;
  speaker: boolean;
  nativeAudio: boolean;
  busy: boolean;
  notice: string;
  onAnswer: () => void;
  onDecline: () => void;
  onEnd: () => void;
  onMute: () => void;
  onSpeaker: () => void;
  soundBlocked: boolean;
  onSound: () => void;
  playbackBlocked: boolean;
  onPlayback: () => void;
}) {
  const [minimized, setMinimized] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (phase !== 'connected') return;
    const start = Date.now();
    const tick = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => window.clearInterval(tick);
  }, [phase]);
  const waiting = phase === 'checking' || phase === 'permission_pending';
  const status = incoming
    ? 'Incoming WhatsApp call'
    : phase === 'connected'
      ? callDuration(elapsed)
      : phase === 'permission_pending'
        ? 'Waiting for call permission…'
        : phase === 'checking'
          ? 'Checking call availability…'
          : phase === 'dialing' || phase === 'ringing'
            ? 'Ringing…'
            : 'Connecting…';
  if (minimized)
    return (
      <button
        type="button"
        className="wa-call-mini"
        onClick={() => setMinimized(false)}
      >
        <CallIcon />
        <span>
          {name}
          <small>{status}</small>
        </span>
        <span>Open call</span>
      </button>
    );
  return (
    <section
      className="wa-call-surface"
      role="dialog"
      aria-modal="true"
      aria-label={incoming ? 'Incoming WhatsApp call' : 'WhatsApp call'}
    >
      <header>
        <button
          type="button"
          className="wa-call-control"
          onClick={() => setMinimized(true)}
          aria-label="Minimize call"
        >
          <CallIcon kind="minimize" />
        </button>
        <div>
          <strong>{name}</strong>
          <p role="status">{status}</p>
        </div>
        <span />
      </header>
      <div className="wa-call-portrait">
        <Avatar name={name} large />
        <span>WhatsApp voice call</span>
      </div>
      {notice && (
        <p className="wa-call-surface-notice" role="status">
          {notice}
        </p>
      )}
      {soundBlocked && incoming && (
        <button type="button" className="wa-call-sound" onClick={onSound}>
          Turn on ringtone
        </button>
      )}
      {playbackBlocked && (
        <button type="button" className="wa-call-sound" onClick={onPlayback}>
          Play call audio
        </button>
      )}
      {tools}
      <footer>
        {incoming ? (
          <>
            <div>
              <button
                type="button"
                className="wa-call-control wa-call-end"
                disabled={busy}
                onClick={onDecline}
                aria-label="Decline call"
              >
                <CallIcon kind="end" />
              </button>
              <span>Decline</span>
            </div>
            <div>
              <button
                type="button"
                className="wa-call-control wa-call-answer"
                disabled={busy}
                onClick={onAnswer}
                aria-label="Answer call"
              >
                <CallIcon />
              </button>
              <span>Answer</span>
            </div>
          </>
        ) : (
          <>
            {!waiting && (
              <>
                <div>
                  <button
                    type="button"
                    className={`wa-call-control${muted ? ' is-on' : ''}`}
                    onClick={onMute}
                    aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                    aria-pressed={muted}
                  >
                    <CallIcon kind="mute" />
                  </button>
                  <span>{muted ? 'Unmute' : 'Mute'}</span>
                </div>
                {nativeAudio && (
                  <div>
                    <button
                      type="button"
                      className={`wa-call-control${speaker ? ' is-on' : ''}`}
                      onClick={onSpeaker}
                      aria-label="Speaker"
                      aria-pressed={speaker}
                    >
                      <CallIcon kind="speaker" />
                    </button>
                    <span>Speaker</span>
                  </div>
                )}
              </>
            )}
            <div>
              <button
                type="button"
                className="wa-call-control wa-call-end"
                disabled={busy && phase === 'connected'}
                onClick={onEnd}
                aria-label={waiting ? 'Cancel call request' : 'End call'}
              >
                <CallIcon kind="end" />
              </button>
              <span>{waiting ? 'Cancel' : 'End call'}</span>
            </div>
          </>
        )}
      </footer>
    </section>
  );
}
