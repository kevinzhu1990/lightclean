import { describe, expect, it } from 'vitest'
import { classifyCleanedSize } from './clean-size-summary'

describe('cleaned size categories', () => {
  it('separates recycled file size, permanent file size, and other processed amounts', () => {
    expect(classifyCleanedSize({ totalCleaned: 40, bytesMovedToRecycleBin: 40 }, false)).toEqual({ recycled: 40, permanent: 0, other: 0 })
    expect(classifyCleanedSize({ totalCleaned: 30, bytesPermanentlyDeleted: 30 }, false)).toEqual({ recycled: 0, permanent: 30, other: 0 })
    expect(classifyCleanedSize({ totalCleaned: 15 }, true)).toEqual({ recycled: 0, permanent: 15, other: 0 })
    expect(classifyCleanedSize({ totalCleaned: 5 }, false)).toEqual({ recycled: 0, permanent: 0, other: 5 })
  })
})
