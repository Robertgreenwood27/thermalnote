import Capacitor
import Foundation

// The page's handle on the native session: window.Capacitor.Plugins.AudioDriller.
// It starts and steers DrillerRuntime and relays its state back. Events sent while the screen is
// locked are not seen until the page wakes; the answers themselves are safe on disk (pending/ack).
@objc(AudioDrillerPlugin)
public class AudioDrillerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioDrillerPlugin"
    public let jsName = "AudioDriller"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "command", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "test", returnType: CAPPluginReturnPromise)
    ]
    private let runtime = DrillerRuntime.shared

    public override func load() {
        runtime.emit = { [weak self] name, data in self?.notifyListeners(name, data: data) }
    }

    @objc func start(_ call: CAPPluginCall) {
        guard let core = call.getString("core"), core.contains("createSession") else { return call.reject("The session code did not arrive.") }
        let session: [String: Any] = [
            // The raw NSArray / NSDictionary the page sent, which JSONSerialization always accepts.
            "items": call.dictionaryRepresentation["items"] as? NSArray ?? [],
            "mode": call.getString("mode") ?? "voice",
            "sessionId": call.getString("sessionId") ?? UUID().uuidString,
            "options": call.dictionaryRepresentation["options"] as? NSDictionary ?? [:]
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: session), let json = String(data: data, encoding: .utf8) else { return call.reject("The questions could not be read.") }
        let rate = Float(call.getDouble("rate") ?? 1)
        DispatchQueue.main.async {
            self.runtime.start(core: core, sessionJSON: json, rate: rate, listen: call.getString("mode") != "passive") { error in
                if let error { call.reject(error.localizedDescription) } else { call.resolve(["engine": self.runtime.listenerName]) }
            }
        }
    }

    @objc func command(_ call: CAPPluginCall) {
        let type = call.getString("type") ?? ""
        DispatchQueue.main.async {
            guard self.runtime.isRunning else { return call.resolve(["running": false]) }
            if type == "tap" { self.runtime.tap(call.getInt("index") ?? -1) }
            else if ["pause", "resume", "toggle", "skip", "repeat", "end"].contains(type) {
                self.runtime.dispatch(type == "toggle" ? ["type": "toggle"] : type == "resume" ? ["type": "resume", "retryMic": true, "voice": true] : ["type": type])
            }
            call.resolve(["running": true])
        }
    }

    @objc func current(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["running": self.runtime.isRunning, "snapshot": self.runtime.snapshot]) }
    }

    @objc func pending(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["attempts": self.runtime.store.all()]) }
    }

    @objc func ack(_ call: CAPPluginCall) {
        let ids = Set((call.dictionaryRepresentation["ids"] as? [Any] ?? []).compactMap { $0 as? String })
        DispatchQueue.main.async { self.runtime.store.remove(ids: ids); call.resolve() }
    }

    @objc func test(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? "Voice check."
        let rate = Float(call.getDouble("rate") ?? 1)
        DispatchQueue.main.async {
            self.runtime.test(text: text, rate: rate) { result in
                if let error = result["error"] as? String { call.reject(error) } else { call.resolve(result) }
            }
        }
    }
}

// Capacitor's own view controller, with Audio Driller registered on it.
class DrillerViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AudioDrillerPlugin())
    }
}
