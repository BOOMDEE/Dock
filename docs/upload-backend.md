# Dock upload backend

This worktree adds anonymous uploads backed by a separate private S3-compatible bucket. The existing `R2_*` read-only configuration and bucket are not used for writes. Configure a bucket-scoped Object Read & Write credential only through server-side variables:

- `UPLOAD_R2_ACCOUNT_ID` (or `UPLOAD_R2_ENDPOINT`)
- `UPLOAD_R2_ENDPOINT` (HTTPS S3 endpoint override)
- `UPLOAD_R2_ACCESS_KEY_ID`
- `UPLOAD_R2_SECRET_ACCESS_KEY`
- `UPLOAD_R2_BUCKET` (defaults to `dock-uploads`)
- `UPLOAD_R2_REGION` (defaults to `auto`)

The bucket should remain private and should not have a development URL or public bucket policy enabled. The browser receives only short-lived SigV4 URLs for individual multipart `PUT` parts; it never receives credentials or an unbounded S3 URL. Downloads always go through `/api/upload/download`.

## API flow

1. `POST /api/upload` with `{ action: "initiate", mode: "regular" | "everyonedrop", filename, contentType }` creates an unpredictable key and multipart upload. Regular uploads are limited to 10 MiB; everyonedrop uploads are limited to 2 GiB. The response includes an 8 MiB part size.
2. `POST /api/upload` with `{ action: "part-urls", key, uploadId, partNumbers }` returns a presigned `PUT` URL per requested part. The client must upload directly to R2 and retain each returned `ETag`.
3. `POST /api/upload` with `{ action: "complete", key, uploadId, parts: [{ PartNumber, ETag }] }` verifies the server-side `ListParts` result and sums actual stored part sizes before completion. It then verifies the final `HeadObject` size; client-provided size and ETags are never trusted.
4. Share `/api/upload/download?key=...`. Everyonedrop objects carry an untrusted-to-client, server-written expiry metadata value and are rejected with `410` after exactly 24 hours from successful completion. Physical deletion is intentionally asynchronous and is not promised by this route.

Everyonedrop objects use the `everyonedrop/` prefix. Configure a one-day lifecycle rule for that prefix and a separate incomplete-multipart-upload cleanup rule in R2. Lifecycle cleanup is best effort; authorization is enforced independently on every download. Regular objects use `uploads/` and remain available through the route permanently.

The API has bounded JSON bodies and validates key shape, upload mode, part numbers, duplicate parts, part-count limits, and safe filename metadata. This is anonymous internet-facing functionality, so deploy platform/WAF rate limits and request/body limits as an additional control. Any in-memory limiter would be process-local and is deliberately not presented as a global control.

## Dependency note

The repository already includes `@aws-sdk/client-s3`. It does not declare `@aws-sdk/s3-request-presigner`, and this implementation therefore uses a local SigV4 presigner based on Node `crypto` rather than modifying the shared `package.json`. If the deployment standard requires the official presigner package, add it as a direct dependency in the integration branch and replace `presignS3Url`; do not reuse the read-only credential.

## Public regular-upload listing
`GET /api/upload/list` is the read-only Dock entry point for completed regular uploads. It always uses the server-side `uploads/` prefix, returns at most 50 items per page, and never accepts a caller-controlled prefix; `everyonedrop/` is intentionally excluded. The UI exposes this list below the upload panel without changing the original Dock file browser.

The upload bucket's CORS policy must allow the Dock origin to `PUT` the short-lived part URLs and expose the `ETag` response header. For example, allow only the deployed Dock origin, methods `PUT`, and headers needed by the presigned request; do not use `*` with credentials or make the bucket public. If `ETag` is not exposed, the browser cannot complete the multipart upload even though the part itself was stored.
