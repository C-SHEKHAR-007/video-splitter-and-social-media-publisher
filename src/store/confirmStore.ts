import { create } from 'zustand'

interface ConfirmRequest {
  title: string
  message: string
  confirmLabel: string
  tone: 'default' | 'danger'
  resolve: (ok: boolean) => void
}

interface ConfirmState {
  request: ConfirmRequest | null
}

export const useConfirmStore = create<ConfirmState>()(() => ({ request: null }))

/** In-app confirmation (no blocking native dialogs). Resolves true on confirm. */
export function askConfirm(opts: {
  title: string
  message: string
  confirmLabel?: string
  tone?: 'default' | 'danger'
}): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirmStore.getState().request?.resolve(false)
    useConfirmStore.setState({
      request: { confirmLabel: 'OK', tone: 'default', ...opts, resolve },
    })
  })
}

export function answerConfirm(ok: boolean): void {
  const req = useConfirmStore.getState().request
  useConfirmStore.setState({ request: null })
  req?.resolve(ok)
}
