import AppKit
import SQLite3

final class LinkHandler: NSObject, NSApplicationDelegate {
  private let bundleID = "com.openai.codex"
  private let home = FileManager.default.homeDirectoryForCurrentUser.path

  private var businessHome: String { "\(home)/.chatgpt-business" }
  private var businessProfile: String { "\(businessHome)/profile" }

  private func location(for id: String) -> (home: String, profile: String?)? {
    if id == "business" { return ("\(businessHome)/codex", businessProfile) }
    if id == "personal" { return ("\(home)/.codex", nil) }
    guard UUID(uuidString: id) != nil,
          let path = Bundle.main.object(forInfoDictionaryKey: "BoardDatabasePath") as? String else { return nil }
    var database: OpaquePointer?
    guard sqlite3_open_v2(path, &database, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else {
      sqlite3_close(database)
      return nil
    }
    defer { sqlite3_close(database) }
    sqlite3_busy_timeout(database, 5000)
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(database, "SELECT payload FROM instances WHERE id = ?", -1, &statement, nil) == SQLITE_OK else { return nil }
    defer { sqlite3_finalize(statement) }
    // SQLite copies the binding before Swift releases this string's buffer.
    let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    guard sqlite3_bind_text(statement, 1, id, -1, transient) == SQLITE_OK,
          sqlite3_step(statement) == SQLITE_ROW,
          let text = sqlite3_column_text(statement, 0),
          let data = String(cString: text).data(using: .utf8),
          let instance = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          instance["enabled"] as? Bool == true,
          let codexHome = instance["home"] as? String, codexHome.hasPrefix("/"),
          let profile = instance["profile"] as? String, profile.hasPrefix("/") else { return nil }
    return (codexHome, profile)
  }

  func applicationWillFinishLaunching(_ notification: Notification) {
    NSAppleEventManager.shared().setEventHandler(
      self, andSelector: #selector(receive(_:reply:)), forEventClass: 0x4755524c, andEventID: 0x4755524c)
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 30) { NSApp.terminate(nil) }
  }

  private func application(for profile: String?) -> NSRunningApplication? {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first { app in
      let ps = Process()
      let output = Pipe()
      ps.executableURL = URL(fileURLWithPath: "/bin/ps")
      ps.arguments = ["-ww", "-p", String(app.processIdentifier), "-o", "command="]
      ps.standardOutput = output
      guard (try? ps.run()) != nil else { return false }
      let data = output.fileHandleForReading.readDataToEndOfFile()
      ps.waitUntilExit()
      guard ps.terminationStatus == 0, let command = String(data: data, encoding: .utf8) else { return false }
      if let profile {
        return command.trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix(" --user-data-dir=\(profile)")
          || command.contains(" --user-data-dir=\(profile) ")
      }
      return !command.contains(" --user-data-dir")
    }
  }

  @objc private func receive(_ event: NSAppleEventDescriptor, reply: NSAppleEventDescriptor) {
    guard let raw = event.paramDescriptor(forKeyword: 0x2d2d2d2d)?.stringValue,
          let url = URLComponents(string: raw), url.scheme == "ai-task-board",
          let id = url.host, let instance = location(for: id),
          url.user == nil, url.password == nil, url.port == nil,
          url.fragment == nil else { return }
    let parts = url.path.split(separator: "/")
    let link: String
    if parts.count == 2, parts[0] == "threads", url.query == nil,
       let threadID = UUID(uuidString: String(parts[1])) {
      link = "codex://threads/\(threadID.uuidString.lowercased())"
    } else if url.path == "/new", let query = url.queryItems, query.count == 1,
              query[0].name == "path", let path = query[0].value,
              path.hasPrefix("/"), !path.contains("\0") {
      var target = URLComponents()
      target.scheme = "codex"
      target.host = "new"
      target.percentEncodedQuery = url.percentEncodedQuery
      guard let targetLink = target.string else { return }
      link = targetLink
    } else { return }
    if let app = application(for: instance.profile) {
      deliver(link, to: app)
      return
    }

    let config = NSWorkspace.OpenConfiguration()
    config.createsNewApplicationInstance = true
    config.environment = ["CODEX_HOME": instance.home, "CODEX_APP_SERVER_USE_LOCAL_DAEMON": "1"]
    if let profile = instance.profile {
      config.arguments = ["--user-data-dir=\(profile)"]
      config.environment["CODEX_ELECTRON_USER_DATA_PATH"] = profile
    }
    guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else {
      fail("Install ChatGPT before opening a Codex chat.")
      return
    }
    let daemon = Process()
    daemon.executableURL = appURL.appendingPathComponent("Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex")
    daemon.arguments = ["app-server", "daemon", "start"]
    daemon.environment = ProcessInfo.processInfo.environment.merging(["CODEX_HOME": instance.home]) { _, value in value }
    daemon.standardOutput = FileHandle.nullDevice
    daemon.standardError = FileHandle.nullDevice
    do {
      try daemon.run()
      daemon.waitUntilExit()
    } catch {
      fail("Could not start the shared Codex App Server.")
      return
    }
    guard daemon.terminationStatus == 0 else {
      fail("Could not start the shared Codex App Server.")
      return
    }
    NSWorkspace.shared.openApplication(at: appURL, configuration: config) { [self] app, _ in
      DispatchQueue.main.async {
        guard let app else { self.fail("Could not launch ChatGPT."); return }
        self.deliver(link, to: app)
      }
    }
  }

  private func deliver(_ link: String, to app: NSRunningApplication) {
    let target = NSAppleEventDescriptor(processIdentifier: app.processIdentifier)
    let event = NSAppleEventDescriptor(eventClass: 0x4755524c, eventID: 0x4755524c,
      targetDescriptor: target, returnID: -1, transactionID: 0)
    event.setParam(NSAppleEventDescriptor(string: link), forKeyword: 0x2d2d2d2d)
    do {
      _ = try event.sendEvent(options: [.noReply, .neverInteract], timeout: 5)
      app.activate()
    } catch {
      fail("Could not send the link to ChatGPT. \(error.localizedDescription)")
      return
    }
    NSApp.terminate(nil)
  }

  private func fail(_ message: String) {
    let alert = NSAlert()
    alert.messageText = message
    alert.runModal()
    NSApp.terminate(nil)
  }
}

let app = NSApplication.shared
let handler = LinkHandler()
app.delegate = handler
app.run()
