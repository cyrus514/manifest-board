import AppKit
// nwin <pid> list|menus|press <menu> <item>|place <n> x y w h|close <n>|see : one app's windows. A title is only shown when it is the test page's, else as a number
let a = CommandLine.arguments, pid = pid_t(a[1])!, top = AXUIElementCreateApplication(pid), mine = ["Manifest test", "Garden jobs", "Trim the hedge", "Plant tulips", "Clean the shed", "Mow the lawn"]
@_silgen_name("_AXUIElementGetWindow") func number(_ e: AXUIElement, _ n: UnsafeMutablePointer<UInt32>) -> Int32
func v(_ e: AXUIElement, _ n: String) -> AnyObject? { var o: CFTypeRef?; return AXUIElementCopyAttributeValue(e, n as CFString, &o) == .success ? o : nil }
func kids(_ e: AXUIElement) -> [AXUIElement] { v(e, "AXChildren") as? [AXUIElement] ?? [] }
func no(_ e: AXUIElement) -> UInt32 { var n: UInt32 = 0; _ = number(e, &n); return n }
func frame(_ e: AXUIElement) -> CGRect { var p = CGPoint.zero, s = CGSize.zero; if let x = v(e, "AXPosition") { AXValueGetValue(x as! AXValue, .cgPoint, &p) }; if let x = v(e, "AXSize") { AXValueGetValue(x as! AXValue, .cgSize, &s) }; return CGRect(origin: p, size: s) }
func fold(_ s: String) -> UInt32 { s.utf8.reduce(5381) { ($0 << 5) &+ $0 &+ UInt32($1) } }
let wins = v(top, "AXWindows") as? [AXUIElement] ?? [], bar = v(top, "AXMenuBar").map { kids($0 as! AXUIElement) } ?? []
func win(_ s: String) -> AXUIElement { wins.first { no($0) == UInt32(s) }! }
switch a[2] {
case "list":
    let main = v(top, "AXFocusedWindow").map { no($0 as! AXUIElement) }
    for w in wins { let t = v(w, "AXTitle") as? String ?? "", f = frame(w); print(no(w), v(w, "AXSubrole") ?? "" as AnyObject, mine.contains { t.contains($0) } ? "TEST" : t.isEmpty ? "untitled" : "other:\(fold(t))", Int(f.minX), Int(f.minY), Int(f.width), Int(f.height), no(w) == main ? "focused" : "-", v(w, "AXMinimized") as? Bool == true ? "minimized" : "-") }
case "menus": for m in bar where ["File", "View", "Window"].contains(v(m, "AXTitle") as? String ?? "") { let items = kids(m).flatMap(kids); print(v(m, "AXTitle")!, ":", (v(m, "AXTitle") as! String) == "Window" ? "\(items.count) items" : items.map { "\(v($0, "AXTitle") ?? "" as AnyObject) [\(v($0, "AXMenuItemCmdChar") ?? "" as AnyObject) \(v($0, "AXMenuItemCmdModifiers") ?? "" as AnyObject)]" }.joined(separator: " | ")) }
case "press": let it = bar.first { v($0, "AXTitle") as? String == a[3] }.flatMap { kids($0).flatMap(kids).first { v($0, "AXTitle") as? String == a[4] } }; print(it.map { AXUIElementPerformAction($0, "AXPress" as CFString).rawValue } ?? -1)
case "place": let w = win(a[3]); var p = CGPoint(x: Double(a[4])!, y: Double(a[5])!), s = CGSize(width: Double(a[6])!, height: Double(a[7])!); AXUIElementSetAttributeValue(w, "AXPosition" as CFString, AXValueCreate(.cgPoint, &p)!); AXUIElementSetAttributeValue(w, "AXSize" as CFString, AXValueCreate(.cgSize, &s)!); print(frame(w))
case "close": print(AXUIElementPerformAction(v(win(a[3]), "AXCloseButton") as! AXUIElement, "AXPress" as CFString).rawValue)
case "may": print("ax", AXIsProcessTrusted(), "screen", CGPreflightScreenCaptureAccess())
default: break }
