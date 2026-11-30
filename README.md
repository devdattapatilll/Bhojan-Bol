# Bhojan Bol · भोजन बोल

A Hindi voice-first school meal tasting register for one demo school. A teacher dictates an observation, hears the draft, corrects or cancels it, and explicitly confirms before it enters the register. The most recent confirmed observation for the current day in India can be recalled by voice.

## Start on Windows

Start Docker Desktop and wait for its engine to run. Download and extract the repository ZIP (or run `git pull --ff-only` in an existing clone). Double-click **Start-Bhojan-Bol.cmd** inside the extracted project. It builds the app, waits for it to accept requests, checks the local page, and opens it in your browser. Leave Docker Desktop running while using it.

`localhost` points to the computer opening the link. GitHub Actions tests its own temporary copy. It cannot run the app on your laptop. If startup fails, the launcher keeps its diagnostic output visible. If Docker reports that port 3000 is already allocated, open PowerShell in the project folder and run:

```powershell
$env:BHOJAN_PORT = "3001"
.\Start-Bhojan-Bol.cmd
```

## Run

Install Docker with Compose, clone this repository, and run `docker compose up` from its root. The initial build needs internet to fetch Python and packages. Open http://localhost:3000 in desktop Chrome. Grant microphone access and use headphones if the laptop microphone picks up speaker output. No account, paid API, environment file or secret is needed. Port 3000 is the default. Set BHOJAN_PORT to use another host port. Run `docker compose down` to stop. A named volume retains entries across restarts. Removing the volume deletes the register.

## Try a live observation

1. Tap **बोलना शुरू करें**. Say **आज खिचड़ी चखी। चावल ठीक से नहीं पका था।**
2. Listen to the full recognized draft. After the prompt, say **बदलें**. Wait for the prompt, then speak the complete replacement observation.
3. After readback say **दर्ज करो**. Check the saved text. Repeat the flow with **रद्द करो** and check that no additional entry appears.
4. Refresh. Tap the microphone and say **आज की टिप्पणी सुनाओ**. Hear the latest saved record. Restart the container and check it again.

The demo uses open-source bilingual Hindi & English backend voice models: `faster-whisper` (`small` with greedy int8 decoding, preloaded on startup and cached inside the persistent Docker data volume) for speech recognition and `Kokoro-82M` (`kokoro-onnx` with `hf_alpha` for Hindi and `af_heart` for English) for speech synthesis, with automatic browser speech fallback when running statically on GitHub Pages. Accuracy and microphone permissions vary. If the microphone is blocked, allow access for localhost and retry. Use HTTPS for a remotely hosted microphone demo. The app never stores audio. It does store confirmed statements locally; use fictitious, non-identifying observations. No clinical or food safety determination is made.

## Implementation

Vanilla JavaScript manages bilingual (`EN` / `हिं`) draft, confirmation, edit, deletion, and retrieval states with flexible natural-language intent matching and automatic silence detection. FastAPI handles confirmed observations in SQLite, transcribes Hindi/English/Hinglish audio via `faster-whisper` (`BHOJAN_STT_MODEL`, default `small`), and synthesizes Hindi/English speech via `kokoro-onnx` (`BHOJAN_TTS_VOICE_HI`, default `hf_alpha`; `BHOJAN_TTS_VOICE_EN`, default `af_heart`). Static deployments (such as GitHub Pages) automatically switch to `localStorage` and browser speech APIs. SQLite uses a client-generated entry ID for duplicate-safe retries. The server timestamps entries and calculates today's boundaries in India.

## Evaluation

See docs/DEMO.md for the recording outline. The demo should use real speech and show a correction, a confirmed save, and retrieval after reload. No integration with a government register is implied. Evaluate with a teacher before claiming any time savings.
