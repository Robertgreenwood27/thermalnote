import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    // DrillerViewController is Capacitor's own, with the Audio Driller plugin registered on it.
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        DrillerViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
