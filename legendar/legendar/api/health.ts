import { groqKey, json, STT_MODEL, VISION_MODEL } from './_lib/groq.js';

/** Diz ao site se os motores na nuvem (grátis) estão configurados. */
export function GET(): Response {
  const ok = groqKey() !== null;
  return json({ cloud: ok, sttModel: ok ? STT_MODEL : null, visionModel: ok ? VISION_MODEL : null });
}
