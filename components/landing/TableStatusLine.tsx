'use client'

import { useEffect, useState } from 'react'
import { describeTableStatus, fetchTableStatus, type TableStatus } from '@/lib/tableStatus'

/** The table's status, read once over HTTP (never a socket, so it never counts as a person). */
export function useTableStatus(): TableStatus | null {
  const [status, setStatus] = useState<TableStatus | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetchTableStatus(controller.signal).then(next => {
      if (next && !controller.signal.aborted) setStatus(next)
    })
    return () => controller.abort()
  }, [])
  return status
}

/** "Game in progress: 4 players" / "Table is empty" on the landing page and join gate. Nothing if unknown. */
export function TableStatusLine({ status }: { status: TableStatus | null }) {
  if (!status) return null
  return (
    <p className="lp-table-status" role="status" data-table-status>
      {describeTableStatus(status)}
    </p>
  )
}
