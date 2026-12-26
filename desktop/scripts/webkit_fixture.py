"""Shared runner for standalone JavaScript fixtures against the local Vite app."""
import json
import os
import sys
import urllib.request

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2

APP_URL = os.environ.get("CERBERUS_FIXTURE_URL", "http://127.0.0.1:3000").rstrip("/")
CLIPBOARD = """
let fixtureClipboard = '';
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: {
    readText: async () => fixtureClipboard,
    writeText: async value => { fixtureClipboard = value; },
  },
});
"""


def run_fixture(script, *, timeout=35, ephemeral=False, timeout_stage=None):
    urllib.request.urlopen(APP_URL, timeout=5).close()
    window = Gtk.OffscreenWindow()
    manager = WebKit2.UserContentManager()
    manager.add_script(WebKit2.UserScript.new(
        CLIPBOARD, WebKit2.UserContentInjectedFrames.TOP_FRAME,
        WebKit2.UserScriptInjectionTime.START, None, None,
    ))
    if ephemeral:
        view = WebKit2.WebView(
            web_context=WebKit2.WebContext.new_ephemeral(), user_content_manager=manager,
        )
    else:
        view = WebKit2.WebView.new_with_user_content_manager(manager)
    view.set_size_request(*(map(int, sys.argv[1:3]) if len(sys.argv) > 2 else (900, 620)))
    window.add(view)
    window.show_all()

    exit_code = 1
    started = False
    finished = False
    polling = False

    def checked(webview, result):
        nonlocal exit_code, finished, polling
        polling = False
        if finished:
            return
        try:
            raw = webview.evaluate_javascript_finish(result).to_string()
            if raw in ("undefined", "null"):
                return
            value = json.loads(raw)
            if value is None:
                return
            print(json.dumps(value))
            exit_code = 0 if value["passed"] else 1
            finished = True
            # Unload React and its timers before destroying the JS context.
            GLib.idle_add(unload)
        except Exception as error:
            print(str(error), file=sys.stderr)
            Gtk.main_quit()

    def unload():
        view.load_html("<!doctype html><html></html>", None)
        GLib.timeout_add(400, quit_fixture)
        return False

    def poll():
        nonlocal polling
        if finished:
            return False
        if polling:
            return True
        polling = True
        view.evaluate_javascript(
            "JSON.stringify(window.__savedPromptCheck || null)", -1, None, None, None, checked,
        )
        return True

    def loaded(webview, event):
        nonlocal started
        if event == WebKit2.LoadEvent.FINISHED and not started:
            started = True
            view.evaluate_javascript(script + "\nvoid 0;", -1, None, None, None, None)
            GLib.timeout_add(300, poll)

    def quit_fixture():
        Gtk.main_quit()
        return False

    def timed_out():
        if not timeout_stage or finished:
            return quit_fixture()

        def report(webview, result):
            try:
                stage = webview.evaluate_javascript_finish(result).to_string()
                print(f"Fixture timed out at {stage}", file=sys.stderr)
            finally:
                Gtk.main_quit()

        view.evaluate_javascript(timeout_stage, -1, None, None, None, report)
        return False

    view.connect("load-changed", loaded)
    view.load_uri(APP_URL)
    GLib.timeout_add_seconds(timeout, timed_out)
    Gtk.main()
    return exit_code
