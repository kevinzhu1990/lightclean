import { describe, expect, it } from 'vitest'
import { summarizeCleanResults, toggleSelectionGroup, deduplicatePaths, dashboardPreviewItems } from './dashboard-clean'
import type { ScanItem, ScanResult } from '@shared/types'

describe('dashboard preview safety', () => {
  const item: ScanItem = {
    id: 'cache', path: '/Users/example/Library/Caches/app/cache.dat', size: 100,
    category: 'app', subcategory: 'Other App Cache - example', lastModified: 1, selected: true,
    scanIdentity: { root: '/Users/example/Library/Caches/app', realPath: '/Users/example/Library/Caches/app/cache.dat', size: 100, modified: 1, ino: 10, dev: 1 }
  }
  const result = (candidate: ScanItem): ScanResult => ({ category: candidate.category, subcategory: candidate.subcategory, items: [candidate], itemCount: 1, totalSize: candidate.size })

  it('keeps scan results marked for human review out of the default preview even when their name contains Cache', () => {
    expect(dashboardPreviewItems(result({ ...item, safety: 'confirm', selected: false }))).toEqual([])
  })

  it('excludes items without a per-file identity, such as directory-level game caches', () => {
    expect(dashboardPreviewItems(result({ ...item, category: 'gaming', subcategory: 'Game Cache', scanIdentity: undefined }))).toEqual([])
  })

  it('keeps a recommended single file with a verified identity available for preview', () => {
    expect(dashboardPreviewItems(result(item))).toEqual([item])
  })
})

describe('dashboard clean reporting', () => {
  it('keeps successful files, skipped files and failures distinct', () => {
    const summary = summarizeCleanResults([
      { totalCleaned: 100, bytesMovedToRecycleBin: 100, filesDeleted: 2, filesSkipped: 1, errors: [{ path: 'locked', reason: 'in-use' }], needsElevation: false },
      { totalCleaned: 20, bytesPermanentlyDeleted: 20, filesDeleted: 1, filesSkipped: 0, errors: [], needsElevation: false }
    ], ['scan failed'])
    expect(summary).toEqual({ space: 120, recycled: 100, permanent: 20, unknownSize: 0, files: 3, skipped: 1, failures: ['locked: in-use', 'scan failed'] })
  })
})

it('does not select the same Windows path twice across scanner categories', () => {
  const seen = new Set<string>()
  const first = [{ path: 'C:\\Temp\\Example.tmp' }]
  const second = [{ path: 'c:/temp/example.tmp' }, { path: 'c:/temp/other.tmp' }]
  expect(deduplicatePaths(first, seen, true)).toEqual(first)
  expect(deduplicatePaths(second, seen, true)).toEqual([second[1]])
})

describe('dashboard group selection', () => {
  it('clears only that group when all its items are selected', () => {
    expect([...toggleSelectionGroup(new Set(['a', 'b', 'outside']), ['a', 'b'])]).toEqual(['outside'])
  })
  it('selects the whole group if it was partially selected', () => {
    expect([...toggleSelectionGroup(new Set(['a', 'outside']), ['a', 'b'])]).toEqual(['a', 'outside', 'b'])
  })
})
