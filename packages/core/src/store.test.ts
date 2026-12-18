import { expect, test } from 'bun:test'
import { deleteKeys, mapLimit, type BucketLike } from './store'

test('mapLimit starts nothing new after a failure', async () => {
  const started: number[] = []
  const run = mapLimit([0, 1, 2, 3, 4, 5], 2, async (n) => {
    started.push(n)
    await Promise.resolve()
    if (n === 0) throw new Error('boom')
  })
  await expect(run).rejects.toThrow('boom')
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(started.length).toBeLessThan(4)
})

test('deleteKeys stays within R2’s limit per call', async () => {
  const sizes: number[] = []
  const bucket = {
    delete: async (keys: string[]) => void sizes.push(keys.length),
  } as unknown as BucketLike
  await deleteKeys(
    bucket,
    Array.from({ length: 2001 }, (_, i) => String(i)),
  )
  expect(sizes).toEqual([1000, 1000, 1])
})
