import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, stat, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { previewDuplicateImage } from './duplicate-image-preview'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
let dir: string
let file: string
const makeThumbnail = vi.fn(() => 'data:image/png;base64,AA==')

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lightclean-preview-'))
  file = join(dir, 'copy.png')
  await writeFile(file, png)
  makeThumbnail.mockClear()
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
async function groupFor(path: string) {
  const details = await stat(path)
  return [{ files: [{ path, size: details.size, lastModified: details.mtimeMs }] }] as any
}

describe('duplicate image preview', () => {
  it('returns a thumbnail only for an image in the completed scan', async () => {
    const groups = await groupFor(file)
    expect(await previewDuplicateImage(file, groups, makeThumbnail)).toBe('data:image/png;base64,AA==')
    expect(makeThumbnail).toHaveBeenCalledWith(png)
  })
  it('does not read a file outside the completed scan', async () => {
    expect(await previewDuplicateImage(file, [], makeThumbnail)).toBeNull()
    expect(makeThumbnail).not.toHaveBeenCalled()
  })
  it('refuses a file modified since the scan', async () => {
    const groups = await groupFor(file)
    await writeFile(file, Buffer.concat([png, Buffer.from('changed')]))
    expect(await previewDuplicateImage(file, groups, makeThumbnail)).toBeNull()
    expect(makeThumbnail).not.toHaveBeenCalled()
  })
  it('refuses files above the preview size limit', async () => {
    await writeFile(file, Buffer.alloc(12 * 1024 * 1024 + 1))
    expect(await previewDuplicateImage(file, await groupFor(file), makeThumbnail)).toBeNull()
    expect(makeThumbnail).not.toHaveBeenCalled()
  })
  it('refuses non-image content with an image extension', async () => {
    await writeFile(file, 'not an image')
    expect(await previewDuplicateImage(file, await groupFor(file), makeThumbnail)).toBeNull()
    expect(makeThumbnail).not.toHaveBeenCalled()
  })
  it('refuses images with excessive declared pixel dimensions', async () => {
    const large = Buffer.from(png)
    large.writeUInt32BE(100000, 16)
    large.writeUInt32BE(100000, 20)
    await writeFile(file, large)
    expect(await previewDuplicateImage(file, await groupFor(file), makeThumbnail)).toBeNull()
    expect(makeThumbnail).not.toHaveBeenCalled()
  })
})
import { symlink } from 'fs/promises'

it('rejects a file reached through a directory link', async () => {
  const link = join(dir, 'link')
  const target = join(dir, 'real')
  await (await import('fs/promises')).mkdir(target)
  await writeFile(join(target, 'copy.png'), png)
  await symlink(target, link, 'junction')
  const linkedFile = join(link, 'copy.png')
  expect(await previewDuplicateImage(linkedFile, await groupFor(linkedFile), makeThumbnail)).toBeNull()
  expect(makeThumbnail).not.toHaveBeenCalled()
})
