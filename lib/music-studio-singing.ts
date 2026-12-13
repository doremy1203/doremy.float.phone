export type SingingConfig = {
  apiKey: string;
  finetuneId: string;
  modelId: "music_v2_5" | "music_v2" | "music_v1";
  lengthMs: number;
};

export async function generateSungSong(input: {
  config: SingingConfig;
  title: string;
  lyrics: string;
  characterName: string;
  characterPersona: string;
  stylePrompt: string;
  signal?: AbortSignal;
}): Promise<Blob> {
  const { config } = input;
  if (!config.apiKey.trim()) throw new Error("请先填写 ElevenLabs API Key。");
  if (!input.lyrics.trim()) throw new Error("先准备歌词，角色才能演唱。");
  const prompt = [
    `An original vocal song performed as a personal gift from the fictional character ${input.characterName}.`,
    input.characterPersona ? `Character personality and emotional identity: ${input.characterPersona.slice(0, 900)}.` : "",
    input.stylePrompt.trim() || "Warm intimate pop, expressive natural lead vocal, memorable melodic hook, polished full-band arrangement.",
    `Song title: ${input.title || "Untitled"}.`,
    "Sing the supplied lyrics in the original language. Keep the words and section order intact. Include a clear lead vocal; do not make this instrumental."
  ].filter(Boolean).join(" ");
  if (prompt.length > 4000) throw new Error("演唱风格描述太长，请缩短后重试。");
  const response = await fetch("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "xi-api-key": config.apiKey.trim(),
    },
    body: JSON.stringify({
      prompt: `${prompt}\n\nLyrics:\n${input.lyrics.slice(0, 3500)}`,
      music_length_ms: Math.max(3000, Math.min(600000, Math.round(config.lengthMs))),
      model_id: config.modelId,
      force_instrumental: false,
      ...(config.finetuneId.trim() ? { finetune_id: config.finetuneId.trim() } : {}),
    }),
    signal: input.signal,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`歌声生成失败（HTTP ${response.status}）：${detail.slice(0, 260) || "请检查 API Key、额度和服务可用性。"}`);
  }
  const blob = await response.blob();
  if (!blob.size || !blob.type.includes("audio") && blob.size < 2048) {
    throw new Error("服务没有返回有效音频，请检查账号额度或稍后重试。");
  }
  return blob.type.includes("audio") ? blob : new Blob([blob], { type: "audio/mpeg" });
}
