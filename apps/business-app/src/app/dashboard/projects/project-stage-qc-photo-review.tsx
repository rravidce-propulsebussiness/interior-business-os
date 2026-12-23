'use client';

import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readProjectStageQcAttachment } from './project-stage-qc-attachment';
import type { ProjectStageQcAttachment } from './project-stage-qc-model';
import type { ProjectStageQcIdentity } from './project-stage-qc-native';

export function ProjectStageQcPhotoReview({
  identity,
  attachment,
  archive,
}: {
  identity: ProjectStageQcIdentity;
  attachment: ProjectStageQcAttachment;
  archive?: string | undefined;
}) {
  const working = useRef(false);
  const live = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [image, setImage] = useState<string | null>(null);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image);
    },
    [image],
  );
  const read = async () => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      const file = await readProjectStageQcAttachment(
        identity,
        attachment,
        archive,
      );
      if (live.current) setImage(URL.createObjectURL(file));
    } catch (error) {
      if (live.current) {
        setImage(null);
        setMessage(
          error instanceof Error
            ? error.message
            : 'The original retained photograph could not be verified.',
        );
      }
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <section>
      <button
        type="button"
        disabled={busy || !attachment.complete}
        onClick={() => {
          void read();
        }}
      >
        View retained inspection photo
      </button>
      {!attachment.complete && (
        <p>
          The partial original photograph remains saved with its inspection.
        </p>
      )}
      {image && (
        <>
          <Image
            src={image}
            width={800}
            height={600}
            unoptimized
            alt="Original retained inspection photograph"
            style={{ maxWidth: '100%', height: 'auto' }}
          />
          <button type="button" onClick={() => setImage(null)}>
            Close inspection photo preview
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
