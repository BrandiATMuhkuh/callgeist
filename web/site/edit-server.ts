// The Edit server dialog: rename, another link, headers (API keys), or sign in again.
import { post } from './api.ts'
import { $, el } from '../shared/dom.ts'
import { errorText, toast } from './ui.ts'
import { parseHeaders } from './headers.ts'
import { titleOf } from './icons.ts'

let editing = ''
let removedHeaders = new Set<string>()

export async function openEdit(prefix: string) {
  try {
    const settings = await (await fetch('/connections/settings?' + new URLSearchParams({ prefix }))).json()
    if (settings.error) throw Error(settings.error)
    editing = prefix
    removedHeaders = new Set()
    $<HTMLFormElement>('#editForm').reset()
    $('#editError').textContent = ''
    $('#editTitle').textContent = titleOf(prefix)
    const name = $<HTMLInputElement>('#editName')
    name.value = settings.name
    const example = () => ($('#editExample').textContent = (name.value || prefix) + '__')
    name.oninput = example
    example()
    $<HTMLInputElement>('#editUrl').value = settings.url
    const list = $('#editHeaders')
    list.replaceChildren()
    for (const header of settings.headers as string[]) {
      const row = el(list, 'div', '', 'header-row')
      el(row, 'code', header + ': ••••••')
      const remove = el(row, 'button', 'Remove', 'btn sm outline')
      remove.type = 'button'
      remove.onclick = () => {
        removedHeaders.add(header)
        row.remove()
      }
    }
    $<HTMLDialogElement>('#editDialog').showModal()
  } catch (e) {
    toast(errorText(e), true)
  }
}

export function wireEditServer() {
  $('#editForm').onsubmit = async (event) => {
    event.preventDefault()
    const save = $<HTMLButtonElement>('#editSave')
    save.disabled = true
    $('#editError').textContent = ''
    try {
      const headers: Record<string, string | null> = parseHeaders($<HTMLTextAreaElement>('#editNewHeaders').value)
      for (const name of removedHeaders) if (!(name in headers)) headers[name] = null
      const name = $<HTMLInputElement>('#editName').value.trim()
      const { redirect } = await post<{ redirect?: string }>('/connections/update', {
        action: 'edit',
        prefix: editing,
        name,
        url: $<HTMLInputElement>('#editUrl').value.trim(),
        headers: Object.keys(headers).length ? headers : undefined,
        signIn: $<HTMLInputElement>('#editSignIn').checked,
      })
      location.assign(redirect || '/connections?' + new URLSearchParams({ status: 'saved', prefix: name }))
    } catch (e) {
      $('#editError').textContent = errorText(e)
      save.disabled = false
    }
  }
}
