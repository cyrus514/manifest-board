import AppKit
// cover <x> <y> <w> <h> <gap>: an opaque window; tells when anything of the watched pid comes above it, the front app changes, or the pointer moves
let a = CommandLine.arguments.dropFirst().map{ Double($0)! }
let app = NSApplication.shared; app.setActivationPolicy(.accessory)
let H = NSScreen.screens[0].frame.height
final class W: NSWindow { override var canBecomeKey: Bool { true } }
let w = W(contentRect: NSRect(x:a[0],y:H-a[1]-a[3],width:a[2],height:a[3]),styleMask:[.borderless],backing:.buffered,defer:false)
w.backgroundColor = .darkGray; w.isOpaque = true; if ProcessInfo.processInfo.environment["OPAQUE"] == nil { w.alphaValue = Double(ProcessInfo.processInfo.environment["ALPHA"] ?? "0.999")! }; w.title="Cover"; w.orderFrontRegardless()
let t = NSTextField(labelWithString:"A test of Manifest is running here for a few minutes"); t.textColor = .white; t.frame.origin = NSPoint(x:20,y:20); t.sizeToFit(); w.contentView!.addSubview(t)
func say(_ s:String){ print("\(Int(ProcessInfo.processInfo.systemUptime*1000)) \(s)"); fflush(stdout) }
say("cover \(w.windowNumber)")
for (n,t) in [(NSWindow.didBecomeKeyNotification,"cover has the keyboard"),(NSWindow.didResignKeyNotification,"cover LOST the keyboard")] { NotificationCenter.default.addObserver(forName:n,object:w,queue:nil){ _ in say(t) } }
let pid = Int(a[4]), mine = w.windowNumber
Thread.detachNewThread { var front = "", above = "", at = CGPoint(x:-1,y:-1)
 while true { autoreleasepool {
  let f = NSWorkspace.shared.frontmostApplication?.processIdentifier == pid_t(pid) ? "test browser" : "other"; if f != front { front = f; say("front \(f)") }
  var up:[String]=[]; for i in CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] ?? [] { if i[kCGWindowNumber as String] as? Int == mine { break }; if i[kCGWindowOwnerPID as String] as? Int == pid { let b=i[kCGWindowBounds as String] as? [String:Any] ?? [:]; up.append("L\(i[kCGWindowLayer as String] ?? 0):\(b["Width"] ?? 0)x\(b["Height"] ?? 0)") } }
  let s = up.joined(separator:","); if s != above { above = s; say("above [\(s)]") }
  let p = CGEvent(source:nil)!.location; if p != at { at = p; say("pointer \(Int(p.x)),\(Int(p.y))") }
 }; usleep(4000) } }
signal(SIGUSR1, SIG_IGN); let sg = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main); sg.setEventHandler { if ProcessInfo.processInfo.environment["NOCOVER"] != nil { w.setFrameOrigin(NSPoint(x: -5000, y: 0)) } else { NSApp.activate(ignoringOtherApps: true); w.makeKeyAndOrderFront(nil) }; say("raised the cover") }; sg.resume()
app.run()
