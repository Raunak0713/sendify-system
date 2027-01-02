import { expect, test, vi } from "vitest"
import { retryConflicts } from "../convex/retryConflicts"

const conflict = () => new Error('Documents read from or written to the "owners" table changed while this mutation was being run and on every subsequent retry.')
const quickly = { retries: 2, firstDelayMs: 1 }

test("repeats only a send that lost to concurrent writes, and gives up after the last retry", async () => {
  const recovers = vi.fn().mockRejectedValueOnce(conflict()).mockRejectedValueOnce(conflict()).mockResolvedValue("accepted")
  await expect(retryConflicts(recovers, quickly)).resolves.toBe("accepted")
  expect(recovers).toHaveBeenCalledTimes(3)

  const persists = vi.fn().mockRejectedValue(conflict())
  await expect(retryConflicts(persists, quickly)).rejects.toThrow("changed while")
  expect(persists).toHaveBeenCalledTimes(3)

  // The outcome of any other failure is unknown, so repeating it could send twice.
  const unknown = vi.fn().mockRejectedValue(new Error("Connection lost"))
  await expect(retryConflicts(unknown, quickly)).rejects.toThrow("Connection lost")
  expect(unknown).toHaveBeenCalledOnce()
})
