"""Chromium checks for viewer control positioning."""

from typing import Any

from .web_harness import LOOPBACK_OFFER_JS


def run_bar_checks(cdp: Any, sid: str, wait_until: Any) -> None:
    def evaluate(js):
        return cdp.evaluate(js, sid)

    def viewport(width):
        cdp.call("Emulation.setDeviceMetricsOverride", {
            "width": width, "height": 800, "deviceScaleFactor": 1, "mobile": False,
        }, sid)

    def mouse(event, x, y):
        cdp.call("Input.dispatchMouseEvent", {
            "type": event, "x": x, "y": y, "button": "left",
            "buttons": int(event != "mouseReleased"), "clickCount": 1,
        }, sid)

    def center(element):
        return evaluate(f"""(() => {{
          const r = document.getElementById('{element}').getBoundingClientRect();
          return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
        }})()""")

    def gesture(element, dx=0, touch=False, cancel=False):
        x, y = center(element)
        if touch:
            end = "touchCancel" if cancel else "touchEnd"
            for event, points in [("touchStart", [x]), ("touchMove", [x + dx]), (end, [])]:
                cdp.call("Input.dispatchTouchEvent", {
                    "type": event, "touchPoints": [{"x": px, "y": y} for px in points],
                }, sid)
            return
        for event, px in [("mousePressed", x), ("mouseMoved", x + dx), ("mouseReleased", x + dx)]:
            mouse(event, px, y)

    def interrupt_drag(interrupt, expected):
        x, y = evaluate("""(() => {
          const r = pinBarButton.getBoundingClientRect();
          pinBarButton.addEventListener('pointerdown', e => window.barPointer = e.pointerId, {once: true});
          return [r.left + r.width / 2, r.top + r.height / 2];
        })()""")

        mouse("mousePressed", x, y)
        mouse("mouseMoved", x + 80, y)
        mouse("mouseMoved", x + 90, y)
        if not evaluate("document.getElementById('toolbar').hasPointerCapture(window.barPointer)"):
            raise RuntimeError("Toolbar did not capture pointer")
        check(offset=expected)
        evaluate(interrupt)
        mouse("mouseMoved", x + 100, y)
        if evaluate("document.getElementById('toolbar').classList.contains('dragging')"):
            raise RuntimeError(f"Drag still active after {interrupt}")
        check(offset=expected)
        mouse("mouseReleased", x + 100, y)
        check(offset=expected)

    def check(offset=0, collapsed=False):
        state = evaluate("""(async () => {
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const toolbar = document.getElementById("toolbar");
          await Promise.allSettled([toolbar, revealBar, panel].flatMap(el => el.getAnimations().map(a => a.finished)));
          const center = el => {
            const r = el.getBoundingClientRect();
            return r.left + r.width / 2 - innerWidth / 2;
          };
          return {bar: center(toolbar), pill: center(revealBar),
            collapsed: revealBar.classList.contains('visible'), pinned: pinBarButton.ariaPressed,
            panel: panel.open && panel.getBoundingClientRect().left >= 0 &&
              panel.getBoundingClientRect().right <= innerWidth};
        })()""")
        expected = 0 if offset is None else offset
        if (state["collapsed"] != collapsed or state["pinned"] != "false"
                or abs(state["pill" if collapsed else "bar"] - expected) > 2):
            raise RuntimeError(f"Expected bar offset {expected}, collapsed={collapsed}, got {state}")
        return state

    def reload_viewer():
        evaluate("window.__beforeBarReload = true")
        cdp.call("Page.reload", session_id=sid)
        wait_until(lambda: evaluate("!window.__beforeBarReload && document.getElementById('connection')?.hidden "
                                    "&& document.getElementById('screen').videoWidth > 0"),
                   "Viewer did not start loopback playback")

    script = cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": LOOPBACK_OFFER_JS}, sid)
    viewport(1440)
    reload_viewer()
    check(0)
    interrupt_drag("window.dispatchEvent(new Event('blur'))", 90)
    interrupt_drag("document.getElementById('toolbar').releasePointerCapture(window.barPointer)", 180)
    reload_viewer()
    check(offset=180)
    gesture("pinBarButton", -180)
    check(0)
    cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": True}, sid)
    gesture("qualityButton", -80, touch=True, cancel=True)
    check(offset=-80)
    cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": False}, sid)
    # Switching pointer modes changes the toolbar width and scales saved offsets.
    desktop = evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(parseFloat(document.getElementById('toolbar').style.left) - innerWidth/2))))")
    if not -100 < desktop < -50:
        raise RuntimeError(f"Toolbar position lost on pointer change: {desktop}")
    gesture("qualityButton")
    if not check(desktop)["panel"]:
        raise RuntimeError("Shifted stream panel missing or outside viewport")
    gesture("qualityButton")
    gesture("stage")
    check(desktop, collapsed=True)
    cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": True}, sid)
    gesture("revealBar", 160, touch=True)
    check(80, collapsed=True)
    cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": False}, sid)
    gesture("revealBar")
    check(-desktop)
    viewport(320)
    wait_until(lambda: evaluate("document.getElementById('toolbar').getBoundingClientRect().left >= 0 && document.getElementById('toolbar').getBoundingClientRect().right <= innerWidth"), "Toolbar outside narrow screen")
    viewport(1440)
    reload_viewer()
    check(-desktop)
    evaluate("localStorage.removeItem('tailremote.toolbarPos')")
    cdp.call("Page.removeScriptToEvaluateOnNewDocument", script, sid)
    cdp.call("Emulation.clearDeviceMetricsOverride", session_id=sid)
