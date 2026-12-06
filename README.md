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
- Browser microphone audio streams to OpenAI Realtime for transcription. The server translates finalized captions with GPT-6 Luna by default, and LiveKit distributes captions to the room.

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
- `OPENAI_API_KEY` - Server key for transcription and translation

Browser captions default to `NEXT_PUBLIC_CAPTIONS_MODE=client` and `NEXT_PUBLIC_CAPTIONS_SRC=fork`. The optional server setting `OPENAI_TRANSLATE_MODEL` selects the text translation model for both captions and chat.
