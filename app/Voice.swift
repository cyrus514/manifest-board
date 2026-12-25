// Talking to the board: turns what the person says into words on this Mac, and hands the words to the board's own page.
//
// Nothing is recorded or kept, and the sound leaves the Mac only when the person chose that themselves. The microphone is on only
// while the page shows that it is: closing, hiding or covering the window, going to another app, sleep, or a page that no longer
// answers turns it off. When a sentence is over and what it means is worked out in web/js/voice.js.
//
// When a sentence is over its sound can go through a larger model as well, also on this Mac: app/Second.swift.
//
// It uses the older calls of the Speech framework on purpose. Built together with Manifest.swift by scripts/make-app.sh.
import AppKit
import AVFoundation
import Speech
import WebKit

// MARK: What macOS calls from threads of its own

/// Carries the sound to whatever is listening now, and remembers only how loud it was.
private final class Funnel: @unchecked Sendable {
    private let gate = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var loudest: Float = 0
    private var count = 0
    private var silent: Double = 0
    private let sound = Sound()

    /// The sound goes to the next one from here on. The one before is told that this was all, and hands in what it heard.
    func pour(into next: SFSpeechAudioBufferRecognitionRequest?) {
        gate.lock()
        let last = request
        request = next
        last?.endAudio()
        gate.unlock()
    }

    func take(_ buffer: AVAudioPCMBuffer) {
        let frames = Int(buffer.frameLength)
        var power: Float = 0
        if frames > 0, let samples = buffer.floatChannelData?[0] {
            for i in 0..<frames { power += samples[i] * samples[i] }
            power = (power / Float(frames)).squareRoot()
        }
        let rate = buffer.format.sampleRate
        gate.lock()
        count += 1
        if power > loudest { loudest = power }
        // A microphone that works always hears a little. Nothing at all means it is muted.
        if power > 0 { silent = 0 } else if rate > 0 { silent += Double(frames) / rate }
        request?.append(buffer)
        if keeping { sound.take(buffer) }
        gate.unlock()
    }

    /// Whether the sound of a sentence is held until it is over, for the second look.
    private var keeping = false
    func keep(_ on: Bool) { gate.lock(); keeping = on; if !on { sound.drop() }; gate.unlock() }
    func began() { gate.lock(); sound.began(); gate.unlock() }
    func hand() -> [Float] { gate.lock(); defer { gate.unlock() }; return sound.hand() }

    /// How loud it was since the last time this was asked, how much came in so far, and for how many seconds there was nothing at all.
    func read() -> (loudest: Float, count: Int, silent: Double) {
        gate.lock()
        let all = (loudest: loudest, count: count, silent: silent)
        loudest = 0
        gate.unlock()
        return all
    }
}

private func tap(into funnel: Funnel) -> AVAudioNodeTapBlock {
    return { buffer, _ in funnel.take(buffer) }
}

private func askForSpeech(_ done: @escaping (SFSpeechRecognizerAuthorizationStatus) -> Void) {
    SFSpeechRecognizer.requestAuthorization { status in DispatchQueue.main.async { done(status) } }
}

private func askForMicrophone(_ done: @escaping (Bool) -> Void) {
    AVCaptureDevice.requestAccess(for: .audio) { allowed in DispatchQueue.main.async { done(allowed) } }
}

private func transcribe(_ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest, _ told: @escaping (String?, Bool, NSError?) -> Void) -> SFSpeechRecognitionTask {
    return recognizer.recognitionTask(with: request) { result, error in
        let text = result?.bestTranscription.formattedString
        let over = result?.isFinal ?? false
        let trouble = error as NSError?
        DispatchQueue.main.async { told(text, over, trouble) }
    }
}

// MARK: The bridge

/// The page says `webkit.messageHandlers.voice.postMessage({do: 'start' | 'cut' | 'stop' | 'here' | 'words' | 'settings', …})`.
/// The app answers with `manifestVoice({type: 'asking' | 'listening' | 'level' | 'heard' | 'switching' | 'mute' | 'unmute' | 'stopped' | 'problem', …})`.
@MainActor
final class Voice: NSObject, WKScriptMessageHandler {
    private weak var web: WKWebView?
    private let port: Int
    private let funnel = Funnel()
    private var engine: AVAudioEngine?
    private var ears: [SFSpeechRecognizer] = []
    private var recognizer: SFSpeechRecognizer?
    private var tasks: [Int: SFSpeechRecognitionTask] = [:]
    private var clock: Timer?
    private var words: [String] = []

    private var on = false
    /// The person chose to let Apple turn the sound into words, because this Mac cannot do it alone.
    private var away = false
    /// Goes up with every start and stop, so that an answer from macOS that comes too late is not taken for this time.
    private var turn = 0
    /// Goes up with every recognition. One lasts until a sentence is over, at most a minute.
    private var run = 0
    private var begun = Date()
    private var stumbles = 0
    private var second: Second!
    /// The words of this recognition so far.
    private var latest = ""
    /// The recognitions that wait for the second look: what each of the two has heard.
    private var looks: [Int: (first: String?, again: String?, latest: String)] = [:]

    private var opened = Date()
    private var repairs = 0
    private var mending = false
    private var flowing = false
    private var counted = 0
    private var sounded = Date()
    private var loud = Date()
    private var warned = false
    private var seen = Date()
    private var detail = ""

    init(web: WKWebView, port: Int, tools: String) {
        self.web = web
        self.port = port
        super.init()
        let program = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Manifest Ear").path
        second = Second(tools: tools, program: program) { [weak self] in
            guard let self else { return }
            self.funnel.keep(self.second.isReady)
            self.flowing = false // says "listening" again, and whether there is a second look
        }
        web.configuration.userContentController.add(self, name: "voice")
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(hidden(_:)), name: NSApplication.didHideNotification, object: nil)
        center.addObserver(self, selector: #selector(left(_:)), name: NSApplication.didResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(covered(_:)), name: NSWindow.didChangeOcclusionStateNotification, object: nil)
        let desk = NSWorkspace.shared.notificationCenter
        desk.addObserver(self, selector: #selector(asleep(_:)), name: NSWorkspace.willSleepNotification, object: nil)
        desk.addObserver(self, selector: #selector(asleep(_:)), name: NSWorkspace.screensDidSleepNotification, object: nil)
        desk.addObserver(self, selector: #selector(asleep(_:)), name: NSWorkspace.sessionDidResignActiveNotification, object: nil)
    }

    /// Drawings and video players run in frames of the same web view and see the same handler. Only the board's own page may use it.
    private func fromBoard(_ message: WKScriptMessage) -> Bool {
        let frame = message.frameInfo
        guard frame.isMainFrame, let web, message.webView === web, web.url?.path == "/" else { return false }
        let origin = frame.securityOrigin
        return origin.`protocol` == "http" && ["localhost", "127.0.0.1"].contains(origin.host) && origin.port == port
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard fromBoard(message), let body = message.body as? [String: Any], let what = body["do"] as? String else { return }
        seen = Date()
        if let list = body["words"] as? [String] { words = list.prefix(100).map { String($0.prefix(60)) } }
        switch what {
        case "start": start(away: body["away"] as? Bool ?? false)
        case "cut": if on, let id = body["run"] as? Int, id == run { renew() }
        case "stop": stop("asked")
        case "settings": if let page = body["page"] as? String, let link = Voice.settings[page], let url = URL(string: link) { NSWorkspace.shared.open(url) }
        default: break // "here" and "words" need nothing more
        }
    }

    private func tell(_ message: [String: Any]) {
        guard let web, let data = try? JSONSerialization.data(withJSONObject: message), let text = String(data: data, encoding: .utf8) else { return }
        // This runs in the main frame, so a drawing never hears what was said.
        web.evaluateJavaScript("window.manifestVoice && window.manifestVoice(\(text))", completionHandler: nil)
    }

    private static let settings = [
        "speech": "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition",
        "microphone": "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        "sound": "x-apple.systempreferences:com.apple.preference.sound?input",
        "dictation": "x-apple.systempreferences:com.apple.preference.keyboard?Dictation",
    ]

    // MARK: Starting

    private func start(away allowed: Bool) {
        if on { flowing = false; return } // says "listening" again
        turn += 1
        away = allowed
        detail = ""
        permission(turn)
    }

    /// macOS asks for two things, one after the other. Each answer comes back here.
    private func permission(_ mine: Int) {
        guard mine == turn else { return }
        let speech = SFSpeechRecognizer.authorizationStatus()
        if speech == .notDetermined {
            tell(["type": "asking", "what": "speech"])
            askForSpeech { status in
                guard mine == self.turn else { return }
                if status == .notDetermined { self.fail("speech") } else { self.permission(mine) }
            }
            return
        }
        if speech != .authorized { fail(speech == .restricted ? "restricted" : "speech"); return }
        let sound = AVCaptureDevice.authorizationStatus(for: .audio)
        if sound == .notDetermined {
            tell(["type": "asking", "what": "microphone"])
            askForMicrophone { allowed in
                guard mine == self.turn else { return }
                if allowed { self.begin(mine, 0) } else { self.fail("microphone") }
            }
            return
        }
        if sound != .authorized { fail(sound == .restricted ? "restricted" : "microphone"); return }
        begin(mine, 0)
    }

    /// The board understands English. The kind of English follows the Mac, when macOS knows that kind.
    private static func tongues() -> [String] {
        let known = Set(SFSpeechRecognizer.supportedLocales().map { $0.identifier.replacingOccurrences(of: "_", with: "-") })
        let own = (Locale.preferredLanguages + [Locale.current.identifier]).map { $0.replacingOccurrences(of: "_", with: "-") }
        var list: [String] = []
        for name in own + ["en-US", "en-GB"] {
            if name.hasPrefix("en"), known.contains(name), !list.contains(name) { list.append(name) }
        }
        return list
    }

    private func begin(_ mine: Int, _ attempt: Int) {
        guard mine == turn else { return }
        if isCovered { stop("hidden"); return }
        if ears.isEmpty { ears = Voice.tongues().compactMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) } }
        let own = ears.first(where: { $0.supportsOnDeviceRecognition })
        let other = away ? ears.first : nil
        guard let ear = own ?? other else {
            // Right after a start macOS can need a moment to find its own speech files.
            if attempt < 4 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.begin(mine, attempt + 1) } } else { fail(ears.isEmpty ? "language" : "away") }
            return
        }
        recognizer = ear
        away = (own == nil)
        if let why = openMicrophone() {
            if why == "not-ready", attempt < 6 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.begin(mine, attempt + 1) } } else { fail(why) }
            return
        }
        on = true
        mending = false
        warned = false
        stumbles = 0
        repairs = 0
        seen = Date()
        renew()
        clock?.invalidate()
        clock = Timer.scheduledTimer(timeInterval: 0.1, target: self, selector: #selector(beat(_:)), userInfo: nil, repeats: true)
    }

    // MARK: The microphone

    private var microphone: String { return AVCaptureDevice.default(for: .audio)?.localizedName ?? "" }

    /// Returns why it did not work, or nil. A new engine each time: it takes the microphone the Mac uses now.
    private func openMicrophone() -> String? {
        closeMicrophone()
        guard AVCaptureDevice.default(for: .audio) != nil else { return "no-microphone" }
        let next = AVAudioEngine()
        let input = next.inputNode
        let format = input.outputFormat(forBus: 0)
        // Listening to a microphone that is just coming or going would end the app.
        guard format.sampleRate > 0, format.channelCount > 0, input.inputFormat(forBus: 0).sampleRate == format.sampleRate else { return "not-ready" }
        input.installTap(onBus: 0, bufferSize: 2048, format: nil, block: tap(into: funnel))
        next.prepare()
        do { try next.start() } catch {
            input.removeTap(onBus: 0)
            detail = error.localizedDescription
            return "busy"
        }
        engine = next
        flowing = false
        opened = Date()
        sounded = Date()
        NotificationCenter.default.addObserver(self, selector: #selector(rewired(_:)), name: .AVAudioEngineConfigurationChange, object: next)
        return nil
    }

    private func closeMicrophone() {
        guard let old = engine else { return }
        NotificationCenter.default.removeObserver(self, name: .AVAudioEngineConfigurationChange, object: old)
        old.inputNode.removeTap(onBus: 0)
        old.stop()
        engine = nil
    }

    /// macOS says this on a thread of its own, and the engine must not be taken apart there.
    @objc nonisolated private func rewired(_ note: Notification) {
        DispatchQueue.main.async { self.mend() }
    }

    /// A headset came or went, or the sound stopped coming: go on with the microphone the Mac uses now.
    private func mend() {
        guard on, !mending else { return }
        if Date().timeIntervalSince(opened) > 20 { repairs = 0 }
        repairs += 1
        if repairs > 6 { fail("silent"); return }
        mending = true
        tell(["type": "switching"])
        closeMicrophone()
        reopen(turn, 1)
    }

    private func reopen(_ mine: Int, _ attempt: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            guard self.on, mine == self.turn else { return }
            if let why = self.openMicrophone() {
                if attempt < 10 { self.reopen(mine, attempt + 1) } else { self.fail(why) }
                return
            }
            self.mending = false
            self.renew() // the sound of another microphone does not fit the recognition that was going on
        }
    }

    private static func loudness(_ power: Float) -> Double {
        let heard: Double = max(Double(power), 0.000_01)
        let decibels: Double = 20 * log10(heard)
        let level: Double = (decibels + 60) / 60
        return level.isFinite ? min(1, max(0, level)) : 0
    }

    /// Ten times a second while it is on.
    @objc private func beat(_ timer: Timer) {
        guard on else { return }
        let now = Date()
        let sound = funnel.read()
        let level = Voice.loudness(sound.loudest)
        if sound.count > counted {
            counted = sound.count
            sounded = now
            if !flowing {
                flowing = true
                tell(["type": "listening", "away": away, "microphone": microphone, "second": second.isReady, "language": Locale.preferredLanguages.first ?? "en"])
            }
        }
        if level > 0.45 { loud = now }
        tell(["type": "level", "level": level])
        // The page says every other second that it still shows the listening. When it does not, nobody can see it.
        if now.timeIntervalSince(seen) > 8 { stop("unseen"); return }
        if mending { return }
        if now.timeIntervalSince(sounded) > 2.5 { mend(); return }
        if sound.silent > 4, !warned { warned = true; tell(["type": "mute", "microphone": microphone]) }
        if sound.silent == 0, warned { warned = false; tell(["type": "unmute"]) }
        // A recognition may last a minute. The next one starts a little earlier, in a pause when there is one.
        let age = now.timeIntervalSince(begun)
        if age > 55 || (age > 45 && now.timeIntervalSince(loud) > 0.7) { renew() }
    }

    // MARK: The words

    /// Starts the next recognition without a gap. The one before still hands in its last words, under its own number.
    private func renew() {
        guard let recognizer else { return }
        listenAgain()
        second.wake()
        run += 1
        let mine = run
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = !away
        request.taskHint = .dictation
        request.contextualStrings = words
        tasks[mine] = transcribe(recognizer, request) { text, over, trouble in self.heard(mine, text, over, trouble) }
        funnel.pour(into: request)
        begun = Date()
        for old in Array(tasks.keys) where old < mine - 2 {
            tasks[old]?.cancel()
            tasks[old] = nil
        }
    }

    private func heard(_ id: Int, _ text: String?, _ over: Bool, _ trouble: NSError?) {
        let ended = over || trouble != nil
        if id == run, let text, !text.isEmpty { if latest.isEmpty { funnel.began() }; latest = text }
        if ended, id == run { listenAgain() }
        if ended, looks[id] != nil { looks[id]?.first = text ?? ""; settle(id) } else if text != nil || ended { tell(["type": "heard", "run": id, "text": text ?? "", "final": ended]) }
        guard ended else { return }
        tasks[id] = nil
        guard on, id == run else { return }
        if let trouble {
            detail = trouble.localizedDescription
            if trouble.domain == "kLSRErrorDomain" && trouble.code == 201 { fail("dictation"); return }
            if trouble.domain == "kLSRErrorDomain" && trouble.code == 102 { fail("away"); return }
            if trouble.domain == "kAFAssistantErrorDomain" && trouble.code == 1700 { fail("speech"); return }
        }
        // It ended by itself, at a pause or after a while. The next one goes on at once, unless they all end at once.
        stumbles = Date().timeIntervalSince(begun) < 1.5 ? stumbles + 1 : 0
        if stumbles > 6 { fail("stopped"); return }
        if stumbles < 2 { renew(); return }
        let mine = turn
        let pause: Double = 0.2 * Double(stumbles)
        DispatchQueue.main.asyncAfter(deadline: .now() + pause) {
            if self.on, mine == self.turn, id == self.run { self.renew() }
        }
    }

    /// This recognition is over: when it heard anything, its sound goes through the larger model as well, and its last words wait for that a little.
    private func listenAgain() {
        let id = run, heard = latest
        latest = ""
        guard !heard.isEmpty, second.isReady else { return }
        let sound = funnel.hand()
        if sound.isEmpty { return }
        looks[id] = (first: nil, again: nil, latest: heard)
        second.listen(sound, words: words) { text in
            self.looks[id]?.again = text
            self.settle(id)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.settle(id, late: true) }
    }
    /// The page chooses between the two (`better` in voice.js). When the second look takes too long, the first counts.
    private func settle(_ id: Int, late: Bool = false) {
        guard let look = looks[id], late || (look.first != nil && look.again != nil) else { return }
        looks[id] = nil
        guard let first = look.first else { return } // its last words are still to come, and are told by themselves
        tell(["type": "heard", "run": id, "text": first.isEmpty ? look.latest : first, "again": look.again ?? "", "final": true])
    }

    // MARK: Stopping

    /// The microphone is off when this returns. What was said until now is still turned into words and told.
    func stop(_ why: String) {
        turn += 1
        let last = Array(tasks.values)
        close()
        tell(["type": "stopped", "why": why])
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { for task in last { task.cancel() } }
    }

    private func fail(_ why: String) {
        turn += 1
        let name = microphone
        close()
        tell(["type": "problem", "why": why, "detail": detail, "microphone": name])
    }

    private func close() {
        on = false
        mending = false
        clock?.invalidate()
        clock = nil
        closeMicrophone()
        funnel.pour(into: nil)
        listenAgain()
        _ = funnel.hand() // nothing stays behind
    }

    @objc private func hidden(_ note: Notification) { stop("hidden") }
    @objc private func asleep(_ note: Notification) { stop("sleep") }

    private var isCovered: Bool {
        guard let window = web?.window else { return true }
        return !window.occlusionState.contains(.visible)
    }
    /// Also said for a moment while a window changes places, so it has to last.
    @objc private func covered(_ note: Notification) {
        guard on, isCovered else { return }
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { if self.on, mine == self.turn, self.isCovered { self.stop("hidden") } }
    }
    /// The board itself can bring another app to the front for a moment, to read it.
    @objc private func left(_ note: Notification) {
        guard on else { return }
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { if self.on, mine == self.turn, !NSApp.isActive { self.stop("left") } }
    }
}
