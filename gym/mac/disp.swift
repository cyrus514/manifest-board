import AppKit
print("asleep", CGDisplayIsAsleep(CGMainDisplayID()), "locked", (CGSessionCopyCurrentDictionary() as? [String:Any])?["CGSSessionScreenIsLocked"] ?? "no", "idle", CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!), NSScreen.screens.map{$0.frame})
