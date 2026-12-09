import type { DuplicateGroup } from '@shared/types'

export function filterAndSortDuplicateGroups(groups: DuplicateGroup[], query: string, sort: 'largest' | 'scan'): DuplicateGroup[] {
  const needle = query.trim().toLocaleLowerCase()
  const filtered = groups.filter((group) => !needle || group.files.some((file) => file.path.toLocaleLowerCase().includes(needle)))
  return sort === 'largest' ? filtered.sort((a, b) => b.reclaimableSpace - a.reclaimableSpace) : filtered
}
