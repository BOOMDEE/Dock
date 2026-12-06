import assert from 'node:assert/strict'
import { decodePathForDisplay, getDisplayName, getDisplayPath } from '../src/utils/displayName'

assert.equal(getDisplayName('report.pdf'), 'report')
assert.equal(getDisplayName('archive.tar.gz'), 'archive.tar')
assert.equal(getDisplayName('.env'), '.env')
assert.equal(getDisplayName('.config.json'), '.config')
assert.equal(getDisplayName('trailing.'), 'trailing.')
assert.equal(getDisplayName('no-extension'), 'no-extension')
assert.equal(getDisplayName('folder.with.dots', true), 'folder.with.dots')
assert.equal(getDisplayName(`${'a'.repeat(240)}.txt`), 'a'.repeat(240))

const encodedPath = '/folder%20name/report%20%23%20final.pdf'
assert.equal(getDisplayPath(encodedPath), '/folder name/report # final.pdf')
assert.equal(getDisplayPath(encodedPath, true), '/folder name/report # final')
assert.equal(getDisplayPath('/folder.with.dots/archive.zip', false), '/folder.with.dots/archive.zip')
assert.equal(decodePathForDisplay('/literal%name'), '/literal%name')
assert.equal(getDisplayPath('/dot./.env/trailing.'), '/dot./.env/trailing.')

console.log('display name/path edge cases passed')
