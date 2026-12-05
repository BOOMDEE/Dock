#!/usr/bin/env bash
set -euo pipefail
out="$(mktemp -d /tmp/dock-upload-tests.XXXXXX)"
NODE_PATH="${PWD}/node_modules" npx tsc src/utils/uploadServer.ts tests/uploadValidation.test.ts tests/uploadSecurity.test.ts --target es2020 --module commonjs --esModuleInterop --skipLibCheck --outDir "$out"
NODE_PATH="${PWD}/node_modules" node "$out/tests/uploadValidation.test.js"
NODE_PATH="${PWD}/node_modules" node "$out/tests/uploadSecurity.test.js"
printf '%s\n' 'upload unit tests passed'
