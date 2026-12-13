import AVFoundation
import JavaScriptCore
import MediaPlayer

// Runs one Audio Driller session natively. The decisions are made by audio-core.js, the same file the
// web page uses and the tests cover, loaded into JavaScriptCore. Unlike a web view, JavaScriptCore keeps
// running with the screen locked. This class only carries out what the core asks for: speak, listen,
// play a cue, wait, record. Everything here runs on the main thread.
final class DrillerRuntime {
    static let shared = DrillerRuntime()

    var emit: ((String, [String: Any]) -> Void)?
    private let audio = DrillerAudio()
    private var listener: DrillerListener?
    private var context: JSContext?
    private var generation = 0
    private var listening: (ticket: Int, finish: ([String: Any]) -> Void)?
    private var observers: [NSObjectProtocol] = []
    private var lastSnapshot: [String: Any] = [:]
    let store = DrillerStore()
    var isRunning: Bool { context != nil }
    var snapshot: [String: Any] { lastSnapshot }
    var listenerName: String { listener?.name ?? "none" }

    // MARK: Starting and ending

    func start(core: String, sessionJSON: String, rate: Float, listen: Bool, done: @escaping (Error?) -> Void) {
        if isRunning { end() }
        // The page sends audio-core.js as text. It has no imports; dropping `export` makes it a plain script.
        let script = core.replacingOccurrences(of: "(?m)^export ", with: "", options: .regularExpression)
        guard let context = JSContext() else { return done(DrillerError.notRunning) }
        context.exceptionHandler = { _, exception in NSLog("Driller core error: \(exception?.toString() ?? "?")") }
        context.evaluateScript(script)
        context.evaluateScript("var __session = createSession(\(sessionJSON));")
        guard context.exception == nil else { return done(DrillerError.notRunning) }
        audio.rate = rate
        // Listen-only review never touches the microphone.
        guard listen else {
            do { try audio.start(input: false) } catch { return done(error) }
            self.context = context
            install()
            done(nil)
            dispatch(["type": "start"])
            return
        }
        requestPermissions { [weak self] micAllowed in
            guard let self else { return }
            do {
                guard micAllowed else { throw DrillerError.noMicrophone }
                try self.audio.start(input: true)
            } catch {
                // No microphone: the core turns this into listen-only review rather than stopping.
                do { try self.audio.start(input: false) } catch { return done(error) }
                self.context = context
                self.install()
                done(nil)
                self.dispatch(["type": "start"])
                self.dispatch(["type": "micDenied"])
                return
            }
            self.context = context
            self.install()
            self.makeListener { _ in
                done(nil)
                self.dispatch(["type": "start"])
            }
        }
    }

    private func requestPermissions(_ done: @escaping (Bool) -> Void) {
        AVAudioSession.sharedInstance().requestRecordPermission { granted in
            DispatchQueue.main.async {
                guard granted else { return done(false) }
                drillerSpeechPermission { _ in done(true) }
            }
        }
    }

    private func makeListener(_ done: @escaping (DrillerListener?) -> Void) {
        let format = audio.inputFormat
        let attachLegacy = {
            let legacy = LegacyListener()
            legacy.prepare(sink: self.audio.sink, format: format, hints: drillerHints) { error in
                self.listener = error == nil ? legacy : nil
                done(self.listener)
            }
        }
        if #available(iOS 26.0, *) {
            Task {
                if await AnalyzerListener.supported() {
                    await MainActor.run {
                        let modern = AnalyzerListener()
                        modern.prepare(sink: self.audio.sink, format: format, hints: drillerHints) { error in
                            if let error { NSLog("Driller: SpeechAnalyzer unavailable (\(error)); using SFSpeechRecognizer"); attachLegacy() }
                            else { self.listener = modern; done(modern) }
                        }
                    }
                } else { await MainActor.run { attachLegacy() } }
            }
        } else { attachLegacy() }
    }

    func end() {
        generation += 1
        listening = nil
        listener?.shutdown()
        listener = nil
        audio.stop()
        context = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        let center = MPRemoteCommandCenter.shared()
        for command in [center.togglePlayPauseCommand, center.playCommand, center.pauseCommand, center.nextTrackCommand, center.previousTrackCommand] { command.removeTarget(nil) }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    // MARK: Talking to the core

    func dispatch(_ event: [String: Any]) {
        guard let context, let data = try? JSONSerialization.data(withJSONObject: event), let json = String(data: data, encoding: .utf8) else { return }
        let output = context.evaluateScript("JSON.stringify(__session.dispatch(\(json)))")?.toString() ?? "[]"
        let effects = (try? JSONSerialization.jsonObject(with: Data(output.utf8))) as? [[String: Any]] ?? []
        if let snap = context.evaluateScript("JSON.stringify(__session.snapshot())")?.toString(),
           let object = (try? JSONSerialization.jsonObject(with: Data(snap.utf8))) as? [String: Any] {
            lastSnapshot = object
            emit?("state", object)
            updateNowPlaying(object)
        }
        generation += 1
        run(effects[...], generation: generation)
    }

    private func meaningful(_ texts: [String]) -> Bool {
        guard let context, let data = try? JSONSerialization.data(withJSONObject: texts), let json = String(data: data, encoding: .utf8) else { return false }
        return context.evaluateScript("interpret(\(json)).kind !== 'unclear'")?.toBool() ?? false
    }

    // Effects run in order. When something newer has been dispatched (a pause, an earbud press),
    // the rest of an older list is dropped, exactly as in the web page's driver.
    private func run(_ effects: ArraySlice<[String: Any]>, generation mine: Int) {
        guard mine == generation, let effect = effects.first else { return }
        let rest = effects.dropFirst()
        let next = { [weak self] in self?.run(rest, generation: mine) }
        let ticket = effect["ticket"] as? Int ?? 0
        switch effect["type"] as? String {
        case "stop":
            stopListening()
            audio.silence()
            next()
        case "cue":
            audio.cue(effect["sound"] as? String ?? "") { next() }
        case "record":
            if let attempt = effect["attempt"] as? [String: Any] { store.append(attempt); emit?("attempt", attempt) }
            next()
        case "finished":
            emit?("finished", effect["summary"] as? [String: Any] ?? [:])
            end()
        case "speak":
            audio.speak(effect["text"] as? String ?? "") { [weak self] _ in
                guard let self, mine == self.generation else { return }
                self.dispatch(["type": "spoken", "ticket": ticket])
            }
        case "wait":
            let ms = effect["ms"] as? Double ?? 1000
            DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) { [weak self] in
                guard let self, mine == self.generation else { return }
                self.dispatch(["type": "waited", "ticket": ticket])
            }
        case "listen":
            listen(ticket: ticket, ms: effect["ms"] as? Double ?? 7000, generation: mine)
        default:
            next()
        }
    }

    // MARK: Listening

    private func listen(ticket: Int, ms: Double, generation mine: Int) {
        guard let listener else { return dispatch(["type": "listenError", "ticket": ticket, "error": "unavailable"]) }
        var latest: [String] = []
        var settled: DispatchWorkItem?
        var finished = false
        let finish: ([String: Any]) -> Void = { [weak self] event in
            guard let self, !finished else { return }
            finished = true
            settled?.cancel()
            self.stopListening()
            guard mine == self.generation else { return }
            var reply = event
            reply["ticket"] = ticket
            self.dispatch(reply)
        }
        listening = (ticket, finish)
        listener.open(onText: { [weak self] texts, isFinal in
            guard let self else { return }
            if !texts.isEmpty, !(texts.first ?? "").isEmpty { latest = texts }
            if isFinal { return finish(latest.isEmpty ? ["type": "silence"] : ["type": "heard", "texts": latest]) }
            // A guess that already means something, unchanged for a moment, is taken without waiting for the recogniser to finish.
            settled?.cancel()
            if self.meaningful(latest) {
                let work = DispatchWorkItem { finish(["type": "heard", "texts": latest]) }
                settled = work
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: work)
            }
        }, onError: { error in finish(["type": "listenError", "error": error]) })
        DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) {
            // Still talking when time is up: give them a moment more rather than cutting the answer off.
            if !latest.isEmpty && !self.meaningful(latest) {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { finish(latest.isEmpty ? ["type": "silence"] : ["type": "heard", "texts": latest]) }
            } else {
                finish(latest.isEmpty ? ["type": "silence"] : ["type": "heard", "texts": latest])
            }
        }
    }

    private func stopListening() {
        listening = nil
        listener?.close()
    }

    // A tapped option on screen answers the question that is being listened for, nothing else.
    func tap(_ index: Int) {
        guard let listening else { return }
        let letters = ["A", "B", "C", "D", "E", "F", "G", "H"]
        guard index >= 0, index < letters.count else { return }
        listening.finish(["type": "heard", "texts": [letters[index]]])
    }

    // MARK: The world outside: earbuds, calls, Siri, the lock screen

    private func install() {
        let center = MPRemoteCommandCenter.shared()
        // Earbud presses and the lock screen. Play/pause pauses and resumes; next skips; previous repeats.
        center.togglePlayPauseCommand.addTarget { [weak self] _ in self?.dispatch(["type": "toggle"]); return .success }
        center.playCommand.addTarget { [weak self] _ in self?.dispatch(["type": "resume", "retryMic": true, "voice": true]); return .success }
        center.pauseCommand.addTarget { [weak self] _ in self?.dispatch(["type": "pause"]); return .success }
        center.nextTrackCommand.addTarget { [weak self] _ in self?.dispatch(["type": "skip"]); return .success }
        center.previousTrackCommand.addTarget { [weak self] _ in self?.dispatch(["type": "repeat"]); return .success }
        for command in [center.togglePlayPauseCommand, center.playCommand, center.pauseCommand, center.nextTrackCommand, center.previousTrackCommand] { command.isEnabled = true }

        let notifications = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        observers.append(notifications.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
            guard let self, let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            if type == .began { self.stopListening(); self.dispatch(["type": "interrupted"]); return }
            let options = AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            let resume = options.contains(.shouldResume)
            do { try self.audio.start() } catch { NSLog("Driller: could not restart audio after interruption: \(error)") }
            self.dispatch(["type": "interruptionEnded", "resume": resume])
        })
        observers.append(notifications.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt, AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
            // Earbuds out: pause quietly instead of reading the next question out of the phone's speaker.
            self?.dispatch(["type": "routeLost"])
        })
        observers.append(notifications.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main) { [weak self] _ in
            guard let self else { return }
            self.dispatch(["type": "interrupted"])
            do { try self.audio.start(); self.dispatch(["type": "interruptionEnded", "resume": false]) } catch {}
        })
        // The engine came back with a new route or format: anything mid-sentence was cut, so start the question again.
        audio.onRebuilt = { [weak self] in
            guard let self, self.isRunning else { return }
            self.dispatch(["type": "interrupted"])
            self.dispatch(["type": "interruptionEnded", "resume": true])
        }
    }

    private func updateNowPlaying(_ snap: [String: Any]) {
        let phase = snap["phase"] as? String ?? ""
        let number = snap["number"] as? Int ?? 0
        let stats = snap["stats"] as? [String: Any] ?? [:]
        let paused = phase == "paused" || phase == "interrupted"
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: paused ? "Paused · press play to resume" : "Question \(number)",
            MPMediaItemPropertyArtist: "Thermalnote Audio · \(stats["correct"] as? Int ?? 0) right",
            MPNowPlayingInfoPropertyPlaybackRate: paused ? 0.0 : 1.0
        ]
    }

    // MARK: Voice check

    func test(text: String, rate: Float, done: @escaping ([String: Any]) -> Void) {
        if isRunning { return done(["error": "A session is running."]) }
        audio.rate = rate
        requestPermissions { [weak self] allowed in
            guard let self else { return }
            guard allowed else { return done(["error": "Microphone access is off. Turn it on in Settings › Thermalnote."]) }
            do { try self.audio.start(input: true) } catch { return done(["error": error.localizedDescription]) }
            self.makeListener { listener in
                guard let listener else { self.audio.stop(); return done(["error": "Speech recognition is not available."]) }
                self.audio.speak(text) { _ in
                    self.audio.cue("listen") {
                        var latest: [String] = []
                        var finished = false
                        let finish = {
                            guard !finished else { return }
                            finished = true
                            listener.shutdown()
                            self.listener = nil
                            self.audio.stop()
                            done(["texts": latest, "engine": listener.name])
                        }
                        listener.open(onText: { texts, isFinal in
                            if !(texts.first ?? "").isEmpty { latest = texts }
                            if isFinal { finish() }
                        }, onError: { _ in finish() })
                        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { finish() }
                    }
                }
            }
        }
    }
}

// Answers recorded while the phone was locked wait here, on disk, until the page is awake to send them.
// The page acknowledges them by id once the server has them, so nothing is lost if the app is closed.
final class DrillerStore {
    private var url: URL {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent("driller-pending.json")
    }
    func all() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
    }
    func append(_ attempt: [String: Any]) { write(all() + [attempt]) }
    func remove(ids: Set<String>) { write(all().filter { !ids.contains($0["id"] as? String ?? "") }) }
    private func write(_ list: [[String: Any]]) {
        guard let data = try? JSONSerialization.data(withJSONObject: list) else { return }
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
