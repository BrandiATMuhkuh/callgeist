// The site's script: the signed-in app (Connections, Apps, Settings) and the landing page
// for visitors. Wires the dialogs and buttons once, then shows the page the path asks for.
import { phoneMenu } from '../shared/menu.ts'
import { wireAddServer } from './add-server.ts'
import { wireEditServer } from './edit-server.ts'
import { route } from './router.ts'
import { wireAccount } from './settings/account.ts'
import { wireAddKey } from './settings/logins.ts'
import { wireTabs } from './settings/settings.ts'

phoneMenu()
for (const close of document.querySelectorAll<HTMLElement>('[data-close]'))
  close.onclick = () => close.closest('dialog')!.close()
route()
wireAddServer()
wireEditServer()
wireTabs()
wireAddKey()
wireAccount()
