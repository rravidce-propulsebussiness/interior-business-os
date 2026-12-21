'use client';

import { useRef } from 'react';
import type { ReactNode, TouchEvent as ReactTouchEvent } from 'react';

const threshold = 56;
type Drag = {
  finger: number;
  x: number;
  y: number;
  moving: boolean;
  onMove: (event: TouchEvent) => void;
};

export function SwipeMessage({
  children,
  className,
  onReply,
}: {
  children: ReactNode;
  className: string;
  onReply: (() => void) | undefined;
}) {
  const drag = useRef<Drag | null>(null);
  const suppressClickUntil = useRef(0);

  function reset(bubble: HTMLElement) {
    if (drag.current)
      bubble.removeEventListener('touchmove', drag.current.onMove);
    if (drag.current?.moving) {
      // WebViews can synthesize a click after a drag that began on a media link.
      suppressClickUntil.current = Date.now() + 400;
      delete bubble.dataset.replySwipe;
      bubble.style.removeProperty('--wa-drag-x');
    }
    drag.current = null;
  }

  function start(event: ReactTouchEvent<HTMLElement>) {
    reset(event.currentTarget);
    const point = event.touches[0];
    if (!onReply || !point || event.touches.length !== 1) return;
    suppressClickUntil.current = 0;
    // Links and images are swipeable. Leave playback and form controls alone.
    if (
      (event.target as Element).closest(
        'button, audio, video, input, textarea, select, summary, [contenteditable="true"]',
      )
    )
      return;
    // React delegates touchmove passively. Only cancel the browser's fling
    // once a one-finger right drag has taken over this specific message.
    const bubble = event.currentTarget;
    const onMove = (e: TouchEvent) => move(e, bubble);
    bubble.addEventListener('touchmove', onMove, { passive: false });
    drag.current = {
      onMove,
      finger: point.identifier,
      x: point.clientX,
      y: point.clientY,
      moving: false,
    };
  }

  function move(event: TouchEvent, bubble: HTMLElement) {
    const origin = drag.current;
    if (!origin) return;
    const point = event.touches[0];
    if (
      !onReply ||
      event.touches.length !== 1 ||
      !point ||
      point.identifier !== origin.finger
    )
      return reset(bubble);
    const dx = point.clientX - origin.x;
    const dy = Math.abs(point.clientY - origin.y);
    if (!origin.moving && Math.max(Math.abs(dx), dy) < 8) return;
    if (dx <= 0 || dy > dx * 0.8) return reset(bubble);
    if (event.cancelable) event.preventDefault();
    origin.moving = true;
    // Keep movement local to this bubble instead of re-rendering chat history.
    const distance =
      dx < threshold ? dx : threshold + Math.min(56, (dx - threshold) * 0.45);
    bubble.style.setProperty('--wa-drag-x', distance + 'px');
    bubble.dataset.replySwipe = dx >= threshold ? 'ready' : 'moving';
  }

  function finish(event: ReactTouchEvent<HTMLElement>) {
    const origin = drag.current;
    const point = event.changedTouches[0];
    if (origin?.moving && event.cancelable) event.preventDefault();
    reset(event.currentTarget);
    if (
      !origin?.moving ||
      event.touches.length ||
      !point ||
      point.identifier !== origin.finger
    )
      return;
    const dx = point.clientX - origin.x;
    if (dx >= threshold && Math.abs(point.clientY - origin.y) <= dx * 0.8)
      onReply?.();
  }

  return (
    <article
      className={className}
      data-replyable={onReply ? '' : undefined}
      onTouchStart={start}
      onTouchEnd={finish}
      onTouchCancel={(event) => reset(event.currentTarget)}
      onClickCapture={(event) => {
        if (event.detail > 0 && Date.now() < suppressClickUntil.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {children}
      {onReply && (
        <button
          type="button"
          className="wa-reply-action"
          aria-label="Reply to this message"
          title="Reply"
          onClick={onReply}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="currentColor"
          >
            <path d="M10 5 2 12l8 7v-4.5c6 0 9 1 12 5-1-7-4-10-12-10z" />
          </svg>
        </button>
      )}
    </article>
  );
}
