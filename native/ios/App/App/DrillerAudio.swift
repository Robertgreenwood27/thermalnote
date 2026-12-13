import AVFoundation

// One audio engine for the whole session, never stopped between questions.
//
// Why this shape: with the screen locked, iOS keeps an app alive only while its audio session is
// active and doing something. AVSpeechSynthesizer.speak() pauses on lock even then, and starting a
// new recording or recognition from the background is unreliable. So:
//   - the microphone tap is installed once, at the start, while the app is in front, and stays on;
//   - speech is rendered to buffers with AVSpeechSynthesizer.write() and played on our own player node;
//   - recognition reads from that same tap, gated to the moments we are actually listening.
// Everything here runs on the main thread except the two audio callbacks, which hop back to it.
final class InputSink {
    private let lock = NSLock()
    private var consumer: ((AVAudioPCMBuffer, AVAudioTime) -> Void)?
    func set(_ next: ((AVAudioPCMBuffer, AVAudioTime) -> Void)?) { lock.lock(); consumer = next; lock.unlock() }
    func deliver(_ buffer: AVAudioPCMBuffer, _ time: AVAudioTime) { lock.lock(); let current = consumer; lock.unlock(); current?(buffer, time) }
}

final class DrillerAudio {
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    let playFormat = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    let sink = InputSink()
    private let synth = AVSpeechSynthesizer()
    private(set) var running = false
    // false: speak only, for listen-only review or when there is no microphone. Uses .playback,
    // which keeps the earbuds in high-quality A2DP since nothing needs their microphone.
    private(set) var withInput = true
    private var speakToken = 0
    private var observers: [NSObjectProtocol] = []
    var rate: Float = 1.0
    // Called on the main thread when the engine had to be rebuilt (earbuds connected, sample rate changed).
    var onRebuilt: (() -> Void)?
    var inputFormat: AVAudioFormat { engine.inputNode.outputFormat(forBus: 0) }

    // .playAndRecord with Bluetooth HFP so the earbuds' own microphone is used (A2DP has none).
    // HFP audio is lower fidelity, which is fine for speech, and staying in it avoids the
    // half-second gap iOS takes to switch profiles every time listening starts.
    func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        if withInput { try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .defaultToSpeaker]) }
        else { try session.setCategory(.playback, mode: .spokenAudio) }
        try session.setActive(true)
    }

    func start(input: Bool? = nil) throws {
        if let input, input != withInput { if running { stop() }; withInput = input }
        try activateSession()
        // After a phone call iOS has stopped the engine behind our back, so the flag alone is not enough.
        if running && engine.isRunning { return }
        if player.engine == nil { engine.attach(player) }
        engine.connect(player, to: engine.mainMixerNode, format: playFormat)
        if withInput {
            let format = inputFormat
            guard format.sampleRate > 0, format.channelCount > 0 else { throw DrillerError.noMicrophone }
            engine.inputNode.removeTap(onBus: 0)
            engine.inputNode.installTap(onBus: 0, bufferSize: 2048, format: format, block: DrillerAudio.tap(sink))
        }
        engine.prepare()
        try engine.start()
        player.play()
        running = true
        if observers.isEmpty {
            observers.append(NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
                self?.rebuild()
            })
        }
    }

    // Built outside any actor so it can run on the audio thread.
    private static func tap(_ sink: InputSink) -> AVAudioNodeTapBlock { { buffer, time in sink.deliver(buffer, time) } }

    // The engine stops itself when the route or format changes. Put it back and tell the session,
    // which treats it like a short interruption and reads the question again.
    private func rebuild() {
        running = false
        speakToken += 1
        player.stop()
        do { try start(); onRebuilt?() } catch { NSLog("Driller: engine restart failed: \(error)") }
    }

    func stop() {
        speakToken += 1
        sink.set(nil)
        player.stop()
        if withInput { engine.inputNode.removeTap(onBus: 0) }
        engine.stop()
        running = false
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // Cut off whatever is playing now. A finish callback from it will be ignored.
    func silence() {
        speakToken += 1
        synth.stopSpeaking(at: .immediate)
        player.stop()
        if running { player.play() }
    }

    // MARK: Speech

    private lazy var voice: AVSpeechSynthesisVoice? = {
        let english = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == "en-US" }
        // The best installed voice wins: Premium, then Enhanced, then the default.
        return english.first { $0.quality == .premium } ?? english.first { $0.quality == .enhanced } ?? AVSpeechSynthesisVoice(language: "en-US")
    }()

    func speak(_ text: String, done: @escaping (Bool) -> Void) {
        speakToken += 1
        let token = speakToken
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = voice
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * rate
        utterance.postUtteranceDelay = 0
        var parts: [AVAudioPCMBuffer] = []
        var finished = false
        let deliver = DrillerAudio.collector { buffer in
            DispatchQueue.main.async { [weak self] in
                guard let self, !finished else { return }
                guard token == self.speakToken else { finished = true; return done(false) }
                if let buffer, buffer.frameLength > 0 { parts.append(buffer); return }
                // A zero-length buffer means the synthesizer is finished.
                finished = true
                guard let whole = DrillerAudio.join(parts), let ready = DrillerAudio.convert(whole, to: self.playFormat) else { return done(true) }
                self.play(ready, token: token, done: done)
            }
        }
        synth.write(utterance, toBufferCallback: deliver)
    }

    private static func collector(_ handle: @escaping (AVAudioPCMBuffer?) -> Void) -> AVSpeechSynthesizer.BufferCallback {
        { buffer in handle(buffer as? AVAudioPCMBuffer) }
    }

    func play(_ buffer: AVAudioPCMBuffer, token: Int? = nil, done: @escaping (Bool) -> Void) {
        // Never schedule on a player whose engine is not running: AVFoundation raises an exception.
        guard running else { return done(false) }
        if token == nil { speakToken += 1 }
        let mine = token ?? speakToken
        if !player.isPlaying && running { player.play() }
        player.scheduleBuffer(buffer, at: nil, options: [], completionCallbackType: .dataPlayedBack, completionHandler: DrillerAudio.played { [weak self] in
            DispatchQueue.main.async { done(self?.speakToken == mine) }
        })
    }

    private static func played(_ handle: @escaping () -> Void) -> AVAudioPlayerNodeCompletionHandler { { _ in handle() } }

    // MARK: Cues — short tones made on the spot, so there are no sound files to ship.

    func cue(_ name: String, done: @escaping () -> Void) {
        let tones: [(Double, Double, Double)]
        switch name {
        case "listen": tones = [(880, 0, 0.07)]
        case "correct": tones = [(660, 0, 0.12), (990, 0.11, 0.22)]
        case "wrong": tones = [(330, 0, 0.18), (247, 0.16, 0.3)]
        case "unclear": tones = [(520, 0, 0.07), (520, 0.12, 0.07)]
        default: return done()
        }
        let rate = playFormat.sampleRate
        let length = tones.map { $0.1 + $0.2 }.max()! + 0.03
        guard let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(length * rate)) else { return done() }
        buffer.frameLength = buffer.frameCapacity
        let samples = buffer.floatChannelData![0]
        for index in 0..<Int(buffer.frameLength) { samples[index] = 0 }
        for (frequency, start, duration) in tones {
            let from = Int(start * rate), count = Int(duration * rate)
            for index in 0..<count where from + index < Int(buffer.frameLength) {
                let t = Double(index) / rate
                let envelope = min(1, t / 0.012) * exp(-5 * t / duration)
                samples[from + index] += Float(0.25 * envelope * sin(2 * .pi * frequency * t))
            }
        }
        play(buffer) { _ in done() }
    }

    // MARK: Buffer plumbing

    static func join(_ parts: [AVAudioPCMBuffer]) -> AVAudioPCMBuffer? {
        guard let first = parts.first else { return nil }
        let total = parts.reduce(0) { $0 + $1.frameLength }
        guard let joined = AVAudioPCMBuffer(pcmFormat: first.format, frameCapacity: total) else { return nil }
        let bytesPerFrame = Int(first.format.streamDescription.pointee.mBytesPerFrame)
        let target = UnsafeMutableAudioBufferListPointer(joined.mutableAudioBufferList)
        var offset = 0
        for part in parts {
            let source = UnsafeMutableAudioBufferListPointer(part.mutableAudioBufferList)
            for channel in 0..<min(source.count, target.count) {
                guard let from = source[channel].mData, let to = target[channel].mData else { continue }
                memcpy(to.advanced(by: offset * bytesPerFrame), from, Int(part.frameLength) * bytesPerFrame)
            }
            offset += Int(part.frameLength)
        }
        joined.frameLength = total
        return joined
    }

    static func convert(_ buffer: AVAudioPCMBuffer, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
        if buffer.format == format { return buffer }
        guard let converter = AVAudioConverter(from: buffer.format, to: format) else { return nil }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 4096
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var supplied = false
        var error: NSError?
        converter.convert(to: output, error: &error) { _, status in
            if supplied { status.pointee = .endOfStream; return nil }
            supplied = true
            status.pointee = .haveData
            return buffer
        }
        return error == nil ? output : nil
    }
}

enum DrillerError: LocalizedError {
    case noMicrophone, notRunning
    var errorDescription: String? {
        switch self {
        case .noMicrophone: return "No microphone is available. Check microphone access for Thermalnote in Settings."
        case .notRunning: return "No session is running."
        }
    }
}
