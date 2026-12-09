import type { CleanResult, ScanItem, ScanResult } from '@shared/types'
import { classifyCleaningTarget } from '@shared/cleaning-safety'
import { classifyCleanedSize } from './clean-size-summary'

/** Only show items already recommended by their scanner and backed by a
 * per-file scan identity. Directory-sized results lack this identity and must
 * remain in their dedicated review tool rather than the quick-clean preview. */
export function dashboardPreviewItems(result: ScanResult): ScanItem[] {
  return result.items.filter((item) =>
    item.selected && item.scanIdentity !== undefined &&
    item.safety !== 'confirm' && item.safety !== 'protected' &&
    classifyCleaningTarget(item.category, item.subcategory, item.path).level === 'recommended')
}

export function deduplicatePaths<T extends { path: string }>(items: T[], seen: Set<string>, windows: boolean): T[] {
  return items.filter((item) => {
    const path = windows ? item.path.replace(/\\/g, '/').toLowerCase() : item.path
    if (seen.has(path)) return false
    seen.add(path)
    return true
  })
}

export function toggleSelectionGroup(selected: Set<string>, keys: string[]): Set<string> {
  const next = new Set(selected)
  const allSelected = keys.every((key) => next.has(key))
  for (const key of keys) { if (allSelected) next.delete(key); else next.add(key) }
  return next
}

export function summarizeCleanResults(results: CleanResult[], scanFailures: string[]) {
  const sizes = results.map((result) => classifyCleanedSize(result, false))
  return {
    space: results.reduce((sum, r) => sum + r.totalCleaned, 0),
    recycled: sizes.reduce((sum, r) => sum + r.recycled, 0),
    permanent: sizes.reduce((sum, r) => sum + r.permanent, 0),
    unknownSize: sizes.reduce((sum, r) => sum + r.other, 0),
    files: results.reduce((sum, r) => sum + r.filesDeleted, 0),
    skipped: results.reduce((sum, r) => sum + r.filesSkipped, 0),
    failures: [...results.flatMap((r) => r.errors.map((e) => `${e.path}: ${e.reason}`)), ...scanFailures]
  }
}
