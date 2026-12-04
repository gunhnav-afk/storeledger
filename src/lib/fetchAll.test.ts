import { describe, expect, it } from 'vitest'
import { fetchAll } from './fetchAll'

function pagedSource(total: number, failOffset?: number) {
  const calls: Array<[number, number]> = []
  const rows = Array.from({ length: total }, (_, i) => ({ id: i + 1 }))
  const page = async (from: number, to: number) => {
    calls.push([from, to])
    if (failOffset !== undefined && from === failOffset) {
      return { data: null, error: new Error('page load failed') }
    }
    return { data: rows.slice(from, to + 1), error: null }
  }
  return { calls, page }
}

describe('fetchAll', () => {
  it('đọc trọn vẹn các mốc biên 0, 999, 1000 và 1001 dòng', async () => {
    for (const total of [0, 999, 1000, 1001, 2500]) {
      const { calls, page } = pagedSource(total)
      const result = await fetchAll(page)
      expect(result).toHaveLength(total)
      expect(result.at(-1)?.id).toBe(total === 0 ? undefined : total)
      const expectedPages = Math.floor(total / 1000) + 1
      expect(calls).toHaveLength(expectedPages)
    }
  })

  it('ném lỗi ngay nếu trang sau thất bại thay vì trả tổng thiếu', async () => {
    const { page } = pagedSource(1001, 1000)
    await expect(fetchAll(page)).rejects.toThrow('page load failed')
  })
})
