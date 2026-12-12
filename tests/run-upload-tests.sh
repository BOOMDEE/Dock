#!/usr/bin/env bash
set -euo pipefail
out="$(mktemp -d /tmp/dock-upload-tests.XXXXXX)"
trap 'rm -rf "$out"' EXIT
NODE_PATH="${PWD}/node_modules" npx tsc src/utils/uploadServer.ts src/utils/pathQuery.ts src/utils/searchVisibility.ts src/utils/publicUploads.ts src/utils/displayName.ts src/utils/folderManifest.ts src/pages/api/upload/index.ts tests/uploadValidation.test.ts tests/uploadSecurity.test.ts tests/uploadAbort.test.ts tests/pathQuery.test.ts tests/downloadPreview.test.ts tests/publicUploads.test.ts tests/displayName.test.ts tests/folderManifest.test.ts --target es2020 --module commonjs --esModuleInterop --skipLibCheck --outDir "$out"
NODE_PATH="${PWD}/node_modules" node "$out/tests/uploadValidation.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/uploadSecurity.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/uploadAbort.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/pathQuery.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/downloadPreview.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/publicUploads.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/displayName.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/folderManifest.test.js"
printf '%s\n' 'upload and directory unit tests passed'
