const test = require("node:test")
const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const status = require("../status.js")

// Run the real panel dispatch functions and completion handlers with controlled
// process completions. Pure reducer tests cannot exercise busy calls or retries.
const source = readFileSync(path.join(__dirname, "..", "Panel.qml"), "utf8")
function panel() {
  const w = {
    ...status.initialState(), dvbPath: "/test/dvb", requestSequence: 0,
    updateSequence: 0, updateAgain: false, listAgain: false,
    opened: false, updatedAt: "", logged: [], launched: [],
    Status: status, Date,
    Qt: { formatTime: () => "12:00" },
    close() { w.opened = false },
    locate: { find() { throw new Error("unexpected path lookup") } }
  }
  w.root = w
  w.console = { warn: (...args) => w.logged.push(args) }
  w.Commons = { Util: { execArgv: (argv) => w.launched.push(argv) } }
  const context = vm.createContext(w)
  for (const match of source.matchAll(/^  function \w+\([^\n]*\) \{[\s\S]*?^  \}/gm)) {
    vm.runInContext(match[0], context)
  }
  for (const match of source.matchAll(/^  DvbCommand \{\n    id: (\w+)([\s\S]*?)^  \}/gm)) {
    const handler = match[2].match(/onDone: (function\([^\n]*\) \{[\s\S]*?)\n    \}/)
    assert.ok(handler, `missing ${match[1]} completion handler`)
    const call = {
      pending: false, sequence: 0, starts: 0,
      run(binary, args) {
        if (call.pending || binary === "") return false
        call.pending = true
        call.starts++
        call.argv = [binary, ...args]
        return true
      },
      complete(code, out = "", err = "") {
        assert.ok(call.pending, `${match[1]} was not running`)
        call.pending = false
        vm.runInContext(`(function(sequence) { return (${handler[1]}\n    }); })`, context)(call.sequence)(code, out, err)
      }
    }
    w[match[1]] = call
  }
  return w
}

const question = { kind: "question", id: "q1", project: "p1", title: "Approve plan?" }
const list = JSON.stringify({ needs_you: 1, needs_you_items: [question] })
const available = "dvb 0.1.78 is installed; 0.1.79 is available. Install it with: dvb update"
const bar = JSON.stringify({ needs_you: 1 })

for (const [code, out, err] of [[0, list, ""], [1, "", "list endpoint failed"], [status.TIMED_OUT, "", ""]]) {
  test(`a refresh during a list read cannot suppress its completion (${code})`, () => {
    const w = panel()
    if (code !== 0) {
      w.readList()
      w.listCommand.complete(0, list)
      assert.equal(status.visible(w.state()), true)
    }
    w.readList()
    // A 10-second poll (or a manual refresh) overtakes a 12-second list read.
    for (let i = 0; i < 3; i++) {
      w.refreshNow()
      if (w.barRead.pending) w.barRead.complete(0, bar)
      w.listCommand.complete(code, out, err)
      if (code === 0) {
        assert.equal(w.listRead, true, "a successful list must become visible")
        assert.equal(w.items[0].id, "q1")
      } else {
        assert.equal(w.lastLogged, code === status.TIMED_OUT ? "timeout" : "failed")
        assert.equal(status.visible(w.state()), false)
      }
      assert.equal(w.listCommand.pending, true, "the busy refresh should be retried")
    }
    assert.equal(w.logged.length, code === 0 ? 0 : 1)
  })
}

test("a missing binary during a queued list refresh discards its path and stops retrying", () => {
  const w = panel()
  w.readList()
  w.refreshNow()
  if (w.barRead.pending) w.barRead.complete(0, bar)
  w.listCommand.complete(127)
  assert.equal(w.dvbPath, "")
  assert.equal(w.lastLogged, "missing")
  assert.equal(w.listCommand.pending, false)
  assert.equal(w.listAgain, false)
  w.apply(status.located(w.state(), 1, ""))
  assert.equal(w.notInstalled, true)
  assert.equal(status.visible(w.state()), true)
  assert.equal(w.logged.length, 1)
})

test("opening the panel during a count read queues a fresh list after it", () => {
  const w = panel()
  w.refreshNow()
  w.readList()
  assert.equal(w.listCommand.pending, false, "status calls must not overlap")
  w.barRead.complete(0, '{"needs_you":0}')
  assert.equal(w.listCommand.pending, true)
  w.listCommand.complete(0, list)
  assert.equal(w.needsYou, 1)
  assert.equal(status.visible(w.state()), true)
})

test("a count refresh after a completed list clears resolved rows", () => {
  const w = panel()
  w.readList()
  w.listCommand.complete(0, list)
  w.opened = true
  w.refreshNow()
  w.barRead.complete(0, '{"needs_you":0}')
  assert.equal(w.needsYou, 0)
  assert.equal(w.items.length, 0)
  assert.equal(w.opened, false)
})

test("a pending update check cannot restore an offer after Update dvb is clicked", () => {
  const w = panel()
  w.apply(status.updateDone(w.state(), 0, available, ""))
  w.checkUpdate()
  w.updateDvb()
  w.updateCheck.complete(0, available)
  assert.equal(w.updateTo, "")
  assert.equal(w.launched.length, 1)
  assert.equal(w.updateCheck.pending, false)
  w.checkUpdate()
  w.updateCheck.complete(0, available)
  assert.equal(w.updateTo, "0.1.79", "a subsequent scheduled check can offer again")
})

test("a check from a removed binary cannot restore its update offer", () => {
  const w = panel()
  w.checkUpdate()
  w.apply(status.located(w.state(), 1, ""))
  w.updateCheck.complete(0, available)
  assert.equal(w.notInstalled, true)
  assert.equal(w.updateTo, "")
  assert.equal(w.logged.length, 1)
})

test("rediscovery during an obsolete update check queues a check for the new binary", () => {
  const w = panel()
  w.checkUpdate()
  w.apply(status.located(w.state(), 1, ""))
  const result = status.located(w.state(), 0, "/new/dvb")
  w.apply(result)
  w.dvbPath = result.path
  // The update timer triggers when the new path becomes available.
  w.checkUpdate()
  w.updateCheck.complete(0, available)
  assert.equal(w.updateTo, "")
  assert.equal(w.updateCheck.pending, true)
  assert.equal(w.updateCheck.argv[0], "/new/dvb")
  w.updateCheck.complete(0, "dvb 0.1.79 is the newest release")
  assert.equal(w.updateTo, "")
  assert.equal(w.updateLogged, "")
})

// Run the statement Panel.qml declares for a trigger, so these tests follow
// its real calls rather than a copy of them.
function trigger(w, pattern) {
  const match = source.match(pattern)
  assert.ok(match, `missing trigger ${pattern}`)
  vm.runInContext(match[1], w)
}
const manualRefreshes = {
  "the IPC refresh": /function refresh\(\): string \{ (root\.\w+\(\)); return "ok" \}/,
  "a middle click": /buttonCode === Qt\.MiddleButton\) (root\.\w+\(\))/,
  "r in the panel": /if \(t === "r" \|\| t === "R"\) (root\.\w+\(\))/
}
const statusTimer = /Timer \{\n    interval: root\.refreshIntervalSec[^\n]*\n[\s\S]*?onTriggered: (root\.\w+\(\))/
const panelOpened = /^  onOpenedChanged: if \(opened\) \{\n([\s\S]*?)\n  \}/m
const current = "dvb 0.1.79 is the newest release"

for (const [name, pattern] of Object.entries(manualRefreshes)) {
  test(`${name} reloads the status and checks for an update`, () => {
    const w = panel()
    trigger(w, pattern)
    assert.deepEqual(w.barRead.argv, ["/test/dvb", "status", "--bar"])
    assert.deepEqual(w.updateCheck.argv, ["/test/dvb", "update", "--check"])
  })
}

test("opening the panel checks for an update", () => {
  const w = panel()
  Object.assign(w, { cursor: {}, panelFlick: null, keyCatcher: { forceActiveFocus() {} } })
  w.Qt.callLater = (f) => f()
  w.opened = true
  trigger(w, panelOpened)
  assert.equal(w.cursor, null)
  assert.deepEqual(w.updateCheck.argv, ["/test/dvb", "update", "--check"])
  assert.equal(w.updateCheck.starts, 1)
  assert.equal(w.barRead.starts, 0, "the list carries the count")
  assert.deepEqual(w.listCommand.argv, ["/test/dvb", "status", "--json"])
  assert.equal(w.listCommand.starts, 1)
})

test("the status timer reloads the status only", () => {
  const w = panel()
  trigger(w, statusTimer)
  assert.deepEqual(w.barRead.argv, ["/test/dvb", "status", "--bar"])
  assert.equal(w.updateCheck.starts, 0)
})

test("a manual refresh during an update check queues one check after it", () => {
  const w = panel()
  w.checkUpdate()
  trigger(w, manualRefreshes["a middle click"])
  assert.equal(w.updateCheck.starts, 1, "checks must not overlap")
  assert.equal(w.updateAgain, true)
  w.updateCheck.complete(0, available)
  assert.equal(w.updateCheck.starts, 2)
  assert.equal(w.updateAgain, false)
  w.updateCheck.complete(0, current)
  assert.equal(w.updateTo, "")
  assert.equal(w.updateCheck.pending, false)
})

test("a manual refresh after a terminal update removes the update row", () => {
  const w = panel()
  w.checkUpdate()
  w.updateCheck.complete(0, available)
  assert.equal(w.updateTo, "0.1.79")
  assert.equal(status.cursorAt([], 0, w.updateTo !== "").update, true)
  // `dvb update` ran in a terminal; the widget learns of it only by checking.
  trigger(w, manualRefreshes["r in the panel"])
  w.barRead.complete(0, '{"needs_you":0}')
  w.updateCheck.complete(0, current)
  assert.equal(w.updateTo, "")
  assert.equal(status.visible(w.state()), false)
  assert.deepEqual(status.cursorAt([], 0, w.updateTo !== ""), { cockpit: true })
})
