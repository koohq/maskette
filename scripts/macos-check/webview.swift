// A window with a plain WKWebView, as Tauri gives Maskette, showing the page
// given as the first argument (webgl.html), for scripts/macos-check/run.sh.
// Safari's screenshots on the runner show its pages all white, so this is
// where a screenshot can tell whether a WebGL or 2D canvas reaches the screen.
// The page's title is copied to the window's title for the ax tool to read.

import AppKit
import WebKit

final class Delegate: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    var view: WKWebView!
    var watch: NSKeyValueObservation?

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard CommandLine.arguments.count >= 2 else {
            FileHandle.standardError.write(Data("usage: WebViewCheck <page>\n".utf8))
            exit(1)
        }
        let page = URL(fileURLWithPath: CommandLine.arguments[1])
        window = NSWindow(
            contentRect: NSRect(x: 60, y: 60, width: 720, height: 600),
            styleMask: [.titled, .closable, .resizable],
            backing: .buffered,
            defer: false
        )
        view = WKWebView(frame: window.contentView!.bounds, configuration: WKWebViewConfiguration())
        view.autoresizingMask = [.width, .height]
        window.contentView!.addSubview(view)
        watch = view.observe(\.title, options: [.new]) { [weak self] view, _ in
            self?.window.title = view.title ?? ""
        }
        view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
}

let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
