import { describe, expect, it } from 'vitest'
import { filterAndSortDuplicateGroups } from './duplicate-groups'
import type { DuplicateGroup } from '@shared/types'

const groups: DuplicateGroup[] = [
  { hash: 'a', fullHash: 'a', fileSize: 2, reclaimableSpace: 4, files: [
    { path: 'D:/照片/原件.jpg', size: 2, lastModified: 1, isReference: true },
    { path: 'D:/下载/副本.jpg', size: 2, lastModified: 2 }
  ] },
  { hash: 'b', fullHash: 'b', fileSize: 7, reclaimableSpace: 7, files: [
    { path: 'D:/文档/合同.pdf', size: 7, lastModified: 3 },
    { path: 'D:/备份/合同.pdf', size: 7, lastModified: 4 }
  ] }
]

describe('duplicate results', () => {
  it('filters case-insensitively while keeping every copy in matching groups', () => {
    const result = filterAndSortDuplicateGroups(groups, '.JPG', 'largest')
    expect(result).toHaveLength(1)
    expect(result[0].files).toHaveLength(2)
    expect(result[0].files[0].isReference).toBe(true)
  })

  it('sorts a copy by estimated duplicate size without changing the scan results', () => {
    expect(filterAndSortDuplicateGroups(groups, '', 'largest').map((group) => group.hash)).toEqual(['b', 'a'])
    expect(groups.map((group) => group.hash)).toEqual(['a', 'b'])
  })
})
