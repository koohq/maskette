// Reads and presses what an app shows, through the macOS accessibility API,
// for scripts/macos-check/run.sh on a GitHub macOS runner (whose image grants
// the runner accessibility and screen capture).
//
//   ax trusted                         whether this process may use the API
//   ax apps                            the running apps that have windows
//   ax dump <bundle id>                every element of the app's windows
//   ax press <bundle id> <text>...     press the element showing one of the texts
//   ax scroll <bundle id> <text>...    scroll that element into its window
//   ax wait <bundle id> <seconds> <text>...
//                                      wait until an element shows one of the texts
//   ax type <bundle id> <text> <string>
//                                      click the element showing the text and type
//                                      the string into it, as a keyboard would
//
// An element "shows" a text when its title, description, value or help is
// that text; failing that, when one of them contains it. Pressing a text
// that is not pressable presses its nearest pressable ancestor, as a click
// on a label inside a button would.

import AppKit
import ApplicationServices

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
        return nil
    }
    return value
}

func text(_ element: AXUIElement, _ name: String) -> String? {
    guard let value = attribute(element, name) else { return nil }
    if let string = value as? String {
        return string.isEmpty ? nil : string
    }
    if let number = value as? NSNumber {
        return number.stringValue
    }
    return nil
}

func element(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func children(_ parent: AXUIElement) -> [AXUIElement] {
    (attribute(parent, kAXChildrenAttribute) as? [AXUIElement]) ?? []
}

func actions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    guard AXUIElementCopyActionNames(element, &names) == .success, let list = names as? [String] else {
        return []
    }
    return list
}

func role(_ element: AXUIElement) -> String {
    let name = text(element, kAXRoleAttribute) ?? "?"
    guard let subrole = text(element, kAXSubroleAttribute) else { return name }
    return "\(name)/\(subrole)"
}

/// What the element shows, labelled as in the dump.
func labels(_ element: AXUIElement) -> [(String, String)] {
    [("t", kAXTitleAttribute), ("d", kAXDescriptionAttribute), ("v", kAXValueAttribute), ("h", kAXHelpAttribute)]
        .compactMap { pair in text(element, pair.1).map { (pair.0, $0) } }
}

/// Where the element is on the screen, top-left origin.
func rect(_ element: AXUIElement) -> CGRect? {
    guard let position = attribute(element, kAXPositionAttribute),
          let size = attribute(element, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(),
          CFGetTypeID(size) == AXValueGetTypeID()
    else { return nil }
    var origin = CGPoint.zero
    var extent = CGSize.zero
    AXValueGetValue(position as! AXValue, .cgPoint, &origin)
    AXValueGetValue(size as! AXValue, .cgSize, &extent)
    return CGRect(origin: origin, size: extent)
}

func frame(_ element: AXUIElement) -> String? {
    guard let place = rect(element) else { return nil }
    return "@\(Int(place.minX)),\(Int(place.minY)) \(Int(place.width))x\(Int(place.height))"
}

func oneLine(_ string: String, max: Int = 300) -> String {
    let flat = string.replacingOccurrences(of: "\n", with: "⏎")
    return flat.count > max ? String(flat.prefix(max)) + "…" : flat
}

func app(_ bundleID: String) -> AXUIElement? {
    guard let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first else {
        return nil
    }
    let element = AXUIElementCreateApplication(running.processIdentifier)
    AXUIElementSetMessagingTimeout(element, 5)
    return element
}

/// The app's windows, or its other children (but the menu bar) when it
/// reports no windows.
func roots(_ app: AXUIElement) -> [AXUIElement] {
    let windows = (attribute(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    if !windows.isEmpty { return windows }
    return children(app).filter { text($0, kAXRoleAttribute) != "AXMenuBar" }
}

/// Visits elements depth first; `visit` returns false to stop.
func walk(_ roots: [AXUIElement], visit: (AXUIElement, Int) -> Bool) {
    var stack = roots.reversed().map { ($0, 0) }
    var seen = 0
    while let item = stack.popLast() {
        let (current, depth) = item
        seen += 1
        if seen > 40_000 || !visit(current, depth) { return }
        if depth < 80 {
            stack.append(contentsOf: children(current).reversed().map { ($0, depth + 1) })
        }
    }
}

func pressable(_ element: AXUIElement) -> Bool {
    actions(element).contains(kAXPressAction)
}

/// The element showing one of the texts: an exact match before a partial
/// one, and a pressable element before one that is not, when `preferPressable`.
func find(_ app: AXUIElement, _ queries: [String], preferPressable: Bool) -> AXUIElement? {
    var exact: [AXUIElement] = []
    var partial: [AXUIElement] = []
    walk(roots(app)) { current, _ in
        let shown = labels(current).map { $0.1.trimmingCharacters(in: .whitespacesAndNewlines) }
        if shown.contains(where: { queries.contains($0) }) {
            exact.append(current)
        } else if shown.contains(where: { value in queries.contains { value.contains($0) } }) {
            partial.append(current)
        }
        return true
    }
    for group in [exact, partial] where !group.isEmpty {
        if preferPressable, let first = group.first(where: pressable) { return first }
        return group[0]
    }
    return nil
}

func describe(_ element: AXUIElement) -> String {
    let shown = labels(element).map { "\($0.0)=\(oneLine($0.1, max: 120))" }.joined(separator: " ")
    return "\(role(element)) \(shown) \(frame(element) ?? "")"
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let command = arguments.first else { fail("usage: ax trusted | apps | dump | press | scroll | wait | type") }

switch command {
case "trusted":
    let trusted = AXIsProcessTrusted()
    print("accessibility trusted: \(trusted)")
    exit(trusted ? 0 : 1)

case "apps":
    // To find which process shows a dialog that no dump caught.
    for running in NSWorkspace.shared.runningApplications {
        let element = AXUIElementCreateApplication(running.processIdentifier)
        AXUIElementSetMessagingTimeout(element, 2)
        let windows = (attribute(element, kAXWindowsAttribute) as? [AXUIElement]) ?? []
        guard !windows.isEmpty else { continue }
        let titles = windows.map { oneLine(text($0, kAXTitleAttribute) ?? "", max: 60) }
        print("\(running.bundleIdentifier ?? "?") pid=\(running.processIdentifier) \(running.localizedName ?? "") windows=\(titles)")
    }

case "dump":
    guard arguments.count == 2 else { fail("usage: ax dump <bundle id>") }
    guard let target = app(arguments[1]) else {
        print("(\(arguments[1]) is not running)")
        exit(0)
    }
    walk(roots(target)) { current, depth in
        let shown = labels(current).map { "\($0.0)=\(oneLine($0.1))" }.joined(separator: " ")
        let press = pressable(current) ? " [press]" : ""
        print(String(repeating: "  ", count: depth) + "\(role(current)) \(shown) \(frame(current) ?? "")\(press)")
        return true
    }

case "press", "scroll":
    guard arguments.count >= 3 else { fail("usage: ax \(command) <bundle id> <text>...") }
    guard let target = app(arguments[1]) else { fail("\(arguments[1]) is not running") }
    let queries = Array(arguments.dropFirst(2))
    guard var found = find(target, queries, preferPressable: command == "press") else {
        fail("nothing shows \(queries)")
    }
    if command == "scroll" {
        _ = AXUIElementPerformAction(found, "AXScrollToVisible" as CFString)
        usleep(300_000)
        // System Settings answers AXScrollToVisible without scrolling: turn
        // the mouse wheel over the element's window until it is inside.
        // System Settings gives its elements no AXWindow: climb to it.
        var window = element(attribute(found, kAXWindowAttribute))
        var climber = found
        while window == nil, let parent = element(attribute(climber, kAXParentAttribute)) {
            if text(parent, kAXRoleAttribute) == kAXWindowRole { window = parent }
            climber = parent
        }
        guard let window, let area = rect(window) else {
            fail("\(describe(found)) is in no window")
        }
        var flip: Int32 = 1
        var last = rect(found)?.midY ?? 0
        for _ in 0..<80 {
            guard let place = rect(found) else { break }
            let below = place.maxY > area.maxY - 8
            if !below && place.minY >= area.minY + 52 { break }
            let wanted: Int32 = (below ? -5 : 5) * flip
            let point = CGPoint(x: min(max(place.midX, area.minX + 10), area.maxX - 10), y: area.midY)
            CGWarpMouseCursorPosition(point)
            CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: wanted, wheel2: 0, wheel3: 0)?
                .post(tap: .cghidEventTap)
            usleep(120_000)
            // Natural scrolling may turn the wheel the other way.
            let now = rect(found)?.midY ?? last
            if below ? (now > last) : (now < last) { flip = -flip }
            last = now
        }
        guard let place = rect(found), place.maxY <= area.maxY - 8, place.minY >= area.minY + 52 else {
            fail("could not scroll \(describe(found)) into its window \(frame(window) ?? "")")
        }
        print("scrolled to \(describe(found))")
        exit(0)
    }
    var hops = 0
    while !pressable(found), hops < 8, let parent = element(attribute(found, kAXParentAttribute)) {
        found = parent
        hops += 1
    }
    let result = AXUIElementPerformAction(found, kAXPressAction as CFString)
    print("pressed \(describe(found)): \(result.rawValue)")
    exit(result == .success ? 0 : 1)

case "type":
    guard arguments.count == 4 else { fail("usage: ax type <bundle id> <text> <string>") }
    guard let target = app(arguments[1]) else { fail("\(arguments[1]) is not running") }
    guard let found = find(target, [arguments[2]], preferPressable: false) else {
        fail("nothing shows \(arguments[2])")
    }
    NSRunningApplication.runningApplications(withBundleIdentifier: arguments[1]).first?.activate()
    usleep(300_000)
    // A web page takes focus from a click better than from AXFocused.
    let focused = AXUIElementSetAttributeValue(found, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    if let place = rect(found) {
        let point = CGPoint(x: place.midX, y: place.midY)
        for type in [CGEventType.leftMouseDown, .leftMouseUp] {
            CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?
                .post(tap: .cghidEventTap)
            usleep(50_000)
        }
    }
    usleep(300_000)
    for unit in arguments[3].utf16 {
        var character = unit
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)
            event?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &character)
            event?.post(tap: .cghidEventTap)
            usleep(15_000)
        }
    }
    // The string may be a key: only its length is printed.
    print("typed \(arguments[3].count) characters into \(describe(found)) (focus \(focused.rawValue))")

case "wait":
    guard arguments.count >= 4, let seconds = Double(arguments[2]) else {
        fail("usage: ax wait <bundle id> <seconds> <text>...")
    }
    let queries = Array(arguments.dropFirst(3))
    let deadline = Date().addingTimeInterval(seconds)
    while Date() < deadline {
        if let target = app(arguments[1]), let found = find(target, queries, preferPressable: false) {
            print("found \(describe(found))")
            exit(0)
        }
        Thread.sleep(forTimeInterval: 1)
    }
    fail("no element showed \(queries) within \(Int(seconds)) s")

default:
    fail("unknown command \(command)")
}
