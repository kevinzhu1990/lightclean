import type { CleanResult } from '@shared/types'

export function classifyCleanedSize(result: Partial<CleanResult>, isRecycleBin: boolean) {
  const total = Math.max(0, result.totalCleaned || 0)
  const recycled = Math.min(total, Math.max(0, result.bytesMovedToRecycleBin || 0))
  const permanent = Math.min(total - recycled, Math.max(0, result.bytesPermanentlyDeleted ?? (isRecycleBin ? total : 0)))
  return { recycled, permanent, other: total - recycled - permanent }
}
