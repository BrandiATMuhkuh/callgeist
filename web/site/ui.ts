// Small helpers the site's pages share: toasts, copy buttons, dates, names.
import { el } from '../shared/dom.ts'
import type { Time } from './types.ts'

export const pretty = (name: string) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : '')
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function toast(text: string, bad = false) {
  document.querySelector('.toast')?.remove()
  const node = el(document.body, 'div', text, 'toast' + (bad ? ' bad' : ''))
  setTimeout(() => node.remove(), 3200)
}

// "today, 13:13" · "yesterday, 09:02" · "3 Dec" · "3 Dec 2025"
export function when(value: Time) {
  const date = new Date(value)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (days === 0) return 'today, ' + time
  if (days === 1) return 'yesterday, ' + time
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(!sameYear && { year: 'numeric' }) })
}

export async function copy(button: HTMLElement, text: string) {
  await navigator.clipboard.writeText(text)
  const label = button.textContent
  button.textContent = 'Copied'
  setTimeout(() => {
    button.textContent = label
  }, 1500)
}

export function closeDialogs() {
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close()
}
