# Website Studio upload, publishing and GitHub import

The Business App website editor uploads images using `/dashboard/website/[id]/uploads/media` and publishes through a signed `website_publish` RPC. The two operations both depend on the **Business OS website schema and its private signing keys**. Image upload currently uses the website media SQL storage adapter (10 MB per file); it is **not** the site's generic R2 upload pipeline.

## Diagnosing media upload errors

In the browser Network panel, select the failed POST and read its **Response** JSON. The code, message, and requestId are safe to share with the administrator; do not share application secrets, raw database credentials or image proof payloads.

- `WEBSITE_BUILD_SIGNATURE_MISMATCH`: the Business App's private `WEBSITE_BUILD_SIGNING_KEY` and `WEBSITE_BUILD_KEY_ID` must match an active record in the **same** Supabase project's `private.website_build_keys` table. Do not log, paste, or check in key values.
- `WEBSITE_MEDIA_RPC_MISSING`: the Business App is pointing at a database without the required `website_asset_save` RPC, or PostgREST needs its schema cache refreshed. Verify the **correct project URL** and apply the documented website migrations through the normal deployment process.
- `WEBSITE_MEDIA_MIME_SCHEMA`: a check-violation response names the website MIME constraint. Review and apply `20261226205500_website_image_mime_alignment.sql` through the normal reviewed migration process for the correct project. It aligns website metadata with JPEG, PNG, WebP, AVIF, PDF and MP4; brochure uploads retain their independent WebP-only rule.
- `WEBSITE_MEDIA_CONSTRAINT`: another database validation rule rejected the upload. Use the request ID and SQLSTATE to investigate; do not bypass the constraint.
- `WEBSITE_MEDIA_QUOTA`: the tenant's website media allocation is full.
- `WEBSITE_MEDIA_PERMISSION`: recheck website membership/ownership and the `website.media.manage` permission.
- `WEBSITE_IMAGE_UNSUPPORTED`: use a valid JPEG, PNG, WebP or AVIF up to 10 MB. When the retained inspector can read dimensions, it rejects images above 40 megapixels.

Do not bypass RLS or use a `service_role` browser key to fix these errors.

## Media validation scope

The website upload route distinguishes the six existing MP4 major brands from
AVIF/AVIS before delegating image input to the shared validator. Multipart MIME
claims and filename extensions do not choose the stored MIME. Compared format
signature fields use exact bytes or byte-preserving decoding. These comparisons
do not discard high bits.

The shared image inspector preserves source bytes and reads limited format
headers. It does not decode images or validate complete image/video containers.
AVIF dimensions remain unknown, so its decoded 40 MP limit is unverified.
Unknown-dimension handling and WebP dimension-chunk parsing are unchanged by
this patch. Synthetic header tests establish classification and rejection
behavior; signed PostgreSQL fixtures establish metadata, authorization and
persistence behavior. Neither constitutes real-file decoding or hosted upload
acceptance. Keep those acceptance checks separate before production rollout.

## Diagnosing publishing

The editor must have a saved draft, the `website.page.publish` permission, and enabled features for any custom CSS/code or forms. Publish validates the document, signs an immutable build and calls `website_publish`.

- `WEBSITE_PUBLISH_RPC_MISSING`: confirm the correct Supabase project and website migrations, then refresh the PostgREST schema cache.
- `WEBSITE_BUILD_SIGNATURE_MISMATCH`: fix the same private signing-key configuration as media upload.
- `WEBSITE_PUBLISH_MISSING_ASSET`: replace the missing image, save the draft and publish again.
- `WEBSITE_CUSTOM_CODE_NOT_ENTITLED`: publish with a basic theme when available or enable the appropriate Developer Mode capabilities.
- A successful publish does not itself configure custom DNS or HTTPS. Check domain setup and the independent Websites rendering service if a published site cannot be opened publicly.

After updating Hostinger secrets or migrations, restart/redeploy the server and retry with a fresh browser session. Verify actual published versions in the correct project; a successful HTTP 200 alone is not proof that public hostname resolution works.

## GitHub pull and language support

The GitHub source browser can **read and download** many text languages from a public repository, including TSX, JSX, PHP, Python, Java and Go. Source inspection does not execute, host or synchronize that code.

Static HTML pages may also be imported as new, private `/git-*` drafts from the repository root or conventional `pages/`, `dist/`, `build/`, `out/`, and `public/` paths. The sanitizer deliberately removes scripts and unsupported/external assets; review the result in the editor before publishing. If the repository is a React/Next.js/Astro/Vite app, first produce and commit its static HTML export. PHP, Python, and other server backends require separate runtime hosting; never run untrusted GitHub repository scripts on the multi-tenant Business App server.
