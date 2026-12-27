'use client';
/* eslint-disable @next/next/no-img-element -- Retained image previews use native object URLs and bounded inline PNG/JPEG data. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readCompanySettingsImage } from './company-settings-attachment';
import {
  COMPANY_SETTINGS_IMAGE_FIELDS,
  type CompanySettingsAttachments,
  type CompanySettingsBrandingForm,
  type CompanySettingsImageField,
} from './company-settings-types';
const labels: Record<CompanySettingsImageField, string> = {
  logoDataUri: 'Company logo',
  coverImageDataUri: 'Quotation cover image',
  detailImageDataUri: 'Quotation detail image',
  materialsImageDataUri: 'Quotation materials image',
};
type ImagesProps = {
  organizationId: string;
  values: CompanySettingsBrandingForm;
  attachments: CompanySettingsAttachments;
  archive?: string;
  disabled?: boolean;
  readOnly?: boolean;
  importImage?: (field: CompanySettingsImageField, file: File) => Promise<void>;
  prepareImage?: (field: CompanySettingsImageField) => Promise<void>;
  clearImage?: (field: CompanySettingsImageField) => Promise<void>;
};
export function CompanySettingsImages(props: ImagesProps) {
  return (
    <RetainedImages
      key={JSON.stringify([
        props.organizationId,
        props.attachments,
        props.archive,
      ])}
      {...props}
    />
  );
}
function RetainedImages({
  organizationId,
  values,
  attachments,
  archive,
  disabled = false,
  readOnly = false,
  importImage,
  prepareImage,
  clearImage,
}: ImagesProps) {
  const [message, setMessage] = useState(''),
    [preview, setPreview] = useState<{
      field: CompanySettingsImageField;
      url: string;
      name: string;
    } | null>(null);
  const [busy, setBusy] = useState(false),
    live = useRef(false),
    stamp = JSON.stringify([organizationId, attachments, archive]);
  const latest = useRef(stamp);
  useLayoutEffect(() => {
    latest.current = stamp;
  }, [stamp]);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const show = async (field: CompanySettingsImageField) => {
    const image = attachments[field];
    if (!image?.complete || busy) return;
    const pinned = stamp;
    setBusy(true);
    setMessage('');
    try {
      const file = await readCompanySettingsImage(
        { organizationId, key: 'branding' },
        field,
        image,
        archive,
      );
      if (live.current && latest.current === pinned)
        setPreview({ field, url: URL.createObjectURL(file), name: file.name });
    } catch (error) {
      if (live.current && latest.current === pinned)
        setMessage(
          error instanceof Error
            ? error.message
            : 'The original image remains retained.',
        );
    } finally {
      if (live.current) setBusy(false);
    }
  };
  return (
    <section aria-label="Retained branding images">
      <h4>Quotation images</h4>
      <p>
        Each selected original is saved on this phone before its smaller
        quotation copy is prepared.
      </p>
      {COMPANY_SETTINGS_IMAGE_FIELDS.map((field) => {
        const image = attachments[field],
          uri = values[field];
        return (
          <section key={field} className="us-card">
            <h5>{labels[field]}</h5>
            {/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(uri) && (
              <img
                src={uri}
                alt={labels[field] + ' quotation copy'}
                style={{ maxWidth: 220, maxHeight: 150 }}
              />
            )}
            {!uri && <p>No prepared quotation image.</p>}
            {image && (
              <p>
                Original: {image.name} · {image.bytes.toLocaleString()} of{' '}
                {image.byteSize.toLocaleString()} bytes retained.{' '}
                {image.preparedHash
                  ? 'Quotation copy prepared.'
                  : image.complete
                    ? 'Ready to prepare.'
                    : 'Reselect the same original to finish import.'}
              </p>
            )}
            {!readOnly && (
              <div className="pv2-actions">
                <label>
                  {image && !image.complete
                    ? 'Finish or replace original image'
                    : 'Choose original image'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    disabled={disabled || busy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) void importImage?.(field, file);
                    }}
                  />
                </label>
                {image?.complete && (
                  <button
                    type="button"
                    disabled={disabled || busy}
                    onClick={() => {
                      void prepareImage?.(field);
                    }}
                  >
                    Prepare {labels[field].toLowerCase()}
                  </button>
                )}
                {(uri || image) && (
                  <button
                    type="button"
                    disabled={disabled || busy}
                    onClick={() => {
                      void clearImage?.(field);
                    }}
                  >
                    Clear selected {labels[field].toLowerCase()}
                  </button>
                )}
              </div>
            )}
            {image?.complete && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void show(field);
                }}
              >
                Review original {labels[field].toLowerCase()}
              </button>
            )}
          </section>
        );
      })}
      {message && <p role="status">{message}</p>}
      {preview && (
        <figure>
          <img
            src={preview.url}
            alt={'Original ' + labels[preview.field].toLowerCase()}
            style={{ maxWidth: '100%', maxHeight: 500 }}
          />
          <figcaption>
            {preview.name} ·{' '}
            <a href={preview.url} download={preview.name}>
              Save original image
            </a>
          </figcaption>
        </figure>
      )}
    </section>
  );
}
