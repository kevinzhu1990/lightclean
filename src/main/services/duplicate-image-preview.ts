import { constants } from 'fs'
import { lstat, open, realpath } from 'fs/promises'
import { dirname, extname, isAbsolute, resolve } from 'path'
import type { DuplicateGroup } from '../../shared/types'

const MAX_BYTES = 12 * 1024 * 1024
const MAX_PIXELS = 16_000_000
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function normalized(path: string): string {
  const value = resolve(path)
  return process.platform === 'win32' ? value.toLowerCase() : value
}

// Read dimensions before passing untrusted bytes to a decoder. This limits
// decompression-bomb exposure in addition to the on-disk size limit.
function dimensions(buffer: Buffer, ext: string): { width: number; height: number } | null {
  if (ext === '.png') {
    if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE) || buffer.readUInt32BE(8) !== 13 || buffer.toString('ascii', 12, 16) !== 'IHDR') return null
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if ((ext !== '.jpg' && ext !== '.jpeg') || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null
  let position = 2
  while (position + 3 < buffer.length) {
    if (buffer[position++] !== 0xff) return null
    while (position < buffer.length && buffer[position] === 0xff) position++
    const marker = buffer[position++]
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (position + 2 > buffer.length) return null
    const length = buffer.readUInt16BE(position)
    if (length < 2 || position + length > buffer.length) return null
    if (SOF_MARKERS.has(marker)) {
      if (length < 8) return null
      return { height: buffer.readUInt16BE(position + 3), width: buffer.readUInt16BE(position + 5) }
    }
    position += length
  }
  return null
}

// Only current completed-scan entries are eligible; reference originals are
// previewable, but never opened for writing. Canonical path equality rejects
// symlinks and junctions (including parent directories).
export async function previewDuplicateImage(filePath: unknown, groups: DuplicateGroup[], thumbnail: (bytes: Buffer) => string | null): Promise<string | null> {
  if (typeof filePath !== 'string' || !isAbsolute(filePath)) return null
  const ext = extname(filePath).toLowerCase()
  if (!['.png', '.jpg', '.jpeg'].includes(ext)) return null
  const path = normalized(filePath)
  const scanned = groups.flatMap(group => group.files).find(file => normalized(file.path) === path)
  if (!scanned || scanned.size <= 0 || scanned.size > MAX_BYTES) return null
  try {
    const canonical = normalized(await realpath(filePath))
    let component = resolve(filePath)
    while (true) {
      if ((await lstat(component)).isSymbolicLink()) return null
      const parent = dirname(component)
      if (parent === component) break
      component = parent
    }
    const entry = await lstat(filePath)
    if (!entry.isFile() || entry.isSymbolicLink() || entry.size !== scanned.size || entry.mtimeMs !== scanned.lastModified) return null
    const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const before = await handle.stat()
      if (!before.isFile() || before.size !== scanned.size || before.mtimeMs !== scanned.lastModified || before.dev !== entry.dev || before.ino !== entry.ino) return null
      const bytes = Buffer.alloc(before.size)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) return null
        offset += bytesRead
      }
      const after = await handle.stat()
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || normalized(await realpath(filePath)) !== canonical) return null
      const size = dimensions(bytes, ext)
      if (!size || !size.width || !size.height || size.width * size.height > MAX_PIXELS) return null
      return thumbnail(bytes)
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
