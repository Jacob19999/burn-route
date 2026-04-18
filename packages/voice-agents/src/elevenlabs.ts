// ElevenLabs TTS client — per Triaggent.md L560: "Integrate ElevenLabs TTS —
// generate audio, store in S3 with SSE-KMS".
//
// Endpoint: POST /v1/text-to-speech/{voice_id} returns MP3 bytes by default.

const ELEVENLABS_BASE = "https://api.elevenlabs.io/v1";
const DEFAULT_MODEL = "eleven_turbo_v2_5";  // low latency, high quality

export interface SynthesizeInput {
  text: string;
  voiceId?: string;
  modelId?: string;
}

export async function synthesizeToMp3(input: SynthesizeInput): Promise<Uint8Array> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  const voiceId = input.voiceId ?? process.env.ELEVENLABS_VOICE_ID;
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY not set");
  if (!voiceId) throw new Error("ELEVENLABS_VOICE_ID not set");

  const res = await fetch(`${ELEVENLABS_BASE}/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "content-type": "application/json",
      accept: "audio/mpeg",
    },
    body: JSON.stringify({
      text: input.text,
      model_id: input.modelId ?? DEFAULT_MODEL,
      voice_settings: { stability: 0.55, similarity_boost: 0.75, style: 0.15, use_speaker_boost: true },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`elevenlabs tts ${res.status}: ${err}`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}
