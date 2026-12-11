// The Orca Docket tab (a custom editor for files named "Orca Docket"): the kanban, with a card's
// detail on the right. The placeholder holds the root of its board ({ "root": ... }), which binds
// the tab to that board; a file that names none leaves the tab following the focused workspace.
import { startApp } from './app'
import { rootOfPlaceholder } from './model'

async function boundRoot(): Promise<string | undefined> {
  try {
    const doc = await orca.document?.get()
    return doc?.content.kind === 'text' ? rootOfPlaceholder(doc.content.text) : undefined
  } catch {
    return undefined
  }
}

// Listening keeps Orca's document handshake; the root is read once, when the tab opens.
try {
  orca.document?.onDidChange(() => {})
} catch {}
void boundRoot().then((root) => startApp('tab', root ? { root } : {}))
