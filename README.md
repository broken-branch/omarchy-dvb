# dvb for the Omarchy bar

A bar widget for [Omarchy](https://omarchy.org) that shows when
[dvb](https://github.com/broken-branch/dvb#readme) needs you.

![An Omarchy-style desktop in Tokyo Night: the bar's dvb icon with a badge of 3, the widget's panel open on the same three waiting items, and the dvb cockpit's Now screen showing 3 need you](preview.png)

*Rendered from dvb's demo data, not a screenshot of a real desktop: the bar and
panel are drawn to match the widget, and the cockpit is dvb's own app. On your
machine the colours and sizes follow your Omarchy theme.*

## What it shows

- **One bar icon with a count badge**, only while something waits for you: a
  plan to approve or an open question, or a failed or stopped task (dvb's
  "need you" count). When nothing waits, the icon takes no space in the bar.
- **A panel** (left click) listing each waiting item: the question's subject
  or the task's title, its kind (`QUESTION`, `FAILED` or `STOPPED`) and the
  project. Hover a failed task to read why it failed.
- **An "Install dvb" link while dvb is not installed**: the icon shows
  without a badge, and its panel offers **Install dvb**, which opens dvb's
  install guide in your browser (see [Install](#install)).
- **An "Update dvb" row when `dvb update --check`, run at start and every 6
  hours, finds a newer release**: the icon shows without changing the count,
  and the row opens a terminal that runs `dvb update`.
- **Clicks open dvb's cockpit**: an item opens its page with
  `dvb app --route`, and "Open cockpit" (or a right click on the icon) runs
  `dvb app`. A middle click, or `r` in the panel, refreshes now.

It reads `dvb status --bar` for the count and `dvb status --json` for the list,
every 30 seconds by default (set **Refresh interval** in the widget's settings,
10 to 600 seconds). When dvb's engine is not reachable or a call does not
finish within 15 seconds, the widget stays hidden and writes one line to the
shell log.

## Install

```sh
omarchy plugin add https://github.com/broken-branch/omarchy-dvb --enable
```

Plugins are added disabled; `--enable` turns this one on and puts the widget
in the bar's right section. If you added it without `--enable`, run
`omarchy plugin enable io.github.broken-branch.dvb`. To put it somewhere else
in the bar, use `omarchy bar move`, for example
`omarchy bar move io.github.broken-branch.dvb --section left`.

dvb itself is installed separately, as its
[README quick start](https://github.com/broken-branch/dvb#quick-start) describes.
If `dvb` is not on your `PATH` yet, the bar shows the dvb icon without a
badge; click it and choose **Install dvb** to open that guide in your browser.
Once `dvb` is on your `PATH`, the widget shows only when dvb needs you.

The widget installs nothing and runs nothing with raised privileges. dvb's own
installer asks for your password when you run it, as its README explains.

## Remove

```sh
omarchy plugin remove io.github.broken-branch.dvb
```

## Compatibility

The widget finds `dvb` on the login shell's `PATH`; it does not pin or check a
minimum engine version. It expects `dvb status --bar` to return a JSON object
with a finite, non-negative numeric `needs_you`. `dvb status --json` must also
include a `needs_you_items` array. Each row needs non-empty string `kind` and
`id` fields; the panel also reads `project`, `project_name`, `title`, `state`
and `reason`, using empty strings when those fields are absent. Items without
a kind or id are skipped. Routes accept only letters, digits, `-` and `_` in
IDs. An unrecognized status shape hides the widget until a successful read.

The update row parses `dvb update --check` output; it is a release notice, not
a compatibility check. For the engine's architecture, see
[dvb's core state module](https://github.com/broken-branch/dvb/blob/HEAD/crates/dvb-core/src/state/mod.rs).

## Development

Run `node --test tests/status.test.js` for the [status tests](tests/status.test.js):
parsing, labels, routes, argument arrays, keyboard selection and failure/recovery
state changes, without Qt or a running dvb engine. Run
`node --test tests/process.test.js` for the [process test](tests/process.test.js):
offscreen Quickshell checks of output collection, missing executables, overlapping
calls and watchdog recovery in `DvbCommand.qml`. It uses a temporary fake `dvb`
executable and triggers the watchdog directly; it skips when Quickshell is absent.
Run `node --test tests/panel.test.js` for the [panel tests](tests/panel.test.js):
the real dispatch functions and completion handlers from `Panel.qml`, driven by
controlled process completions to cover busy calls, queued refreshes, retries and
stale update checks. `./check` runs every suite in `tests/`, required-file and
manifest checks, plus Omarchy validation and QML syntax checks when those tools
are installed. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
