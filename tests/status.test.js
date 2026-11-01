const test = require("node:test")
const assert = require("node:assert/strict")
const status = require("../status.js")

const list = JSON.stringify({
  running: 1,
  needs_you: 3,
  warnings: [],
  only: null,
  questions: [],
  needs_you_items: [
    { kind: "task", id: "t-1", project: "p1", project_name: "dvb", title: "Add the status parser", state: "failed", reason: "tests failed", question: null, command: "dvb retry t-1" },
    { kind: "task", id: "t-2", project: "p2", project_name: "notes", title: "Write the release notes", state: "stopped", reason: null, command: "dvb resume t-2" },
    { kind: "question", id: "q-1", project: "p1", project_name: "dvb", title: "Approve the plan?", command: "dvb answer q-1 <n>" }
  ]
})

test("count: --bar gives the need-you number", () => {
  assert.equal(status.parseBar('{"running":2,"needs_you":3}\n'), 3)
  assert.equal(status.parseBar('{"running":0,"needs_you":0,"warnings":["cache_isolation_missing"]}'), 0)
})

test("count: the badge caps at 9+", () => {
  assert.equal(status.badgeText(1), "1")
  assert.equal(status.badgeText(9), "9")
  assert.equal(status.badgeText(10), "9+")
})

test("list: items in dvb's order with the fields the panel uses", () => {
  assert.deepEqual(status.parseList(list), [
    { kind: "task", id: "t-1", project: "p1", projectName: "dvb", title: "Add the status parser", state: "failed", reason: "tests failed" },
    { kind: "task", id: "t-2", project: "p2", projectName: "notes", title: "Write the release notes", state: "stopped", reason: "" },
    { kind: "question", id: "q-1", project: "p1", projectName: "dvb", title: "Approve the plan?", state: "", reason: "" }
  ])
})

test("list: an item without a kind or an id is skipped", () => {
  const out = status.parseList(JSON.stringify({ needs_you: 2, needs_you_items: [{ kind: "task", title: "x" }, { id: "q" }, null, 4, { kind: "question", id: "q-2" }] }))
  assert.deepEqual(out.map((i) => i.id), ["q-2"])
})

test("list: labels, urgency and routes", () => {
  const [failed, stopped, question] = status.parseList(list)
  assert.deepEqual(status.kindLabel(failed), { text: "FAILED", urgent: true })
  assert.deepEqual(status.kindLabel(stopped), { text: "STOPPED", urgent: false })
  assert.deepEqual(status.kindLabel(question), { text: "QUESTION", urgent: false })
  assert.deepEqual(status.appArgv(failed), ["dvb", "app", "--route", "/task/t-1"])
  assert.deepEqual(status.appArgv(question), ["dvb", "app", "--route", "/decision/q-1"])
})

test("list: a paused project and a parked plan open their project's page", () => {
  const out = JSON.stringify({
    needs_you: 0,
    needs_you_items: [
      { kind: "plan", id: "g-1", project: "p1", project_name: "dvb", title: "Ship the widget", command: "dvb resume g-1" },
      { kind: "project", id: "p2", project: "p2", project_name: "notes", title: "notes", command: "dvb resume notes" }
    ]
  })
  const [plan, project] = status.parseList(out)
  assert.deepEqual(status.appArgv(plan), ["dvb", "app", "--route", "/project/p1"])
  assert.deepEqual(status.appArgv(project), ["dvb", "app", "--route", "/project/p2"])
  assert.deepEqual(status.appArgv({ ...plan, project: "../setup" }), ["dvb", "app"])
  assert.deepEqual(status.appArgv({ ...plan, project: "" }), ["dvb", "app"])
  assert.deepEqual(status.appArgv({ ...project, id: "a?b=1" }), ["dvb", "app"])
})

test("list: no route for an unknown kind or an id that is not a plain path", () => {
  assert.deepEqual(status.appArgv({ kind: "goal", id: "g-1" }), ["dvb", "app"])
  assert.deepEqual(status.appArgv({ kind: "task", id: "../setup" }), ["dvb", "app"])
  assert.deepEqual(status.appArgv({ kind: "task", id: "a?b=1" }), ["dvb", "app"])
  assert.deepEqual(status.appArgv(null), ["dvb", "app"])
})

test("list: each row names its project from the item, or shows its id without a name", () => {
  assert.deepEqual(status.parseList(list).map(status.projectLabel), ["dvb", "notes", "dvb"])
  const [unnamed] = status.parseList(JSON.stringify({ needs_you_items: [{ kind: "task", id: "t-3", project: "p3", project_name: null }] }))
  assert.equal(status.projectLabel(unnamed), "p3")
})

test("empty: nothing waiting", () => {
  assert.equal(status.parseBar('{"running":0,"needs_you":0}'), 0)
  assert.deepEqual(status.parseList('{"running":0,"needs_you":0,"needs_you_items":[]}'), [])
})

test("malformed output is not a status", () => {
  for (const out of ["", "  \n", "not json", "[]", "null", "3", '{"running":1}', '{"needs_you":"3"}', '{"needs_you":-1}', "error: engine unreachable"]) {
    assert.equal(status.parseBar(out), null, out)
  }
  for (const out of ["", "not json", '{"needs_you":1}', '{"needs_you_items":{}}', "[]"]) {
    assert.equal(status.parseList(out), null, out)
  }
})

test("dvb missing: exit 127 is its own state", () => {
  assert.deepEqual(status.failure(127, "bash: line 1: exec: dvb: not found\n"), {
    state: "missing",
    message: "dvb not found on PATH; the widget offers Install dvb"
  })
})

test("engine unreachable: the first line of stderr is logged", () => {
  assert.deepEqual(status.failure(1, "\nerror: the engine is not reachable\nmore\n"), {
    state: "failed",
    message: "dvb status failed: error: the engine is not reachable"
  })
  assert.equal(status.failure(2, "").message, "dvb status failed: exit code 2")
  assert.equal(status.failure(0, "").message, "dvb status failed: unexpected output")
})

test("dvb path: the last absolute path the login shell prints", () => {
  assert.equal(status.parseWhich("/usr/local/bin/dvb\n"), "/usr/local/bin/dvb")
  assert.equal(status.parseWhich("Welcome back!\n/usr/bin/dvb\n"), "/usr/bin/dvb")
  assert.equal(status.parseWhich(""), "")
  assert.equal(status.parseWhich("dvb: aliased to something"), "")
})

test("a call the watchdog stopped is its own failure", () => {
  assert.deepEqual(status.failure(status.TIMED_OUT, ""), {
    state: "timeout",
    message: "dvb status did not finish in 15 s; stopped it"
  })
})

test("each failure state logs once", () => {
  assert.equal(status.shouldLog("", "missing"), true)
  assert.equal(status.shouldLog("missing", "missing"), false)
  assert.equal(status.shouldLog("missing", "failed"), true)
  assert.equal(status.shouldLog("failed", ""), false)
})

// The panel's state changes, driven the way Panel.qml's handlers drive them.
function widget() {
  const w = {
    state: status.initialState(),
    sequence: 0,
    logged: [],
    opened: false,
    apply(result) {
      w.state = result.state
      w.logged.push(...result.log)
      if (result.close) w.opened = false
      return result
    },
    count(n) { return w.apply(status.barDone(w.state, 0, JSON.stringify({ needs_you: n }), "", ++w.sequence)) },
    failCount(code = 1, err = "engine unreachable") { return w.apply(status.barDone(w.state, code, "", err, ++w.sequence)) },
    refresh(items, n = items.length) { return w.apply(status.listDone(w.state, 0, JSON.stringify({ needs_you: n, needs_you_items: items }), "", ++w.sequence)) },
    fail(code = 1, err = "engine unreachable") { return w.apply(status.listDone(w.state, code, "", err, ++w.sequence)) },
    check(out, code = 0, err = "") { return w.apply(status.updateDone(w.state, code, out, err)) },
    get visible() { return status.visible(w.state) }
  }
  return w
}

const question = { kind: "question", id: "q1", project: "p1", title: "Approve plan?" }
const task1 = { kind: "task", id: "t1", project: "p1", title: "First task" }
const task2 = { kind: "task", id: "t2", project: "p2", title: "Second task" }

test("dvb found: polls run that path and the widget hides while nothing waits", () => {
  const w = widget()
  assert.equal(w.apply(status.located(w.state, 0, "/usr/bin/dvb\n")).path, "/usr/bin/dvb")
  assert.deepEqual(w.logged, [])
  assert.equal(w.state.notInstalled, false)
  assert.equal(w.visible, false)
})

test("dvb not installed: the icon shows without a count, logs once, and the panel stays open", () => {
  const w = widget()
  assert.equal(w.apply(status.located(w.state, 1, "")).path, "")
  assert.equal(w.state.notInstalled, true)
  assert.equal(w.state.needsYou, 0)
  assert.equal(w.visible, true)
  w.opened = true
  for (let i = 0; i < 3; i++) {
    assert.equal(w.apply(status.located(w.state, 1, "")).path, "")
    assert.equal(w.opened, true)
    assert.equal(w.visible, true)
  }
  assert.deepEqual(w.logged, ["dvb not found on PATH; the widget offers Install dvb"])
  assert.deepEqual(status.activateArgv(w.state.items, null, true), status.installArgv())
  assert.deepEqual(status.activateArgv(w.state.items, { cockpit: true }, true), status.installArgv())
})

test("dvb installed later: the panel closes and the widget behaves as before", () => {
  const w = widget()
  w.count(1)
  w.refresh([question])
  w.apply(status.located(w.state, 0, ""))
  assert.equal(w.state.notInstalled, true)
  assert.deepEqual(w.state.items, [])
  w.opened = true
  assert.equal(w.apply(status.located(w.state, 0, "/usr/local/bin/dvb\n")).path, "/usr/local/bin/dvb")
  assert.equal(w.opened, false)
  assert.equal(w.state.notInstalled, false)
  assert.equal(w.visible, false)
  w.count(1)
  w.refresh([question])
  assert.equal(w.visible, true)
  assert.deepEqual(status.activateArgv(w.state.items, null, w.state.notInstalled), ["dvb", "app", "--route", "/decision/q1"])
})

test("Install dvb opens dvb's install guide and runs nothing else", () => {
  assert.equal(status.INSTALL_GUIDE_URL, "https://github.com/broken-branch/dvb#quick-start")
  assert.deepEqual(status.installArgv(), ["xdg-open", "https://github.com/broken-branch/dvb#quick-start"])
  assert.equal(status.INSTALL_STEPS, undefined)
  assert.equal(status.INSTALL_COMMAND, undefined)
})

test("a failed list read closes a panel opened before any successful count", () => {
  const w = widget()
  w.opened = true
  w.fail()
  assert.equal(w.opened, false)
})

test("a count of 0 closes the panel; a count above 0 asks for the list", () => {
  const w = widget()
  assert.equal(w.count(2).readList, true)
  w.refresh([question, task1])
  w.opened = true
  assert.equal(w.count(0).readList, false)
  assert.equal(w.opened, false)
  assert.equal(w.visible, false)
})

test("a list read with a count of 0 clears the rows and closes the panel without waiting for the next count", () => {
  const w = widget()
  w.count(1)
  w.refresh([question])
  w.opened = true
  const result = w.refresh([], 0)
  assert.equal(result.close, true)
  assert.equal(w.opened, false)
  assert.deepEqual(w.state.items, [])
  assert.equal(w.state.needsYou, 0)
  assert.equal(w.visible, false)
})

test("a list read takes the count from needs_you, not from the rows", () => {
  const w = widget()
  w.count(1)
  const plan = { kind: "plan", id: "g1", project: "p1", title: "Parked plan" }
  w.refresh([plan, question], 1)
  assert.equal(w.state.needsYou, 1)
  assert.equal(w.visible, true)
  w.opened = true
  w.refresh([plan], 0)
  assert.deepEqual(w.state.items, [])
  assert.equal(w.opened, false)
  assert.equal(w.visible, false)
})

test("a list read with a count of 0 keeps the panel open while an update is offered", () => {
  const w = widget()
  w.count(1)
  w.refresh([question])
  w.check(available)
  w.opened = true
  assert.equal(w.refresh([], 0).close, false)
  assert.equal(w.opened, true)
  assert.equal(w.visible, true)
  assert.deepEqual(w.state.items, [])
})

test("a list read without a needs_you count is not a status", () => {
  const w = widget()
  w.count(1)
  w.apply(status.listDone(w.state, 0, JSON.stringify({ needs_you_items: [question] }), "", ++w.sequence))
  assert.equal(w.visible, false)
  assert.deepEqual(w.logged, ["dvb status failed: unexpected output"])
})

for (const code of [1, 127, 0]) {
  test(`bar success alternating with list failure (${code}) stays hidden and logs once until recovery`, () => {
    const w = widget()
    for (let refresh = 0; refresh < 3; refresh++) {
      w.count(3)
      assert.equal(w.visible, false)
      w.fail(code)
      assert.equal(w.visible, false)
      assert.equal(w.logged.length, 1)
    }
    w.count(2)
    assert.equal(w.visible, false)
    w.refresh([question, task1])
    assert.equal(w.visible, true)
    assert.equal(w.state.needsYou, 2)
    assert.equal(w.state.lastLogged, "")
    w.count(2)
    w.fail(code)
    assert.equal(w.visible, false)
    assert.equal(w.logged.length, 2)
    w.count(2)
    w.fail(code)
    assert.equal(w.logged.length, 2)
  })

  test(`list failure (${code}) hides and closes the widget, keeps cached rows and logs once`, () => {
    const w = widget()
    w.count(3)
    w.refresh([question, task1, task2])
    const cached = w.state.items
    w.opened = true
    w.fail(code)
    w.fail(code)
    assert.equal(w.state.needsYou, 0)
    assert.equal(w.visible, false)
    assert.equal(w.opened, false)
    assert.equal(w.state.items, cached)
    assert.equal(w.logged.length, 1)
    w.refresh([task2])
    assert.equal(w.state.items[0].id, "t2")
    assert.equal(w.state.lastLogged, "")
  })
}

test("bar failure invalidates list visibility until both status reads recover", () => {
  const w = widget()
  w.count(1)
  w.refresh([question])
  assert.equal(w.visible, true)
  w.failCount()
  assert.equal(w.visible, false)
  w.count(1)
  assert.equal(w.visible, false)
  assert.equal(w.state.lastLogged, "failed")
  w.refresh([question])
  assert.equal(w.visible, true)
  assert.equal(w.state.lastLogged, "")
})

test("a vanished binary hides stale status and asks to discard its cached path", () => {
  const w = widget()
  w.count(1)
  w.refresh([question])
  w.opened = true
  assert.equal(w.failCount(127, "").missing, true)
  assert.equal(w.visible, false)
  assert.equal(w.opened, false)
  assert.equal(w.fail(127, "").missing, true)
  assert.deepEqual(w.logged, ["dvb not found on PATH; the widget offers Install dvb"])
  w.apply(status.located(w.state, 0, "/new/bin/dvb\n"))
  w.count(1)
  w.refresh([question])
  assert.equal(w.visible, true)
})

test("a stuck call the watchdog stops hides the widget, logs once, and the next poll recovers", () => {
  const w = widget()
  w.count(1)
  w.refresh([question])
  for (let poll = 0; poll < 3; poll++) {
    w.failCount(status.TIMED_OUT, "")
    assert.equal(w.visible, false)
  }
  assert.deepEqual(w.logged, ["dvb status did not finish in 15 s; stopped it"])
  assert.equal(w.count(1).readList, true)
  w.refresh([question])
  assert.equal(w.visible, true)
  w.failCount(status.TIMED_OUT, "")
  assert.equal(w.logged.length, 2)
})

test("keyboard selection follows the same item after removal, insertion and reorder", () => {
  let cursor = null
  cursor = status.moveCursor([question, task1, task2], cursor, 1)
  cursor = status.moveCursor([question, task1, task2], cursor, 1)
  assert.equal(status.cursorIndex([task1, task2], cursor), 0)
  const reordered = [task2, question, task1]
  assert.equal(status.cursorIndex(reordered, cursor), 2)
  assert.deepEqual(status.activateArgv(reordered, cursor), ["dvb", "app", "--route", "/task/t1"])
})

test("pointer selection shares the keyboard cursor's row and cockpit identities", () => {
  assert.deepEqual(status.cursorAt([question, task1], 1), { kind: "task", id: "t1" })
  assert.deepEqual(status.cursorAt([question, task1], 2), { cockpit: true })
  assert.deepEqual(status.cursorAt([], 0), { cockpit: true })
})

test("Open cockpit stays selected when rows are inserted or removed", () => {
  const cursor = status.moveCursor([task1], null, -1)
  assert.equal(status.cursorIndex([question, task1, task2], cursor), 3)
  assert.equal(status.cursorIndex([], cursor), 0)
  assert.deepEqual(status.activateArgv([], cursor), ["dvb", "app"])
})

test("the cursor stops at the first row and at Open cockpit", () => {
  const items = [question, task1]
  let cursor = status.moveCursor(items, null, 1)
  cursor = status.moveCursor(items, cursor, -1)
  assert.equal(status.cursorIndex(items, cursor), 0)
  for (let i = 0; i < 4; i++) cursor = status.moveCursor(items, cursor, 1)
  assert.equal(status.cursorIndex(items, cursor), 2)
})

test("removing the selected item leaves Enter inactive until deliberate navigation", () => {
  let cursor = status.moveCursor([question, task1, task2], null, 1)
  cursor = status.moveCursor([question, task1, task2], cursor, 1)
  const after = [question, task2]
  assert.equal(status.cursorIndex(after, cursor), -1)
  assert.equal(status.activateArgv(after, cursor), null)
  cursor = status.moveCursor(after, cursor, 1)
  assert.deepEqual(status.activateArgv(after, cursor), ["dvb", "app", "--route", "/decision/q1"])
})

test("selection distinguishes task and question ids; fresh Enter opens the first row", () => {
  const sameId = { ...question, id: "t1" }
  const cursor = status.moveCursor([task1, sameId], null, 1)
  assert.deepEqual(status.activateArgv([sameId, task1], cursor), ["dvb", "app", "--route", "/task/t1"])
  assert.deepEqual(status.activateArgv([question], null), ["dvb", "app", "--route", "/decision/q1"])
  assert.deepEqual(status.activateArgv([], null), ["dvb", "app"])
})

const newest = "dvb 0.1.78 is the newest release\n"
const available = "dvb 0.1.78 is installed; 0.1.79 is available. Install it with: dvb update\n"

test("a packaged check clears an offered update without logging a failure", () => {
  const w = widget()
  w.count(0)
  w.check(available)
  w.opened = true
  w.check("dvb came from your package manager; update it with `yay -Syu dvb-bin`.\n")
  assert.equal(w.state.updateTo, "")
  assert.equal(w.visible, false)
  assert.equal(w.opened, false)
  assert.deepEqual(w.logged, [])
})

test("update check: the newest release, a newer one, or neither of the two lines", () => {
  assert.equal(status.parseUpdate(newest), "")
  assert.equal(status.parseUpdate(available), "0.1.79")
  for (const out of ["", "dvb 0.1.78 is installed\n", "dvb is now 0.1.79 on this box", "dvb 0.1.78 is installed; 0.1.79 is available.", "dvb 0.1.78 is the newest release\nmore", "error: no release"]) {
    assert.equal(status.parseUpdate(out), null, out)
  }
})

test("a newer release shows the icon while nothing needs you; the count stays 0", () => {
  const w = widget()
  w.count(0)
  assert.equal(w.visible, false)
  w.check(available)
  assert.equal(w.state.updateTo, "0.1.79")
  assert.equal(w.state.needsYou, 0)
  assert.equal(w.visible, true)
  w.opened = true
  assert.equal(w.count(0).close, false)
  assert.equal(w.opened, true)
  assert.deepEqual(w.logged, [])
})

test("a newer release does not change the need-you count", () => {
  const w = widget()
  w.count(2)
  w.refresh([question, task1])
  w.check(available)
  assert.equal(w.state.needsYou, 2)
  assert.deepEqual(w.state.items.map((i) => i.id), ["q1", "t1"])
  assert.equal(w.visible, true)
})

for (const item of [question, task1]) {
  test(`a zero count clears the resolved ${item.kind} while an update keeps the panel open`, () => {
    const w = widget()
    w.count(1)
    w.refresh([item])
    w.check(available)
    w.opened = true
    const cursor = status.cursorAt(w.state.items, 0, true)

    const result = w.count(0)
    assert.deepEqual(w.state.items, [])
    assert.equal(w.state.listRead, true)
    assert.equal(w.state.needsYou, 0)
    assert.equal(result.readList, false)
    assert.equal(w.opened, true)
    assert.equal(w.visible, true)
    assert.equal(w.state.updateTo, "0.1.79")
    assert.equal(status.activateArgv(w.state.items, cursor, false, true), null)
    assert.deepEqual(status.activateArgv(w.state.items, null, false, true), ["dvb", "app"])
    assert.deepEqual(w.logged, [])
  })
}

test("the newest release offers nothing and closes a panel the offer alone kept open", () => {
  const w = widget()
  w.count(0)
  w.check(available)
  w.opened = true
  w.check(newest)
  assert.equal(w.state.updateTo, "")
  assert.equal(w.visible, false)
  assert.equal(w.opened, false)
})

for (const [code, out, err, line] of [
  [1, "", "error: the engine is not reachable\n", "dvb update --check failed: error: the engine is not reachable"],
  [0, "something else\n", "", "dvb update --check failed: unexpected output"],
  [status.TIMED_OUT, "", "", "dvb update --check did not finish in 15 s; stopped it"]
]) {
  test(`a failed update check (${code}) offers nothing new and logs once until a check succeeds`, () => {
    const w = widget()
    w.count(0)
    w.check(out, code, err)
    w.check(out, code, err)
    assert.equal(w.state.updateTo, "")
    assert.equal(w.visible, false)
    assert.deepEqual(w.logged, [line])
    w.check(available)
    assert.equal(w.visible, true)
    w.check(out, code, err)
    assert.equal(w.visible, false)
    assert.deepEqual(w.logged, [line, line])
  })
}

test("an offered update hides while status reads fail and shows again after a count of 0", () => {
  const w = widget()
  w.count(0)
  w.check(available)
  w.failCount()
  assert.equal(w.visible, false)
  w.count(0)
  assert.equal(w.visible, true)
  assert.equal(w.state.listRead, true)
  assert.deepEqual(w.logged, ["dvb status failed: engine unreachable"])
})

test("dvb not installed drops an offered update", () => {
  const w = widget()
  w.check(available)
  w.apply(status.located(w.state, 1, ""))
  assert.equal(w.state.updateTo, "")
})

test("Update dvb opens Omarchy's terminal running dvb update, shown before it runs", () => {
  assert.deepEqual(status.updateArgv(), ["omarchy-launch-floating-terminal-with-presentation", "(set -x && dvb update)"])
})

test("the cursor runs over the rows, Update dvb, then Open cockpit", () => {
  const items = [question, task1]
  let cursor = status.moveCursor(items, null, 1, true)
  for (let i = 0; i < 2; i++) cursor = status.moveCursor(items, cursor, 1, true)
  assert.deepEqual(cursor, { update: true })
  assert.equal(status.cursorIndex(items, cursor, true), 2)
  assert.deepEqual(status.activateArgv(items, cursor, false, true), status.updateArgv())
  cursor = status.moveCursor(items, cursor, 1, true)
  assert.deepEqual(cursor, { cockpit: true })
  assert.equal(status.cursorIndex(items, cursor, true), 3)
  assert.deepEqual(status.moveCursor(items, cursor, 1, true), { cockpit: true })
  assert.deepEqual(status.moveCursor([], null, -1, true), { cockpit: true })
  assert.deepEqual(status.cursorAt([], 0, true), { update: true })
})

test("Enter never starts an update without the cursor on Update dvb, nor once the offer has gone", () => {
  assert.deepEqual(status.activateArgv([], null, false, true), ["dvb", "app"])
  assert.equal(status.activateArgv([], { update: true }, false, false), null)
  assert.equal(status.cursorIndex([], { update: true }, false), -1)
  assert.equal(status.cursorIndex([task1], { cockpit: true }, false), 1)
})

for (const reply of [
  [0, JSON.stringify({ needs_you: 1, needs_you_items: [] }), ""],
  [127, "", "missing executable"],
  [status.TIMED_OUT, "", ""]
]) {
  test(`an older list completion (${reply[0]}) cannot replace a newer zero count`, () => {
    const w = widget()
    w.count(1)
    w.refresh([question])
    w.opened = true
    const pendingList = ++w.sequence
    w.count(0)
    const cleared = w.state
    const result = w.apply(status.listDone(w.state, ...reply, pendingList))
    assert.equal(w.state, cleared)
    assert.equal(w.state.needsYou, 0)
    assert.equal(w.visible, false)
    assert.equal(w.opened, false)
    assert.deepEqual(w.state.items, [])
    assert.deepEqual(w.logged, [])
    assert.equal(result.missing, undefined)
  })
}

test("a newer list supplies its count and an older bar completion cannot replace it", () => {
  const w = widget()
  w.count(0)
  const pendingBar = ++w.sequence
  w.refresh([question], 2)
  const fresh = w.state
  w.apply(status.barDone(w.state, 0, '{"needs_you":0}', "", pendingBar))
  assert.equal(w.state, fresh)
  assert.equal(w.state.needsYou, 2)
  assert.equal(w.visible, true)
  assert.equal(w.state.items.length, 1)
})
