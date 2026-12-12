// The board's menu (ui/menu.ts): where the keyboard starts, what each key does, the listbox markup
// and where the popover goes in a narrow panel.
import { assert, test } from 'orca/testing'
import {
  chooseFooter,
  footerKey,
  itemsOf,
  menuFooterHtml,
  menuKey,
  menuListHtml,
  placeMenu,
  startIndex,
  type MenuFooter,
  type MenuGroup,
} from './menu'

const groups: MenuGroup[] = [
  {
    label: 'Sessions',
    items: [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta', disabled: true },
      { value: 'c', label: 'Gamma', detail: 'At its prompt' },
    ],
  },
  { label: 'New', items: [{ value: 'n', label: 'New Claude agent' }] },
]
const items = itemsOf(groups)

test('the keyboard starts on the current item, else on the first that can be picked', () => {
  assert.equal(startIndex(items, 'c'), 2)
  assert.equal(startIndex(items, null), 0)
  assert.equal(startIndex(items, 'b'), 0)
  assert.equal(
    startIndex(
      [
        { value: 'x', label: 'x', disabled: true },
        { value: 'y', label: 'y' },
      ],
      null,
    ),
    1,
  )
  assert.equal(startIndex([], null), -1)
})

test('arrows move and skip what cannot be picked, stopping at the ends; Home and End jump', () => {
  assert.deepEqual(menuKey(items, 0, 'ArrowDown'), { active: 2, act: 'move' })
  assert.deepEqual(menuKey(items, 2, 'ArrowDown'), { active: 3, act: 'move' })
  assert.deepEqual(menuKey(items, 3, 'ArrowDown'), { active: 3, act: 'move' })
  assert.deepEqual(menuKey(items, 3, 'ArrowUp'), { active: 2, act: 'move' })
  assert.deepEqual(menuKey(items, 2, 'ArrowUp'), { active: 0, act: 'move' })
  assert.deepEqual(menuKey(items, 0, 'ArrowUp'), { active: 0, act: 'move' })
  assert.deepEqual(menuKey(items, 2, 'Home'), { active: 0, act: 'move' })
  assert.deepEqual(menuKey(items, 0, 'End'), { active: 3, act: 'move' })
  assert.deepEqual(menuKey(items, -1, 'ArrowDown'), { active: 0, act: 'move' })
  assert.deepEqual(menuKey(items, -1, 'ArrowUp'), { active: 3, act: 'move' })
})

test('Enter or Space picks the active item, never one that cannot be picked; Esc closes; Tab leaves', () => {
  assert.deepEqual(menuKey(items, 2, 'Enter'), { active: 2, act: 'pick' })
  assert.deepEqual(menuKey(items, 3, ' '), { active: 3, act: 'pick' })
  assert.deepEqual(menuKey(items, 1, 'Enter'), { active: 1, act: 'none' })
  assert.deepEqual(menuKey(items, -1, 'Enter'), { active: -1, act: 'none' })
  assert.deepEqual(menuKey(items, 2, 'Escape'), { active: 2, act: 'close' })
  assert.deepEqual(menuKey(items, 2, 'Tab'), { active: 2, act: 'leave' })
  assert.deepEqual(menuKey(items, 2, 'x'), { active: 2, act: 'none' })
})

test('the list is a listbox naming its active option; options carry their state, groups their header', () => {
  const html = menuListHtml('m', { label: 'Send <to>', groups, current: 'c' }, 2)
  assert.match(
    html,
    /^<div class="menu" id="m-list" role="listbox" tabindex="-1" aria-label="Send &lt;to&gt;" aria-activedescendant="m-opt-2">/,
  )
  assert.match(
    html,
    /<div class="menu-group" role="group" aria-labelledby="m-group-0"><div class="menu-head" id="m-group-0" role="presentation">Sessions<\/div>/,
  )
  assert.match(html, /id="m-opt-1" data-index="1" aria-selected="false" aria-disabled="true">/)
  assert.match(
    html,
    /<div class="menu-item is-active is-current" role="option" id="m-opt-2" data-index="2" aria-selected="true"><span class="menu-text"><span class="menu-label">Gamma<\/span><span class="menu-detail">At its prompt<\/span><\/span><span class="menu-check"><svg/,
  )
  assert.match(
    html,
    /<\/div><div class="menu-sep" role="separator"><\/div><div class="menu-group" role="group" aria-labelledby="m-group-1">/,
  )
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1)
  // Nothing active: no aria-activedescendant.
  assert.ok(
    !menuListHtml('m', { label: 'x', groups, current: null }, -1).includes('aria-activedescendant'),
  )
})

test('the popover opens under its button, inside a narrow panel, and over it when there is more room above', () => {
  const button = { left: 200, top: 10, bottom: 38, width: 90 }
  // A 340px panel: a 220px list would run off the right edge, so it moves left to stay 8px inside.
  assert.deepEqual(placeMenu(button, { width: 220, height: 150 }, 340, 800), {
    left: 112,
    top: 42,
    width: 220,
    maxHeight: 750,
  })
  // Wider than the panel: it takes the panel's width less the margins.
  assert.deepEqual(placeMenu(button, { width: 500, height: 150 }, 340, 800), {
    left: 8,
    top: 42,
    width: 324,
    maxHeight: 750,
  })
  // At least as wide as its button.
  assert.equal(
    placeMenu({ left: 10, top: 10, bottom: 50, width: 300 }, { width: 120, height: 100 }, 340, 800)
      .width,
    300,
  )
  // Near the bottom with more room above: it opens upward and scrolls within the room it has.
  const low = placeMenu(
    { left: 10, top: 700, bottom: 730, width: 120 },
    { width: 200, height: 300 },
    340,
    760,
  )
  assert.deepEqual(low, { left: 10, top: 396, width: 200, maxHeight: 688 })
})

const footer = (value = 'chat', set: (v: string) => void = () => {}): MenuFooter => ({
  label: 'Open in',
  value,
  forItem: 'n',
  set,
  options: [
    { value: 'chat', label: 'Chat', icon: '<svg class="i"></svg>', title: 'Chat: in Orca' },
    { value: 'terminal', label: 'Terminal', title: 'Terminal: in a shell' },
  ],
})

test('the footer is a labelled group of buttons with the picked one pressed, outside the tab order', () => {
  const html = menuFooterHtml(footer('terminal'))
  assert.match(html, /^<div class="menu-foot" role="group" aria-label="Open in">/)
  assert.match(html, /<span class="menu-foot-label" aria-hidden="true">Open in<\/span>/)
  assert.match(
    html,
    /<button class="menu-seg-opt" type="button" tabindex="-1" data-foot="chat" aria-pressed="false" title="Chat: in Orca"><svg class="i"><\/svg>Chat<\/button>/,
  )
  assert.match(
    html,
    /data-foot="terminal" aria-pressed="true" title="Terminal: in a shell">Terminal<\/button>/,
  )
  assert.ok(
    menuFooterHtml({ ...footer(), label: 'A "b" <c>' }).includes(
      'aria-label="A &quot;b&quot; &lt;c&gt;"',
    ),
  )
})

test('Left and Right switch the footer only while its item is active, stopping at the ends', () => {
  assert.equal(footerKey(footer('chat'), 'n', 'ArrowRight'), 'terminal')
  assert.equal(footerKey(footer('terminal'), 'n', 'ArrowLeft'), 'chat')
  // At an end the key is still the footer's, and changes nothing.
  assert.equal(footerKey(footer('terminal'), 'n', 'ArrowRight'), 'terminal')
  assert.equal(footerKey(footer('chat'), 'n', 'ArrowLeft'), 'chat')
  // Other items, other keys, no footer, or no item the footer belongs to: not for the footer.
  assert.equal(footerKey(footer(), 'a', 'ArrowRight'), null)
  assert.equal(footerKey(footer(), 'n', 'ArrowDown'), null)
  assert.equal(footerKey(footer(), 'n', 'Enter'), null)
  assert.equal(footerKey(undefined, 'n', 'ArrowRight'), null)
  assert.equal(footerKey({ ...footer(), forItem: undefined }, 'n', 'ArrowRight'), null)
  assert.equal(footerKey(footer(), undefined, 'ArrowRight'), null)
  // The list keys are unchanged by it: menuKey still ignores Left and Right.
  assert.deepEqual(menuKey(items, 3, 'ArrowRight'), { active: 3, act: 'none' })
})

test('an item with a description is read with it by a screen reader', () => {
  const html = menuListHtml(
    'm',
    {
      label: 'L',
      current: 'n',
      groups: [
        {
          items: [
            { value: 'n', label: 'N', describe: 'Opens in <Chat>' },
            { value: 'x', label: 'X' },
          ],
        },
      ],
    },
    0,
  )
  assert.match(
    html,
    /id="m-opt-0" data-index="0" aria-selected="true" aria-describedby="m-opt-0-desc"/,
  )
  assert.match(html, /<span class="menu-sr" id="m-opt-0-desc">Opens in &lt;Chat&gt;<\/span>/)
  assert.equal(html.includes('m-opt-1-desc'), false)
})

test('choosing a footer option sets it once, says what it means, and picks no list item', () => {
  const set: string[] = []
  const f: MenuFooter = { ...footer('chat', (v) => set.push(v)), said: (v) => `Opens in ${v}` }
  assert.equal(chooseFooter(f, 'terminal'), 'Opens in terminal')
  assert.deepEqual(set, ['terminal'])
  // Without `said`, the label and the option's name are announced; an unknown option does nothing.
  assert.equal(
    chooseFooter(
      footer('chat', (v) => set.push(v)),
      'chat',
    ),
    'Open in Chat',
  )
  assert.equal(chooseFooter(f, 'bogus'), null)
  assert.deepEqual(set, ['terminal', 'chat'])
})

test('a disabled footer option cannot be chosen or reached with the arrow keys', () => {
  const set: string[] = []
  const f: MenuFooter = {
    ...footer('terminal', (v) => set.push(v)),
    options: [
      { value: 'chat', label: 'Chat', disabled: true },
      { value: 'terminal', label: 'Terminal' },
    ],
  }
  assert.equal(chooseFooter(f, 'chat'), null)
  assert.deepEqual(set, [])
  assert.equal(footerKey(f, 'n', 'ArrowLeft'), 'terminal')
  assert.match(menuFooterHtml(f), /data-foot="chat" aria-pressed="false" disabled>/)
})
