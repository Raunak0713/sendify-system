import { expect, it } from "vitest"
import { formatRelativeTime } from "./relative-time"

it.each([
  ["2027-01-02T11:59:40", "Just now"],
  ["2027-01-02T12:00:30", "Just now"],
  ["2027-01-02T11:14:00", "46 min ago"],
  ["2027-01-02T08:30:00", "3 hr ago"],
  ["2027-01-01T23:30:00", "Yesterday"],
  ["2027-01-01T00:10:00", "Yesterday"],
  ["2026-12-31T23:59:00", "31 Dec 2026"],
])("describes %s", (time, expected) => {
  expect(formatRelativeTime(new Date(time).getTime(), new Date("2027-01-02T12:00:00").getTime())).toBe(expected)
})

it("counts minutes, not days, just after midnight", () => {
  const now = new Date("2027-01-02T00:10:00").getTime()
  expect(formatRelativeTime(new Date("2027-01-01T23:50:00").getTime(), now)).toBe("20 min ago")
})
