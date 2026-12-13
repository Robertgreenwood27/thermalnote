import AVFoundation
import Speech

// Turns microphone audio into text, but only inside a listening window.
// open() starts a window and calls back with the recogniser's current guesses as they change;
// close() ends it. All callbacks arrive on the main thread.
protocol DrillerListener: AnyObject {
    var name: String { get }
    func prepare(sink: InputSink, format: AVAudioFormat, hints: [String], ready: @escaping (Error?) -> Void)
    func open(onText: @escaping ([String], Bool) -> Void, onError: @escaping (String) -> Void)
    func close()
    func shutdown()
}

// Words the recogniser should expect. Biasing it toward these is most of what makes "B" come back as "B".
let drillerHints = ["A", "B", "C", "D", "E", "F", "alpha", "bravo", "charlie", "delta", "echo", "foxtrot",
                    "one", "two", "three", "four", "A and C", "B and D", "repeat", "skip", "explain", "pause",
                    "resume", "I don't know", "end session", "next", "again", "why"]

func drillerSpeechPermission(_ done: @escaping (Bool) -> Void) {
    SFSpeechRecognizer.requestAuthorization { status in DispatchQueue.main.async { done(status == .authorized) } }
}

// Before iOS 26: one SFSpeechRecognizer task per listening window, on-device when the phone supports it.
// Starting a task while the phone is locked has failed on some iOS versions (error 1700); the session
// treats that as a recognition error, retries, and then pauses rather than looping.
final class LegacyListener: DrillerListener {
    let name = "SFSpeechRecognizer"
    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var sink: InputSink?
    private var hints: [String] = []
    private var window = 0

    func prepare(sink: InputSink, format: AVAudioFormat, hints: [String], ready: @escaping (Error?) -> Void) {
        self.sink = sink
        self.hints = hints
        guard recognizer?.isAvailable == true else { return ready(DrillerListenerError.unavailable) }
        ready(nil)
    }

    func open(onText: @escaping ([String], Bool) -> Void, onError: @escaping (String) -> Void) {
        close()
        guard let recognizer else { return onError("unavailable") }
        window += 1
        let mine = window
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.contextualStrings = hints
        request.taskHint = .confirmation
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        self.request = request
        sink?.set(LegacyListener.feeder(request))
        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.window == mine else { return }
                if let result {
                    var texts = [result.bestTranscription.formattedString]
                    texts += result.transcriptions.dropFirst().prefix(4).map { $0.formattedString }
                    onText(texts, result.isFinal)
                } else if let error = error as NSError? {
                    // 1110 is "no speech detected": that is silence, not a failure.
                    if error.code == 1110 || error.code == 301 { onText([], true) } else { onError(error.code == 1700 ? "unavailable" : "other") }
                }
            }
        }
    }

    private static func feeder(_ request: SFSpeechAudioBufferRecognitionRequest) -> (AVAudioPCMBuffer, AVAudioTime) -> Void {
        { buffer, _ in request.append(buffer) }
    }

    func close() {
        window += 1
        sink?.set(nil)
        request?.endAudio()
        task?.cancel()
        request = nil
        task = nil
    }

    func shutdown() { close() }
}

enum DrillerListenerError: Error { case unavailable }

// iOS 26 and later: SpeechAnalyzer, fully on-device, run as one continuous stream for the whole session.
// The stream is started once, in the foreground, and never restarted, so nothing has to start from the
// lock screen. Between windows it is fed silence so its clock keeps running; inside a window it is fed the
// microphone. Results are kept only if they lie in the current window, so speech the app said itself,
// or anything heard before the listening tone, can never be taken as an answer.
//
// This is the one file that uses API new in iOS 26. If it does not compile against your Xcode's SDK,
// delete this class (from "@available" to the end of the file); everything else falls back to LegacyListener.
@available(iOS 26.0, *)
final class AnalyzerListener: DrillerListener {
    let name = "SpeechAnalyzer"
    private var analyzer: SpeechAnalyzer?
    private var transcriber: SpeechTranscriber?
    private var continuation: AsyncStream<AnalyzerInput>.Continuation?
    private var results: Task<Void, Never>?
    private var converter: AVAudioConverter?
    private var analyzerFormat: AVAudioFormat?
    private let clock = AnalyzerClock()
    private var onText: (([String], Bool) -> Void)?
    private var windowStart: Double = .infinity
    private var heard: [Int: String] = [:]

    static func supported() async -> Bool {
        guard SpeechTranscriber.isAvailable else { return false }
        return await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "en-US")) != nil
    }

    func prepare(sink: InputSink, format: AVAudioFormat, hints: [String], ready: @escaping (Error?) -> Void) {
        Task {
            do {
                guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "en-US")) else { throw DrillerListenerError.unavailable }
                let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [.audioTimeRange])
                // The English model is downloaded once, the first time; after that it is on the phone.
                if let install = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                    try await install.downloadAndInstall()
                }
                let analyzer = SpeechAnalyzer(modules: [transcriber])
                guard let wanted = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else { throw DrillerListenerError.unavailable }
                let context = AnalysisContext()
                context.contextualStrings[.general] = hints
                try? await analyzer.setContext(context)
                let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
                try await analyzer.start(inputSequence: stream)
                await MainActor.run {
                    self.analyzer = analyzer
                    self.transcriber = transcriber
                    self.continuation = continuation
                    self.analyzerFormat = wanted
                    self.converter = AVAudioConverter(from: format, to: wanted)
                    self.clock.reset(rate: wanted.sampleRate)
                    sink.set(AnalyzerListener.feeder(self))
                    self.listenForResults(transcriber)
                    ready(nil)
                }
            } catch {
                await MainActor.run { ready(error) }
            }
        }
    }

    // Runs on the audio thread: convert, mute outside a window, and pass on.
    private static func feeder(_ owner: AnalyzerListener) -> (AVAudioPCMBuffer, AVAudioTime) -> Void {
        { [weak owner] buffer, _ in owner?.feed(buffer) }
    }

    private func feed(_ buffer: AVAudioPCMBuffer) {
        guard let format = analyzerFormat, let continuation else { return }
        // Earbuds connecting or disconnecting change the microphone's sample rate (HFP is 16 kHz).
        if converter == nil || converter!.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: format) }
        guard let converter else { return }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 1024
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return }
        var supplied = false
        var error: NSError?
        converter.convert(to: output, error: &error) { _, status in
            if supplied { status.pointee = .noDataNow; return nil }
            supplied = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, output.frameLength > 0 else { return }
        if !clock.open { DrillerListenerSupport.zero(output) }
        clock.advance(Int(output.frameLength))
        continuation.yield(AnalyzerInput(buffer: output))
    }

    private func listenForResults(_ transcriber: SpeechTranscriber) {
        results = Task { [weak self] in
            do {
                for try await result in transcriber.results {
                    let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                    let start = result.range.start.seconds
                    let isFinal = result.isFinal
                    await MainActor.run { self?.receive(text: text, start: start, isFinal: isFinal) }
                }
            } catch {
                NSLog("Driller: analyzer results ended: \(error)")
            }
        }
    }

    private func receive(text: String, start: Double, isFinal: Bool) {
        guard let onText, start.isFinite, start >= windowStart - 0.05, !text.isEmpty else { return }
        // Volatile results for the same stretch of audio replace each other; keyed by where they start.
        heard[Int(start * 10)] = text
        let joined = heard.keys.sorted().compactMap { heard[$0] }.joined(separator: " ")
        onText([joined], isFinal)
    }

    func open(onText: @escaping ([String], Bool) -> Void, onError: @escaping (String) -> Void) {
        guard continuation != nil else { return onError("unavailable") }
        heard = [:]
        windowStart = clock.seconds
        self.onText = onText
        clock.open = true
    }

    func close() {
        clock.open = false
        onText = nil
        windowStart = .infinity
    }

    func shutdown() {
        close()
        continuation?.finish()
        results?.cancel()
        let analyzer = self.analyzer
        Task { try? await analyzer?.finalizeAndFinishThroughEndOfInput() }
        self.analyzer = nil
        continuation = nil
    }
}

// Shared between the audio thread and the main thread, so it guards itself.
final class AnalyzerClock {
    private let lock = NSLock()
    private var frames = 0
    private var rate: Double = 16000
    private var isOpen = false
    var open: Bool {
        get { lock.lock(); defer { lock.unlock() }; return isOpen }
        set { lock.lock(); isOpen = newValue; lock.unlock() }
    }
    var seconds: Double { lock.lock(); defer { lock.unlock() }; return Double(frames) / rate }
    func reset(rate: Double) { lock.lock(); frames = 0; self.rate = rate; lock.unlock() }
    func advance(_ count: Int) { lock.lock(); frames += count; lock.unlock() }
}

enum DrillerListenerSupport {
    static func zero(_ buffer: AVAudioPCMBuffer) {
        let list = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
        for channel in list { if let data = channel.mData { memset(data, 0, Int(channel.mDataByteSize)) } }
    }
}
