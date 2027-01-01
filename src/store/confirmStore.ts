import { create } from 'zustand'

export type ConfirmAnswer = 'ok' | 'alt' | 'cancel'

interface ConfirmRequest {
  title: string
  message: string
  confirmLabel: string
  /** A second way forward beside the main one (Cancel still backs out). */
  altLabel?: string
  tone: 'default' | 'danger'
  resolve: (answer: ConfirmAnswer) => void
}

interface ConfirmState {
  request: ConfirmRequest | null
}

export const useConfirmStore = create<ConfirmState>()(() => ({ request: null }))

/** In-app question with two ways forward and Cancel. Resolves 'ok', 'alt' or 'cancel'. */
export function askChoice(opts: {
  title: string
  message: string
  confirmLabel: string
  altLabel: string
}): Promise<ConfirmAnswer> {
  return new Promise((resolve) => {
    useConfirmStore.getState().request?.resolve('cancel')
    useConfirmStore.setState({ request: { tone: 'default', ...opts, resolve } })
  })
}

/** In-app confirmation (no blocking native dialogs). Resolves true on confirm. */
export function askConfirm(opts: {
  title: string
  message: string
  confirmLabel?: string
  tone?: 'default' | 'danger'
}): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirmStore.getState().request?.resolve('cancel')
    useConfirmStore.setState({
      request: { confirmLabel: 'OK', tone: 'default', ...opts, resolve: (a) => resolve(a === 'ok') },
    })
  })
}

/** What a key answers while a question is open. Enter on a button is that button's own click. */
export function keyAnswer(key: string, onButton: boolean): ConfirmAnswer | null {
  if (key === 'Escape') return 'cancel'
  return key === 'Enter' && !onButton ? 'ok' : null
}

export function answerConfirm(answer: boolean | ConfirmAnswer): void {
  const req = useConfirmStore.getState().request
  useConfirmStore.setState({ request: null })
  req?.resolve(answer === true ? 'ok' : answer === false ? 'cancel' : answer)
}
