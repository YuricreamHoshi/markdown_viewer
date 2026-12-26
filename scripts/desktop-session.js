async ({ phase, previous, retry }) => {
  const one = selector => document.querySelector(selector)
  const all = selector => Array.from(document.querySelectorAll(selector))
  const tabs = () => all(".tab-label > span").map(label => label.textContent).join(",")
  const active = () => one(".tab.active .tab-label > span")?.textContent
  const mode = () => one(".view-switch .active") === one(".view-switch button:last-child") ? "source" : "preview"
  const scale = () => Number(document.documentElement.style.getPropertyValue("--font-scale"))
  const theme = () => document.documentElement.dataset.theme
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const deadline = performance.now() + 18000

  function check(ok, message) {
    if (!ok) {
      const top = one(".cm-scroller, .preview")?.scrollTop
      throw new Error(`${phase}: ${message} (tabs=${tabs()}, active=${active()}, mode=${mode()}, top=${top}, scale=${scale()})`)
    }
  }

  async function until(message, predicate) {
    const limit = Math.min(deadline, performance.now() + 4000)
    while (!predicate()) {
      check(performance.now() < limit, message)
      await frame()
    }
  }

  function shortcut(key, modifiers) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }))
  }

  async function view(name, expected, source = false) {
    const selector = source ? ".cm-scroller" : ".preview"
    let stable = 0
    let last = ""
    await until(`expected ${name} ${selector} at ${expected ?? "stable position"}`, () => {
      const root = one(selector)
      if (active() !== name || mode() !== (source ? "source" : "preview") || !root?.clientHeight) return false
      if (!source && one(".preview h1")?.textContent !== (name === "ref.md" ? "Reference" : "Manual")) return false
      const sample = [root.scrollTop, root.scrollHeight, root.clientHeight].join("/")
      stable = sample === last ? stable + 1 : 0
      last = sample
      return stable >= 5 && (expected == null || Math.abs(root.scrollTop - expected) <= 3)
    })
    return one(selector).scrollTop
  }

  async function newTab(name) {
    if (!one(".file-item")) one(".toolbar-left button").click()
    const file = () => all(".file-item").find(item => item.textContent.trim() === name)
    await until(`missing sibling ${name}`, file)
    const count = all(".tab").length
    file().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }))
    await until(`new tab ${name}`, () => all(".tab").length === count + 1)
    await view(name, 0)
  }

  async function scrollPreview(name, y) {
    one(".preview").dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: y }))
    one(".preview").scrollTop = y
    return view(name, y)
  }

  function sourcePosition() {
    const editor = one(".cm-scroller")
    const edge = editor.getBoundingClientRect().top + editor.clientTop
    for (const label of all(".cm-lineNumbers .cm-gutterElement")) {
      if (getComputedStyle(label).visibility === "hidden") continue
      const rect = label.getBoundingClientRect()
      if (rect.top <= edge + 0.5 && rect.bottom > edge + 0.5 && Number(label.textContent)) {
        return { sourceTop: editor.scrollTop, sourceLine: Number(label.textContent), sourceOffset: edge - rect.top }
      }
    }
    check(false, "no visible source line number at top")
  }

  async function verifySource() {
    await view("book.md", undefined, true)
    const current = sourcePosition()
    const delta = current.sourceTop - previous.sourceTop
    const lines = current.sourceLine - previous.sourceLine
    const offset = current.sourceOffset - previous.sourceOffset
    check(Math.abs(delta) <= 3 && lines === 0 && Math.abs(offset) <= 3,
      `source drift: ${delta}px, ${lines} lines, offset change ${offset}px; original correction ${previous.correctionPx}px`)
    return current
  }

  const pair = "book.md,book.md"
  if (phase === "immediate") {
    // Request a close as soon as the editor mounts, while its layout can still be pending.
    await until("source tab not mounted", () => tabs() === pair && one(".cm-content")?.textContent.includes("Paragraph"))
    return { topAtClose: one(".cm-scroller").scrollTop }
  }
  if (phase === "locked") {
    await view("notes.md", previous.notesTop)
    await window.__TAURI_INTERNALS__.invoke("plugin:window|maximize", { label: "main" })
    await until("maximize", () => window.innerWidth !== previous.bounds[0] || window.innerHeight !== previous.bounds[1])
    await view("notes.md")
    // Install before the close request, so even a very fast failed write is observed.
    const observer = new MutationObserver(async () => {
      const buttons = all(".toast-error .toast-actions button")
      if (buttons.length !== 2) return
      observer.disconnect()
      await retry()
      buttons[0].click()
    })
    observer.observe(document.body, { subtree: true, childList: true })
    return { notesTop: await scrollPreview("notes.md", 3533) }
  }
  if (phase === "read-error") {
    await until("missing session reload action", () => one(".toast-error .toast-actions button"))
    check(!one(".tab"), "loaded a session while settings were locked")
    await retry()
    one(".toast-error .toast-actions button").click()
  }
  if (phase === "verify" || phase === "read-error") {
    const notesTop = await view("notes.md", previous.notesTop)
    check(tabs() === pair + ",notes.md", "lost tabs after retry")
    return { notesTop }
  }
  if (phase === "prepare") {
    await view("book.md", 0)
    const originalTheme = theme()
    const themeButton = one(".type-btn").parentElement.nextElementSibling
    themeButton.click()
    await frame()
    await frame()
    if (theme() === originalTheme) themeButton.click()
    await until("theme switch", () => theme() !== originalTheme)
    const selectedTheme = theme()
    await until("files pane open", () => one(".file-item"))
    one(".toolbar-left button").click()
    await until("files pane closed", () => !one(".files-pane"))
    const initial = scale()
    one(".type-btn").click()
    await until("Aa menu", () => one(".font-row"))
    one(".font-row button:last-child").click()
    await until("larger type", () => scale() > initial)
    one(".type-btn").click()
    await document.fonts.ready
    await view("book.md", 0)
    const fontScale = scale()
    const previewTop = await scrollPreview("book.md", 3247)
    const link = all(".preview a").find(node => node.textContent === "Reference")
    check(link, "missing Reference link")
    link.click()
    await view("ref.md")
    const details = one(".preview #details")
    check(details && Math.abs(details.getBoundingClientRect().top - one(".preview").getBoundingClientRect().top) < 24,
      "Reference link missed Details")
    const refTop = await scrollPreview("ref.md", 4731)
    shortcut("ArrowLeft", { altKey: true })
    await view("book.md", previewTop)
    // Reopen temporarily for sibling navigation, then collapse before measuring again.
    await newTab("book.md")
    await newTab("notes.md")
    one(".toolbar-left button").click()
    await until("files pane recollapsed", () => !one(".files-pane"))
    await view("notes.md", 0)
    const notesTop = await scrollPreview("notes.md", 2619)
    one(".tab.active .tab-close").click()
    await until("closed notes", () => tabs() === pair)
    await view("book.md", 0)
    one(".view-switch button:last-child").click()
    await view("book.md", 0, true)
    const editor = one(".cm-scroller")
    editor.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 1517 }))
    const started = performance.now()
    editor.scrollTop = 1517
    const requestedTop = editor.scrollTop
    check(Math.abs(requestedTop - 1517) < 2, "final source scroll failed")
    await Promise.race([
      frame().then(frame),
      new Promise(resolve => setTimeout(resolve, 70)),
    ])
    const position = sourcePosition()
    const correctionPx = position.sourceTop - requestedTop
    const elapsedMs = performance.now() - started
    check(elapsedMs < 400, "missed immediate close deadline")
    return { previewTop, ...position, refTop, notesTop, fontScale, selectedTheme, filesCollapsed: true,
      requestedTop, correctionPx, elapsedMs }
  }

  check(phase === "restore" && previous, "missing prepare results")
  const position = await verifySource()
  check(tabs() === pair && one(".tab:last-child.active"), "expected second book tab active")
  check(scale() === previous.fontScale, "font scale lost")
  check(theme() === previous.selectedTheme, "theme lost")
  check(!one(".files-pane") === previous.filesCollapsed, "files pane state changed")
  const fontScale = scale()
  one(".tab-select").click()
  const previewTop = await view("book.md", previous.previewTop)
  shortcut("ArrowRight", { altKey: true })
  const refTop = await view("ref.md", previous.refTop)
  shortcut("ArrowLeft", { altKey: true })
  const backTop = await view("book.md", previewTop)
  all(".tab-select")[1].click()
  const revisited = await verifySource()
  shortcut("T", { ctrlKey: true, shiftKey: true })
  const notesTop = await view("notes.md", previous.notesTop)
  check(tabs() === pair + ",notes.md", "reopened tabs out of order")
  return { previewTop, ...position, refTop, notesTop, fontScale, backTop, tabs: tabs(), revisited,
    selectedTheme: theme(), filesCollapsed: !one(".files-pane"), sourceDriftPx: position.sourceTop - previous.sourceTop }
}
