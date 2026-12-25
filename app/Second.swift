// The second look: when a sentence is over, its sound goes once more through a larger model on this Mac, which understands accents far better.
// Only when the person got it in Settings (server/ear.mjs). The model runs in a small program of its own (app/Ear.c). Sound is held in memory for
// as long as its sentence lasts, and never written anywhere.
import AVFoundation

/// Holds the sound of the sentence that is being said. Not safe by itself: Funnel calls it behind its own gate.
final class Sound {
    /// So much from before the first words counts: they show up a moment after they were said. What was silent before that is let go.
    private static let before: Double = 4
    private static let most: Double = 90
    private var parts: [[Float]] = []
    private var count = 0
    private var rate: Double = 0
    private var speaking = false

    func take(_ buffer: AVAudioPCMBuffer) {
        let frames = Int(buffer.frameLength), channels = Int(buffer.format.channelCount), step = buffer.stride
        guard frames > 0, channels > 0, let data = buffer.floatChannelData else { return }
        if rate != buffer.format.sampleRate { drop(); rate = buffer.format.sampleRate } // another microphone
        var part = [Float](repeating: 0, count: frames)
        for channel in 0..<channels { for i in 0..<frames { part[i] += data[channel][i * step] / Float(channels) } }
        parts.append(part)
        count += frames
        let keep = Int(rate * (speaking ? Sound.most : Sound.before))
        while let first = parts.first, count - first.count >= keep { count -= first.count; parts.removeFirst() }
    }
    /// The first words are there: from now on everything counts.
    func began() { speaking = true }
    func drop() { parts = []; count = 0; speaking = false }

    /// All of it, the way the model wants it, and starts anew.
    func hand() -> [Float] {
        defer { drop() }
        guard speaking, count > 0, let from = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1), let to = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
              let all = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: AVAudioFrameCount(count)), let converter = AVAudioConverter(from: from, to: to),
              let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(count) * 16000 / rate) + 1024) else { return [] }
        var at = 0
        for part in parts { all.floatChannelData![0].advanced(by: at).update(from: part, count: part.count); at += part.count }
        all.frameLength = AVAudioFrameCount(count)
        var given = false
        converter.convert(to: out, error: nil) { _, status in
            status.pointee = given ? .endOfStream : .haveData
            defer { given = true }
            return given ? nil : all
        }
        return Array(UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength)))
    }
}

/// The program that listens again. It is started when the board begins to listen, and ended after a few minutes in which it had nothing to do.
@MainActor
final class Second {
    // As in server/ear.mjs, which fetches them.
    static let library = "whisper-b5907", model = "ggml-large-v3-turbo-q5_0.bin"
    private static let idle: TimeInterval = 180
    private static let stuck: TimeInterval = 10

    private let folder: String
    private let program: String
    private let changed: () -> Void
    private let line = DispatchQueue(label: "second") // a full pipe waits, and the window must not
    private var process: Process?
    private var input: FileHandle?
    private var said = Data()
    private var asks: [UInt32: (at: Date, done: (String) -> Void)] = [:]
    private var last: UInt32 = 0
    private var used = Date()
    private var falls = 0
    private var clock: Timer?
    private(set) var isReady = false { didSet { if isReady != oldValue { changed() } } }

    /// `changed` is told when it becomes ready, and when it no longer is.
    init(tools: String, program: String, changed: @escaping () -> Void) {
        folder = tools + "/ear"
        self.program = program
        self.changed = changed
    }
    /// The files are there and the person has not turned it off.
    private var isWanted: Bool {
        let files = FileManager.default
        return files.fileExists(atPath: "\(folder)/\(Second.library)") && files.fileExists(atPath: "\(folder)/\(Second.model)") && !files.fileExists(atPath: "\(folder)/off")
    }

    /// The board is listening: it will be needed.
    func wake() {
        used = Date()
        guard process == nil, falls < 3, isWanted else { return }
        let next = Process(), to = Pipe(), from = Pipe()
        next.executableURL = URL(fileURLWithPath: program)
        next.arguments = ["\(folder)/\(Second.library)", "\(folder)/\(Second.model)"]
        next.environment = [:]
        next.standardInput = to
        next.standardOutput = from
        next.standardError = FileHandle.nullDevice
        // Writing to a program that has just ended must be an error, not the end of the app.
        _ = fcntl(to.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
        from.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { MainActor.assumeIsolated { if self.process === next { self.hear(data) } } }
        }
        next.terminationHandler = { _ in DispatchQueue.main.async { MainActor.assumeIsolated { if self.process === next { self.falls += 1; self.end() } } } }
        do { try next.run() } catch { falls += 1; return }
        process = next
        input = to.fileHandleForWriting
        clock = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in MainActor.assumeIsolated { self.look() } }
    }

    /// Gives back what it heard, or nothing at all when it stopped working. Whoever asks decides how long to wait.
    func listen(_ sound: [Float], words: [String], _ done: @escaping (String) -> Void) {
        guard isReady, let input, !sound.isEmpty else { done(""); return }
        used = Date()
        last += 1
        asks[last] = (at: used, done: done)
        let about = Data("Commands to a whiteboard with numbered items. \(words.prefix(60).joined(separator: ", ")).".utf8)
        var message = Data()
        for number in [last, UInt32(about.count), UInt32(sound.count)] { withUnsafeBytes(of: number) { message.append(contentsOf: $0) } }
        message.append(about)
        sound.withUnsafeBytes { message.append(contentsOf: $0) }
        line.async { try? input.write(contentsOf: message) }
    }
    private func hear(_ data: Data) {
        said.append(data)
        while let stop = said.firstIndex(of: 10) {
            let text = String(decoding: said[said.startIndex..<stop], as: UTF8.self)
            said = Data(said[said.index(after: stop)...])
            if text == "ready" { isReady = true; continue }
            let parts = text.split(separator: "\t", maxSplits: 1, omittingEmptySubsequences: false)
            if parts.count == 2, let id = UInt32(parts[0]), let ask = asks.removeValue(forKey: id) { falls = 0; ask.done(String(parts[1])) }
        }
    }

    private func look() {
        let now = Date()
        if asks.values.contains(where: { now.timeIntervalSince($0.at) > Second.stuck }) { falls += 1; end() } else if now.timeIntervalSince(used) > Second.idle || !isWanted { end() }
    }
    func end() {
        clock?.invalidate()
        clock = nil
        let old = process, left = asks
        process = nil
        input = nil
        said = Data()
        asks = [:]
        isReady = false
        if let old, old.isRunning { kill(old.processIdentifier, SIGKILL) } // it holds nothing that could be lost
        for ask in left.values { ask.done("") }
    }
}
