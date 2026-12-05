# Dock upload backend

This worktree adds anonymous uploads backed by a separate private S3-compatible bucket. The existing `R2_*` read-only configuration and bucket are not used for writes. Configure a bucket-scoped Object Read & Write credential only through server-side variables, plus a high-entropy `UPLOAD_SESSION_SECRET`:

- `UPLOAD_R2_ACCOUNT_ID` (or `UPLOAD_R2_ENDPOINT`)
- `UPLOAD_R2_ENDPOINT` (HTTPS S3 endpoint override)
- `UPLOAD_R2_ACCESS_KEY_ID`
- `UPLOAD_R2_SECRET_ACCESS_KEY`
- `UPLOAD_R2_BUCKET` (defaults to `dock-uploads`)
- `UPLOAD_R2_REGION` (defaults to `auto`)
- `UPLOAD_SESSION_SECRET` (required; never expose it to the browser)

The bucket should remain private and should not have a development URL or public bucket policy enabled. The browser receives only short-lived SigV4 URLs for individual multipart `PUT` parts; it never receives credentials or an unbounded S3 URL. Downloads always go through `/api/upload/download` and are marked `Cache-Control: no-store`.

## API flow

1. `POST /api/upload` with `{ action: "initiate", mode: "regular" | "everyonedrop", filename, contentType, expectedLength }` creates an unpredictable key and multipart upload. `expectedLength` is required, must be an integer at least 1, and must be no greater than 10 MiB for regular uploads or 2 GiB for everyonedrop. The response includes `partSize`, `partCount`, `expectedLength`, `key`, `uploadId`, and an HMAC-signed `sessionToken`.
2. `POST /api/upload` with `{ action: "part-urls", sessionToken, key, uploadId, partNumbers }` returns one presigned `PUT` URL per requested planned part. The browser requests the next part immediately before uploading it; the endpoint rejects requests larger than a small batch of four, so it never exposes a full-file URL plan. The token binds key, upload ID, mode, exact total length, and expiry. Each URL signs `content-length` and returns the exact required `contentLength`; the client must send that header and retain each returned `ETag`. Part numbers outside the plan are rejected.
3. `POST /api/upload` with `{ action: "complete", sessionToken, key, uploadId, parts: [{ PartNumber, ETag }] }` verifies the server-side `ListParts` result, exact ETags, exact per-part sizes, exact planned part set, and final `HeadObject` size before returning success. Client-provided size is never trusted. A rejected or exceptional completion calls `AbortMultipartUpload` best-effort.
4. `POST /api/upload` with `{ action: "abort", sessionToken }` cancels an unfinished upload. The token is verified before aborting.
5. Share `/api/upload/download?key=...`. The server first performs `HeadObject`, validates the server-written EveryoneDrop expiry, then returns a `307` to a read-only, short-lived R2 `GetObject` presigned URL. The proxy never streams the 2 GiB body through the Vercel function; responses are `Cache-Control: no-store` and include signed content type and safe attachment disposition. EveryoneDrop objects are rejected fail-closed at `Date.now() >= expiresAt`, exactly 24 hours later. If the remaining lifetime is below one-second signing precision, URL generation fails closed. Missing or malformed expiry is rejected. Physical deletion is intentionally asynchronous and is not promised by this route.

Everyonedrop objects use the `everyonedrop/` prefix. Configure a one-day lifecycle rule for that prefix and a separate incomplete-multipart-upload cleanup rule in R2. Lifecycle cleanup is best effort; authorization is enforced independently on every download. Regular objects use `uploads/` and remain available through the route permanently.

The API has bounded JSON bodies and validates key shape, session signatures, upload mode, expected size, part numbers, duplicate parts, and safe filename metadata. This is anonymous internet-facing functionality, so deploy platform/WAF rate limits and request/body limits as an additional control. Any in-memory limiter would be process-local and is deliberately not presented as a global control. Global rate limiting remains an external WAF responsibility.

## SigV4 and R2 verification status

The local presigner hashes the canonical request with SHA-256 (not an empty-key HMAC), and signs `content-length;host`. This branch includes deterministic unit coverage for the canonical hash, token expiry/tamper rejection, size boundaries, and part planning. It does **not** claim a real R2 interoperability test: a staging R2 test must still confirm that R2 accepts browser multipart `PUT` requests with the signed `Content-Length` header and that the exact `ListParts` sizes are reported as expected. That test is an external deployment gate.

The API changes are intentionally explicit: `expectedLength` is now required at initiate, `sessionToken` is required for part URL/complete/abort, part URL responses include `contentLength`, and `abort` is a new action. Existing key/uploadId fields remain in responses and requests for frontend compatibility but are checked against the signed session.
