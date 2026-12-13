# Thermalnote for iPhone

A thin iPhone app around the Thermalnote site. It exists for one reason: **Audio Driller has to keep going with the screen locked**, and a web page cannot. Everything else is the same site, loaded from your deployment.

## Why an app, not the web page

| | Web page / home-screen app | This app |
| --- | --- | --- |
| Speaks questions | Yes, screen on | Yes, screen locked |
| Hears answers | Safari only, screen on (not reliable as a home-screen app) | Yes, screen locked |
| Earbud play/pause/next | No | Yes |
| Survives a phone call | Starts again by hand | Picks the question up again |

A locked iPhone freezes a web page's JavaScript and its microphone. A WKWebView inside an app freezes the same way, so the app does not run the session in the web view. It runs `public/audio-core.js`, the same file the site uses and the tests cover, in **JavaScriptCore**, which keeps running while the app's audio session is active.

Three more choices make the locked screen work:

- **One audio engine, never stopped.** The microphone tap is installed once, while the app is in front, and stays on. Starting a microphone or a recogniser from the lock screen is what fails on iOS, so nothing ever starts there.
- **Speech rendered to buffers.** `AVSpeechSynthesizer.speak()` pauses mid-sentence when the phone locks, even with background audio on. The app uses `AVSpeechSynthesizer.write()` instead and plays the result on its own player node, which is part of the running engine.
- **Recognition gated, not restarted.** On iOS 26 and later, `SpeechAnalyzer` runs once for the whole session, fully on the phone. It is fed silence while the app is speaking and the microphone only while it is listening, and only words heard inside that window count. The app cannot hear itself. Before iOS 26, `SFSpeechRecognizer` (on-device) opens one short task per answer.

Bluetooth earbuds run in HFP while a voice session is on, because that is the only profile with a microphone. Speech sounds a little more like a phone call. **Listen only** sessions don't use the microphone, so they stay in high-quality A2DP.

No paid speech service is involved. Recognition and speech are Apple's on-device engines. The English model downloads once, the first time.

## Build it (needs a Mac)

You need Xcode 26 or later, an iPhone with a cable, and an Apple ID. A free Apple ID installs the app for 7 days at a time; the paid developer program lasts a year.

1. Put your site's address in `capacitor.config.json` as `server.url` (for example `https://thermalnote.vercel.app`, no trailing slash).
2. In this folder:
   ```sh
   npm install
   npm run sync
   npm run open
   ```
3. In Xcode, select the **App** target → **Signing & Capabilities** → choose your team. Change the bundle identifier if Xcode says it is taken.
4. Choose your iPhone as the destination and press Run. The first time, the phone asks you to trust the developer in Settings → General → VPN & Device Management.
5. Sign in, open **Audio**, and tap **Voice check** under Voice. Allow the microphone and speech recognition.

If `DrillerListeners.swift` does not compile because the iOS 26 Speech API differs in your SDK, delete the `AnalyzerListener` class at the bottom of that file. The app then uses `SFSpeechRecognizer` on every iOS version.

The app's own code is in `ios/App/App/`: `DrillerAudio.swift` (engine, speech, cues), `DrillerListeners.swift` (recognition), `DrillerRuntime.swift` (runs the core, earbuds, interruptions, lock screen, queued answers), and `AudioDrillerPlugin.swift` (the bridge the page calls). None of it has been compiled yet. It was written without a Mac, against Capacitor 9.2's sources.

## Test on the phone first

Go through these before importing the whole bank. Each one checks something that can only be checked on a real iPhone with real earbuds.

1. **Voice check** with earbuds in. Say "bravo". It should report answer B and the engine (`SpeechAnalyzer` or `SFSpeechRecognizer`).
2. **Start a session, lock the phone, put it in a pocket.** Answer five questions by voice. Confirm questions keep coming and the tones play.
3. **Earbud controls while locked.** Play/pause pauses and resumes. Squeeze twice skips (next track). Three times repeats (previous track).
4. **Say "pause", wait a minute, say "resume".**
5. **Phone call or Siri mid-question.** When it ends, the question should start again.
6. **Take the earbuds out.** It should pause quietly rather than read out of the speaker. Put them back, press play.
7. **Noisy room** (tap running, TV on). Mumbles and noise should get "Sorry, I did not catch that", never a wrong mark.
8. **Unlock and open Audio.** The answers from the locked session should be counted, and the save status should read Saved.
9. **Twenty minutes locked.** The session should still be running and the battery drain should look reasonable.

If 2 fails (the app goes quiet once locked), note the iOS version and whether it was during speech or listening. Session logs show in Xcode's console with the prefix `Driller`.
