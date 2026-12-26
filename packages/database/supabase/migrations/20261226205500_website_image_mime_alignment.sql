begin;

-- Match the existing website image signature validator. Brochure uploads keep
-- their independent WebP-only validation in public.brochure_media.
alter table public.website_assets
  drop constraint website_assets_mime_check;
alter table public.website_assets
  add constraint website_assets_mime_check
  check (mime in (
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/avif',
    'application/pdf',
    'video/mp4'
  ));

commit;
