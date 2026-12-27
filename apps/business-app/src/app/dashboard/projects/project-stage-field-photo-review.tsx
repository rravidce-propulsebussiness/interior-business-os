'use client';

import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readProjectStageFieldAttachment } from './project-stage-field-attachment';
import type { ProjectStageFieldAttachment } from './project-stage-field-model';
import type { ProjectStageFieldIdentity } from './project-stage-field-native';

export function ProjectStageFieldPhotoReview({
  identity,
  attachment,
  archive,
}: {
  identity: ProjectStageFieldIdentity;
  attachment: ProjectStageFieldAttachment;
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
      const file = await readProjectStageFieldAttachment(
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
        View retained field photo
      </button>
      {!attachment.complete && (
        <p>
          The partial original photograph remains saved with its field command.
        </p>
      )}
      {image && (
        <>
          <Image
            src={image}
            width={800}
            height={600}
            unoptimized
            alt="Original retained field photograph"
            style={{ maxWidth: '100%', height: 'auto' }}
          />
          <button type="button" onClick={() => setImage(null)}>
            Close field photo preview
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
