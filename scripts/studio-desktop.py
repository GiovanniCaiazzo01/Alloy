#!/usr/bin/env python3
"""Open a bundled Linux Studio server in its own GTK window."""
import argparse
import os
from pathlib import Path
import re
import select
import signal
import subprocess

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2


def show_studio(url, folder):
    window = Gtk.Window(title=f"Alloy Studio — {folder.name}")
    window.set_default_size(1330, 850)
    window.connect("destroy", Gtk.main_quit)
    view = WebKit2.WebView()
    origin = url.split("#")[0]

    def restrict_navigation(_, decision, kind):
        if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            if uri.split("#")[0] != origin:
                decision.ignore()
                return True
        return False

    view.connect("decide-policy", restrict_navigation)
    window.add(view)
    view.load_uri(url)
    window.show_all()
    Gtk.main()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--binary", default="alloy-studio")
    args = parser.parse_args()
    folder = args.folder.resolve(strict=True)
    GLib.set_prgname("alloy-studio")
    GLib.set_application_name("Alloy Studio")
    with subprocess.Popen(
        [args.binary, "studio", str(folder)], stdout=subprocess.PIPE,
        start_new_session=True, text=True,
    ) as server:
        try:
            if not select.select([server.stdout], [], [], 20)[0]:
                raise RuntimeError("Studio startup timed out")
            url = server.stdout.readline(128).strip()
            if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/#[0-9a-f]{64}", url):
                raise RuntimeError("Studio did not return a local session")
            show_studio(url, folder)
        finally:
            if server.poll() is None:
                os.killpg(server.pid, signal.SIGTERM)
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(server.pid, signal.SIGKILL)


if __name__ == "__main__":
    main()
