import AppKit

let environment = ProcessInfo.processInfo.environment
let cliPath = environment["TOKOUNT_CLI"] ?? URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().appendingPathComponent("../../../package/bin/tokount.mjs").standardized.path
let cacheURL = environment["TOKOUNT_BAR_CACHE"].map { URL(fileURLWithPath: $0) }
    ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("TokountBar/last-report.json")

/// Runs `tokount --report`, which reads local files and sends nothing. A good answer replaces the saved one.
func readReport() -> (Report?, String?, String?) {
    let process = Process()
    let output = Pipe()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["node", cliPath, "--report"]
    process.standardOutput = output
    process.standardError = FileHandle.nullDevice
    do { try process.run() } catch { return (nil, "could not start node", nil) }
    let timeout = DispatchWorkItem {
        process.terminate()
        DispatchQueue.global().asyncAfter(deadline: .now() + 5) { if process.isRunning { kill(process.processIdentifier, SIGKILL) } }
    }
    DispatchQueue.global().asyncAfter(deadline: .now() + 120, execute: timeout)
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    timeout.cancel()
    guard process.terminationStatus == 0, let report = decode(data) else { return (nil, "tokount report did not complete", nil) }
    do {
        try FileManager.default.createDirectory(at: cacheURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: cacheURL, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: cacheURL.path)
        return (report, nil, nil)
    } catch { return (report, nil, "Fresh result is available, but could not be saved for restart") }
}

func savedReport() -> Report? { (try? Data(contentsOf: cacheURL)).flatMap(decode) }

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
    var item: NSStatusItem!
    var report = savedReport()
    var failure: String?
    var warning: String?
    var reading = false
    let menu = NSMenu()

    func applicationDidFinishLaunching(_ notification: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        menu.delegate = self
        item.menu = menu
        render()
        refresh()
        Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in self?.render(); self?.refresh() }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(woke), name: NSWorkspace.didWakeNotification, object: nil)
    }

    @objc func woke() { render(); refresh() }

    @objc func refresh() {
        if reading { return }
        reading = true
        DispatchQueue.global(qos: .utility).async {
            let (fresh, error, warning) = readReport()
            DispatchQueue.main.async {
                if let fresh { self.report = fresh }
                self.failure = error
                self.warning = warning
                self.reading = false
                self.render()
            }
        }
    }

    // Rows with an action stay enabled, so the arrow keys can reach them. Choosing one does nothing.
    @objc func read() {}

    func row(_ text: String) -> NSMenuItem {
        let entry = NSMenuItem(title: text, action: #selector(read), keyEquivalent: "")
        entry.target = self
        return entry
    }

    func menuNeedsUpdate(_ menu: NSMenu) { render() }

    func render() {
        let view = present(report, failure: failure, warning: warning, now: Date())
        item?.button?.title = view.title
        item?.button?.setAccessibilityLabel(view.spoken)
        fill(menu, view)
    }

    func fill(_ menu: NSMenu, _ view: View) {
        menu.removeAllItems()
        for line in view.lines {
            let entry = row(line.text)
            if !line.detail.isEmpty {
                let sub = NSMenu()
                for text in line.detail { sub.addItem(row(text)) }
                entry.submenu = sub
            }
            menu.addItem(entry)
        }
        menu.addItem(.separator())
        let again = NSMenuItem(title: "Refresh now", action: #selector(refresh), keyEquivalent: "r")
        again.target = self
        menu.addItem(again)
        menu.addItem(NSMenuItem(title: "Quit Tokount", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
    }
}

let app = NSApplication.shared
let delegate = App()

// --dump prints the title, spoken label and menu that the app builds, for checking without screen access.
// --cached skips the read and shows the saved report as if the last refresh failed.
if CommandLine.arguments.contains("--dump") {
    let (fresh, error, warning) = CommandLine.arguments.contains("--cached") ? (nil, "not refreshed", nil) : readReport()
    let view = present(fresh ?? savedReport(), failure: error, warning: warning, now: Date())
    print("TITLE: \(view.title)\nSPOKEN: \(view.spoken)")
    delegate.fill(delegate.menu, view)
    for row in delegate.menu.items where !row.isSeparatorItem {
        print("- \(row.title)")
        for child in row.submenu?.items ?? [] { print("    \(child.title)") }
    }
    exit(0)
}

app.setActivationPolicy(.accessory)
app.delegate = delegate
app.run()
