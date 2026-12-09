import { beforeEach, expect, it, vi } from 'vitest'
import { shell } from 'electron'
import { lstat, rm, stat, open, readdir } from 'fs/promises'
import { cleanItems, safeDelete } from './file-utils'

vi.mock('electron', () => ({ shell: { trashItem: vi.fn() } }))
vi.mock('fs/promises', () => ({
  lstat: vi.fn(async () => ({ isSymbolicLink: () => false })),
  rm: vi.fn(async () => {}), stat: vi.fn(), readdir: vi.fn(), open: vi.fn(), writeFile: vi.fn(),
}))
const settings = vi.hoisted(() => ({ cleaner: { secureDelete: false } }))
vi.mock('./settings-store', () => ({ getSettings: () => settings }))
vi.mock('./scan-cache', () => ({ getCachedItems: () => [{
  id: 'cache', path: 'cache.tmp', size: 12, safety: 'recommended', category: 'system',
}] }))

beforeEach(() => {
  vi.resetAllMocks()
  settings.cleaner.secureDelete = false
})

it.each(['EPERM', 'EACCES'])('reports %s as a permission failure and offers elevation', async (code) => {
  vi.mocked(shell.trashItem).mockRejectedValue({ code })
  expect((await safeDelete('cache.tmp')).reason).toBe('permission-denied')
  expect((await cleanItems(['cache'])).needsElevation).toBe(true)
  expect(rm).not.toHaveBeenCalled()
})

it('keeps file-lock errors distinct from permissions', async () => {
  vi.mocked(shell.trashItem).mockRejectedValue({ code: 'EBUSY' })
  expect((await safeDelete('cache.tmp')).reason).toBe('in-use')
})

it('never falls back to permanent deletion when recycling fails', async () => {
  vi.mocked(shell.trashItem).mockRejectedValue({ code: 'ENOTSUP', message: 'No recycle support' })
  expect((await safeDelete('cache.tmp')).success).toBe(false)
  expect(rm).not.toHaveBeenCalled()
})

it('does not report an already missing file as deleted', async () => {
  vi.mocked(lstat).mockRejectedValue({ code: 'ENOENT' })
  expect(await safeDelete('cache.tmp')).toMatchObject({ success: false, reason: '文件不存在，请重新扫描' })
  const result = await cleanItems(['cache'])
  expect(result).toMatchObject({ totalCleaned: 0, filesDeleted: 0, filesSkipped: 1 })
})

it('moves files to the recycle bin without overwriting when secure deletion is enabled', async () => {
  settings.cleaner.secureDelete = true
  expect(await safeDelete('cache.tmp', 'recycle')).toMatchObject({ success: true })
  expect(shell.trashItem).toHaveBeenCalledWith('cache.tmp')
  expect(stat).not.toHaveBeenCalled()
  expect(rm).not.toHaveBeenCalled()
})

it('does not delete a file when the requested secure overwrite fails', async () => {
  settings.cleaner.secureDelete = true
  vi.mocked(stat).mockRejectedValueOnce(new Error('overwrite failed'))
  vi.mocked(lstat).mockImplementationOnce(async () => ({ isSymbolicLink: () => false }) as any)
  vi.mocked(lstat).mockRejectedValueOnce(new Error('overwrite failed'))
  const result = await safeDelete('cache.tmp', 'permanent')
  expect(result.success).toBe(false)
  expect(result.reason).toContain('覆盖')
  expect(rm).not.toHaveBeenCalled()
})

it('reports logical file size separately for recyclable and permanent operations', async () => {
  const recycled = await cleanItems(['cache'], undefined, 'recycle')
  expect(recycled).toMatchObject({ totalCleaned: 12, bytesMovedToRecycleBin: 12, bytesPermanentlyDeleted: 0 })
  const deleted = await cleanItems(['cache'], undefined, 'permanent')
  expect(deleted).toMatchObject({ totalCleaned: 12, bytesMovedToRecycleBin: 0, bytesPermanentlyDeleted: 12 })
})

it('does not delete a file if an overwrite write makes no progress', async () => {
  settings.cleaner.secureDelete = true
  vi.mocked(lstat).mockResolvedValue({ isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true, size: 8 } as any)
  vi.mocked(open).mockResolvedValue({ write: vi.fn().mockResolvedValue({ bytesWritten: 0 }), datasync: vi.fn(), close: vi.fn() } as any)
  const result = await safeDelete('cache.tmp', 'permanent')
  expect(result.success).toBe(false)
  expect(rm).not.toHaveBeenCalled()
})

it('does not follow symbolic links found inside a directory during secure deletion', async () => {
  settings.cleaner.secureDelete = true
  vi.mocked(lstat)
    .mockResolvedValueOnce({ isSymbolicLink: () => false } as any)
    .mockResolvedValueOnce({ isSymbolicLink: () => false, isDirectory: () => true } as any)
    .mockResolvedValueOnce({ isSymbolicLink: () => true } as any)
  vi.mocked(readdir).mockResolvedValue([{ name: 'linked' }] as any)
  const result = await safeDelete('folder', 'permanent')
  expect(result.success).toBe(false)
  expect(rm).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})
