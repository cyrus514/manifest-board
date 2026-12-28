import AppKit
if CommandLine.arguments.count > 1 { let a = AXUIElementCreateApplication(pid_t(CommandLine.arguments[1])!); print(AXUIElementSetAttributeValue(a, "AXFrontmost" as CFString, kCFBooleanTrue).rawValue) } else { print(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0) }
