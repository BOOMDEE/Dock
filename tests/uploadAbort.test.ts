import assert from 'assert'
import { abortMultipartUpload } from '../src/pages/api/upload/index'

const baseConfig = { bucket: 'bucket', endpoint: 'https://example.com', region: 'auto', accessKeyId: 'id', secretAccessKey: 'secret' }

void (async () => {
  let sent = 0
  const successfulConfig = { ...baseConfig, client: { send: async () => { sent += 1 } } } as never
  assert.equal(await abortMultipartUpload(successfulConfig, 'uploads/key', 'upload-id'), true)
  assert.equal(sent, 1)

  const failedConfig = { ...baseConfig, client: { send: async () => { throw new Error('network') } } } as never
  assert.equal(await abortMultipartUpload(failedConfig, 'uploads/key', 'upload-id'), false)
})()
