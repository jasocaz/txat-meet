# Txat

**Real-time translation meetings powered by LiveKit**

<p>
  <a href="https://docs.livekit.io/">LiveKit Docs</a>
  •
  <a href="https://livekit.io/cloud">LiveKit Cloud</a>
  •
  <a href="https://blog.livekit.io/">Blog</a>
</p>

<br>

Txat is a real-time translation video conferencing app built on [LiveKit Components](https://github.com/livekit/components-js), [LiveKit Cloud](https://cloud.livekit.io/), and Next.js. It provides automatic transcription and translation during video meetings, enabling seamless communication across language barriers.

## Features

- 🎥 **Video Conferencing** - High-quality video meetings powered by LiveKit
- 🗣️ **Real-time Transcription** - Automatic speech-to-text for all participants  
- 🌍 **Live Translation** - Instant translation between multiple languages
- 👥 **Multi-participant Support** - Per-participant language preferences
- 🔒 **End-to-End Encryption** - Secure meetings with E2EE support

## Tech Stack

- This is a [Next.js](https://nextjs.org/) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).
- App is built with [@livekit/components-react](https://github.com/livekit/components-js/) library.
- LiveKit carries meeting audio. Two meeting-wide caption engines are selectable when starting a meeting:
  - **Soniox + GPT (Default):** Each consenting speaker streams their own microphone once to Soniox (`stt-rt-v6`) over WebSocket, broadcasts live transcripts over LiveKit data channels, and each listener translates into their chosen language via GPT with rolling conversation context.
  - **OpenAI Realtime (Legacy):** Each listener streams consenting speakers' microphone tracks to OpenAI over WebRTC (`gpt-realtime-translate` + `gpt-realtime-whisper`).

## Dev Setup

Steps to get a local dev setup up and running:

1. Run `pnpm install` to install all dependencies.
2. Copy `.env.example` in the project root and rename it to `.env.local`.
3. Update the missing environment variables in the newly created `.env.local` file.
4. Run `pnpm dev` to start the development server and visit [http://localhost:3000](http://localhost:3000) to see the result.
5. Start development 🎉

## Environment Variables

Required environment variables:

- `LIVEKIT_URL` - Your LiveKit server URL
- `LIVEKIT_API_KEY` - LiveKit API key
- `LIVEKIT_API_SECRET` - LiveKit API secret  
- `OPENAI_API_KEY` - Server key for translation (and legacy OpenAI Realtime captions)
- `SONIOX_API_KEY` - Server key for the default Soniox + GPT live caption engine

Enable **Transcribe & Translate** when starting a meeting and pick the caption engine (**Soniox + GPT** by default, or **OpenAI Realtime** as a fallback); the selected engine applies to all participants in that meeting. **Living Glass** is the default meeting interface, with an option to switch to **Classic Grid** before or during the meeting. Pick **Your language (read in)** in the lobby or room—incoming captions and chat translate into your chosen language. When alone, you can preview captions from your own microphone. Muting your microphone or leaving closes its STT session. Optional server settings: `SONIOX_STT_MODEL` (default `stt-rt-v6`), `OPENAI_TRANSLATE_MODEL` (default `gpt-6-luna`), and `OPENAI_CAPTION_TRANSLATE_MODEL` (defaults to `OPENAI_TRANSLATE_MODEL`).
