// The board's own menu: a button that opens a list in a popover, in place of a native select (the
// project picker, Send to agent's target). The page says what a menu holds when it opens
// (`define(id, spec)`), so its items can change without touching the menu. The markup and the
// keyboard steps are plain functions the tests drive in Node; `createMenus` wires them to the DOM.

/** One choice. `icon` is trusted markup (an ICON or a project mark); `detail` a second, muted line. */
export type MenuItem = {
  value: string
  label: string
  detail?: string
  icon?: string
  disabled?: boolean
  /** Read after the label and detail by a screen reader (`aria-describedby`). */
  describe?: string
}
/** Items under an optional header. */
export type MenuGroup = { label?: string; items: MenuItem[] }
/** A row under the list: a muted label and a segmented control of options, one pressed. Clicking an
 * option calls `set` and leaves the menu open. While the item `forItem` is the active one, Left and
 * Right step through the options. `icon` is trusted markup. */
export type MenuFooter = {
  label: string
  options: { value: string; label: string; icon?: string; title?: string; disabled?: boolean }[]
  value: string
  set(value: string): void
  forItem?: string
  /** What a screen reader hears when `value` is chosen (the label and the option's name by default). */
  said?(value: string): string
}
/** What a menu holds when it opens: its name (for screen readers), the groups, the current value
 * (marked, and where the keyboard starts), and what a pick does. */
export type MenuSpec = {
  label: string
  groups: MenuGroup[]
  current: string | null
  pick(value: string): void
  footer?: MenuFooter
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
const CHECK =
  '<svg class="i" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.25 3 3 6-6.5"/></svg>'

export const itemsOf = (groups: readonly MenuGroup[]): MenuItem[] => groups.flatMap((g) => g.items)
export const optionId = (menu: string, i: number) => `${menu}-opt-${i}`

/** Where the keyboard starts: the current item, else the first that can be picked; -1 for none. */
export function startIndex(items: readonly MenuItem[], current: string | null): number {
  const at = items.findIndex((it) => it.value === current && !it.disabled)
  return at >= 0 ? at : items.findIndex((it) => !it.disabled)
}

/** What a key does in an open menu: the item it moves to, and whether it picks that item, closes the
 * menu (Esc, focus back on its button) or leaves it (Tab, focus moves on from the button). Arrows
 * stop at the ends and skip what cannot be picked. */
export function menuKey(
  items: readonly MenuItem[],
  active: number,
  key: string,
): { active: number; act: 'move' | 'pick' | 'close' | 'leave' | 'none' } {
  const ok = (i: number) => i >= 0 && i < items.length && !items[i].disabled
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (ok(i)) return i
    return ok(from) ? from : -1
  }
  switch (key) {
    case 'ArrowDown':
      return { active: active < 0 ? step(-1, 1) : step(active, 1), act: 'move' }
    case 'ArrowUp':
      return { active: active < 0 ? step(items.length, -1) : step(active, -1), act: 'move' }
    case 'Home':
      return { active: step(-1, 1), act: 'move' }
    case 'End':
      return { active: step(items.length, -1), act: 'move' }
    case 'Enter':
    case ' ':
      return { active, act: ok(active) ? 'pick' : 'none' }
    case 'Escape':
      return { active, act: 'close' }
    case 'Tab':
      return { active, act: 'leave' }
    default:
      return { active, act: 'none' }
  }
}

/** The footer row: the label, then a button per option (`aria-pressed`). The buttons stay out of the
 * tab order and keep focus on the list: the keyboard reaches them with Left and Right on `forItem`. */
export function menuFooterHtml(f: MenuFooter): string {
  const opt = (o: MenuFooter['options'][number]) =>
    `<button class="menu-seg-opt" type="button" tabindex="-1" data-foot="${esc(o.value)}" aria-pressed="${o.value === f.value}"${o.title ? ` title="${esc(o.title)}"` : ''}${o.disabled ? ' disabled' : ''}>${o.icon ?? ''}${esc(o.label)}</button>`
  return `<div class="menu-foot" role="group" aria-label="${esc(f.label)}"><span class="menu-foot-label" aria-hidden="true">${esc(f.label)}</span><div class="menu-seg">${f.options.map(opt).join('')}</div></div>`
}

/** Chooses a footer option: calls `set` for a known option, never for another, and answers what to
 * announce (null for an unknown value). The menu stays open and no list item is picked. */
export function chooseFooter(f: MenuFooter, value: string): string | null {
  const o = f.options.find((x) => x.value === value)
  if (!o || o.disabled) return null
  f.set(value)
  return f.said?.(value) ?? `${f.label} ${o.label}`
}

/** The option a Left or Right key picks in the footer while `active` is its `forItem`: null when the key
 * is not for the footer, the current option when it is already at that end. */
export function footerKey(
  f: MenuFooter | undefined,
  active: string | undefined,
  key: string,
): string | null {
  if (!f || f.forItem === undefined || active !== f.forItem) return null
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
  const at = f.options.findIndex((o) => o.value === f.value)
  const to = Math.max(0, Math.min(f.options.length - 1, at + (key === 'ArrowRight' ? 1 : -1)))
  // A disabled option cannot be reached: the key stays on the current one.
  return f.options[to]?.disabled ? f.value : (f.options[to]?.value ?? null)
}

/** The open list: a listbox whose active option is named by aria-activedescendant (focus stays on
 * the list), the current one selected and checked, each group under its header. */
export function menuListHtml(
  menu: string,
  spec: Pick<MenuSpec, 'label' | 'groups' | 'current'>,
  active: number,
): string {
  let i = 0
  const groups = spec.groups
    .filter((g) => g.items.length)
    .map((g, gi) => {
      const head = g.label
        ? `<div class="menu-head" id="${menu}-group-${gi}" role="presentation">${esc(g.label)}</div>`
        : ''
      const items = g.items
        .map((it) => {
          const n = i++
          const on = it.value === spec.current
          const cls = `menu-item${n === active ? ' is-active' : ''}${on ? ' is-current' : ''}`
          const detail = it.detail ? `<span class="menu-detail">${esc(it.detail)}</span>` : ''
          const desc = it.describe
            ? `<span class="menu-sr" id="${optionId(menu, n)}-desc">${esc(it.describe)}</span>`
            : ''
          const by = it.describe ? ` aria-describedby="${optionId(menu, n)}-desc"` : ''
          return `<div class="${cls}" role="option" id="${optionId(menu, n)}" data-index="${n}" aria-selected="${on}"${by}${it.disabled ? ' aria-disabled="true"' : ''}>${it.icon ? `<span class="menu-icon">${it.icon}</span>` : ''}<span class="menu-text"><span class="menu-label">${esc(it.label)}</span>${detail}</span><span class="menu-check">${on ? CHECK : ''}</span>${desc}</div>`
        })
        .join('')
      return g.label
        ? `<div class="menu-group" role="group" aria-labelledby="${menu}-group-${gi}">${head}${items}</div>`
        : `<div class="menu-group" role="group">${items}</div>`
    })
    .join('<div class="menu-sep" role="separator"></div>')
  const activeAttr = active >= 0 ? ` aria-activedescendant="${optionId(menu, active)}"` : ''
  return `<div class="menu" id="${menu}-list" role="listbox" tabindex="-1" aria-label="${esc(spec.label)}"${activeAttr}>${groups}</div>`
}

/** Where the popover goes for a button at `r` in a window `w` x `h`: under it (over it when there
 * is more room above), at least as wide as the button, and inside the window with an 8px margin. */
export function placeMenu(
  r: { left: number; top: number; bottom: number; width: number },
  size: { width: number; height: number },
  w: number,
  h: number,
) {
  const m = 8
  const width = Math.min(Math.max(size.width, r.width), w - 2 * m)
  const left = Math.max(m, Math.min(r.left, w - m - width))
  const below = h - r.bottom - m - 4
  const above = r.top - m - 4
  const up = size.height > below && above > below
  const maxHeight = Math.max(80, up ? above : below)
  const top = up ? Math.max(m, r.top - 4 - Math.min(size.height, maxHeight)) : r.bottom + 4
  return { left, top, width, maxHeight }
}

/** Wires every `[data-menu]` button of the page to its spec. Call `sync()` after each render: a
 * redraw replaces the buttons, and an open menu follows the new one or closes when it is gone. */
export function createMenus(doc: Document = document) {
  const specs = new Map<string, () => MenuSpec | null>()
  let open: {
    id: string
    spec: MenuSpec
    items: MenuItem[]
    active: number
    pop: HTMLElement
  } | null = null

  const trigger = (id: string) =>
    doc.querySelector<HTMLButtonElement>(`[data-menu="${CSS.escape(id)}"]`)
  const list = () => open?.pop.querySelector<HTMLElement>('[role="listbox"]') ?? null

  /** Draws the items into the list, which stays the same element so it keeps focus. */
  function draw() {
    if (!open) return
    const tmp = doc.createElement('div')
    tmp.innerHTML = menuListHtml(open.id, open.spec, open.active)
    const fresh = tmp.firstElementChild as HTMLElement
    const l = list()
    if (!l) open.pop.appendChild(fresh)
    else {
      l.innerHTML = fresh.innerHTML
      for (const a of ['aria-label', 'aria-activedescendant']) {
        const v = fresh.getAttribute(a)
        if (v === null) l.removeAttribute(a)
        else l.setAttribute(a, v)
      }
    }
    open.pop.querySelector('.menu-foot')?.remove()
    if (open.spec.footer) open.pop.insertAdjacentHTML('beforeend', menuFooterHtml(open.spec.footer))
    reveal()
  }
  /** Scrolls the list (only the list, never the page) so the active option shows in full. */
  function reveal() {
    const l = list()
    const a = l?.querySelector<HTMLElement>('.is-active')
    if (!l || !a) return
    const top = a.getBoundingClientRect().top - l.getBoundingClientRect().top + l.scrollTop
    const bottom = top + a.offsetHeight
    const pad = 4
    if (top - pad < l.scrollTop) l.scrollTop = Math.max(0, top - pad)
    else if (bottom + pad > l.scrollTop + l.clientHeight)
      l.scrollTop = bottom + pad - l.clientHeight
  }
  function place() {
    if (!open) return
    const t = trigger(open.id)
    if (!t) return close(false)
    const l = list()!
    l.style.maxHeight = ''
    const foot = open.pop.querySelector<HTMLElement>('.menu-foot')?.offsetHeight ?? 0
    const p = placeMenu(
      t.getBoundingClientRect(),
      { width: open.pop.offsetWidth, height: l.scrollHeight + 2 + foot },
      doc.documentElement.clientWidth,
      doc.documentElement.clientHeight,
    )
    Object.assign(open.pop.style, {
      left: `${p.left}px`,
      top: `${p.top}px`,
      minWidth: `${Math.min(t.getBoundingClientRect().width, p.width)}px`,
      maxWidth: `${p.width}px`,
    })
    l.style.maxHeight = `${Math.max(40, p.maxHeight - foot)}px`
    // Once the list has its final height, the current option is scrolled into it.
    reveal()
  }
  function show(id: string) {
    const spec = specs.get(id)?.()
    const t = trigger(id)
    if (!spec || !t || t.disabled) return
    close(false)
    const items = itemsOf(spec.groups)
    const pop = doc.createElement('div')
    pop.className = 'menu-pop'
    pop.innerHTML = '<div class="menu-sr" role="status" aria-live="polite" data-live></div>'
    doc.body.appendChild(pop)
    open = { id, spec, items, active: startIndex(items, spec.current), pop }
    t.setAttribute('aria-expanded', 'true')
    draw()
    place()
    list()?.focus({ preventScroll: true })
  }
  /** `refocus`: give focus back to the button (a pick, Esc, Tab); an outside click keeps its own. */
  function close(refocus: boolean) {
    if (!open) return
    const id = open.id
    open.pop.remove()
    open = null
    const t = trigger(id)
    t?.setAttribute('aria-expanded', 'false')
    if (refocus) t?.focus({ preventScroll: true })
  }
  /** A footer choice, said aloud by the menu's polite live region. */
  function announce(f: MenuFooter | undefined, value: string) {
    const said = f ? chooseFooter(f, value) : null
    const live = open?.pop.querySelector<HTMLElement>('[data-live]')
    if (!said || !live) return
    live.textContent = ''
    setTimeout(() => (live.textContent = said), 30)
  }
  function pick(i: number) {
    if (!open || !open.items[i] || open.items[i].disabled) return
    // The pick first: it may redraw the button, and focus goes back to the one on screen after.
    open.spec.pick(open.items[i].value)
    close(true)
  }

  doc.addEventListener('click', (e) => {
    const t = (e.target as Element).closest?.<HTMLButtonElement>('[data-menu]')
    if (t) {
      const id = t.dataset.menu!
      if (open?.id === id) close(true)
      else show(id)
      return
    }
    const foot = (e.target as Element).closest?.<HTMLElement>('.menu-pop [data-foot]')
    if (foot && open) return announce(open.spec.footer, foot.dataset.foot!)
    const opt = (e.target as Element).closest?.<HTMLElement>('.menu-pop [role="option"]')
    if (opt) pick(Number(opt.dataset.index))
  })
  // A press on the footer keeps focus on the list, so the keyboard goes on working.
  doc.addEventListener('mousedown', (e) => {
    if ((e.target as Element).closest?.('.menu-pop .menu-foot')) e.preventDefault()
  })
  doc.addEventListener(
    'keydown',
    (e) => {
      const t = (e.target as Element).closest?.<HTMLButtonElement>('[data-menu]')
      if (t && !open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault()
        e.stopPropagation()
        show(t.dataset.menu!)
        return
      }
      if (!open || !open.pop.contains(e.target as Node)) return
      // The page's own keys (search, Esc for the detail, row arrows) wait while a menu is open.
      e.stopPropagation()
      const to = footerKey(open.spec.footer, open.items[open.active]?.value, e.key)
      if (to !== null) {
        e.preventDefault()
        if (to !== open.spec.footer!.value) announce(open.spec.footer, to)
        return
      }
      const r = menuKey(open.items, open.active, e.key)
      if (r.act === 'none') return
      // Tab goes on from the button, the way it would from a closed menu.
      if (r.act !== 'leave') e.preventDefault()
      if (r.act === 'move') {
        open.active = r.active
        draw()
      } else if (r.act === 'pick') pick(r.active)
      else close(true)
    },
    true,
  )
  doc.addEventListener('pointermove', (e) => {
    const opt = (e.target as Element).closest?.<HTMLElement>('.menu-pop [role="option"]')
    if (!open || !opt || opt.getAttribute('aria-disabled') === 'true') return
    const i = Number(opt.dataset.index)
    if (i !== open.active) {
      open.active = i
      draw()
    }
  })
  doc.addEventListener(
    'pointerdown',
    (e) => {
      if (!open) return
      const el = e.target as Element
      if (open.pop.contains(el) || el.closest?.(`[data-menu="${CSS.escape(open.id)}"]`)) return
      close(false)
    },
    true,
  )
  doc.addEventListener('focusout', (e) => {
    if (!open) return
    const next = (e as FocusEvent).relatedTarget as Element | null
    if (next && (open.pop.contains(next) || next.closest?.(`[data-menu="${CSS.escape(open.id)}"]`)))
      return
    // Focus left for another control (not a click inside, which keeps focus on the list).
    if (next) close(false)
  })
  doc.addEventListener(
    'scroll',
    (e) => {
      if (open && !open.pop.contains(e.target as Node)) close(false)
    },
    true,
  )
  doc.defaultView?.addEventListener('resize', () => close(false))
  doc.defaultView?.addEventListener('blur', () => close(false))

  return {
    define(id: string, spec: () => MenuSpec | null) {
      specs.set(id, spec)
    },
    get openId(): string | null {
      return open?.id ?? null
    },
    close: () => close(false),
    /** After a render: the open menu follows its redrawn button and reads its items again. */
    sync() {
      if (!open) return
      const t = trigger(open.id)
      const spec = specs.get(open.id)?.()
      if (!t || t.disabled || !spec) return close(false)
      t.setAttribute('aria-expanded', 'true')
      const value = open.items[open.active]?.value
      open.spec = spec
      open.items = itemsOf(spec.groups)
      const again = open.items.findIndex((it) => it.value === value && !it.disabled)
      open.active = again >= 0 ? again : startIndex(open.items, spec.current)
      draw()
      place()
    },
  }
}
