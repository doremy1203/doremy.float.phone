"use client";

import type { PetAppearance } from "@/lib/dual-pet-avatar";

/** Small mitten-like Q hand; deliberately not a circle. */
function QHand({ x, y, color, flip = false }: { x: number; y: number; color: string; flip?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}>
      <path d="M-2.7 0 C-4 0 -4.8 1.3 -4.5 3 C-4.2 5.1 -2.3 6.4 0 6.4 C2.3 6.4 4.2 5.1 4.5 3 C4.8 1.3 4 -0.2 2.7 0Z" fill={color} />
      <path d="M-3.2 2.2 C-5.2 2 -5.8 3.4 -4.8 4.5 C-4.1 5.2 -3.4 5.2 -2.8 4.7" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M-1.2 2.1 L-1.2 5 M1.2 2.1 L1.2 5" stroke="#7c5964" strokeOpacity=".10" strokeWidth=".55" strokeLinecap="round" />
      <ellipse cx="-1.4" cy="1.7" rx="1.4" ry="1" fill="#fff" opacity=".16" />
    </g>
  );
}

/**
 * 按参考图测量后重排的 1:1 样稿：
 * 头宽 : 头高 ≈ 1.35 : 1；脸只占头宽约 45%、可见脸高约 35%；
 * 眼睛各占头宽约 14%；鼻子省略；身体压到正方形底部 30%。
 */
export function PetAvatarQ({ appearance: a }: { appearance: PetAppearance }) {
  const hair = a.hairColor;
  const skin = a.skinColor;
  const eye = a.eyeColor;
  const dress = a.topColor;
  const accent = a.bottomColor;

  return (
    <svg viewBox="0 0 100 100" overflow="visible" role="img" aria-label="Q版小人样稿" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="50" cy="97" rx="17" ry="2.4" fill="#c7b8c9" opacity=".22" />

      {/* hair silhouette is wider than tall, like the reference, and sits behind the body */}
      <path d="M4 50 C3 20 23 6 50 6 C77 6 97 20 96 50 L95 66 C95 76 92 83 87 88 L80 83 L76 92 L68 86 L61 95 L50 87 L39 95 L32 86 L24 92 L20 83 L13 88 C8 83 5 76 5 66Z" fill={hair} />
      <path d="M12 31 C8 12 15 1 29 10 L41 23 C31 23 23 26 19 34Z" fill={hair} />
      <path d="M88 31 C92 12 85 1 71 10 L59 23 C69 23 77 26 81 34Z" fill={hair} />

      {/* tiny body: short torso, thin arms, small hands, tucked legs */}
      <g>
        <path d="M38 89 L46 89 L45 96 L38 96Z M54 89 L62 89 L62 96 L55 96Z" fill={skin} />
        <path d="M36 95 Q41 92 47 95 L47 98 L34 98Z M53 95 Q59 92 65 95 L67 98 L53 98Z" fill={accent} />
        <path d="M35 70 Q50 66 65 70 L63 86 Q50 90 37 86Z" fill={dress} />
        <path d="M37 84 Q50 88 63 84 L67 92 Q50 97 33 92Z" fill={dress} />
        <path d="M37 84 Q50 88 63 84" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth=".9" />
        <path d="M38 73 Q32 78 29 86" fill="none" stroke={skin} strokeWidth="5.4" strokeLinecap="round" />
        <path d="M62 73 Q68 78 71 86" fill="none" stroke={skin} strokeWidth="5.4" strokeLinecap="round" />
        <path d="M38 70 C33 70 30 74 31 78 C35 79 39 77 40 74Z" fill={dress} />
        <path d="M62 70 C67 70 70 74 69 78 C65 79 61 77 60 74Z" fill={dress} />
        <QHand x={27.6} y={86} color={skin} />
        <QHand x={72.4} y={86} color={skin} flip />
        <path d="M45 69 L55 69 L50 74Z" fill="#f8f1e9" />
        <g>
          <path d="M50 73 C44 68 38 70 39 76 C40 81 46 79 50 75Z" fill="#dca6bb" />
          <path d="M50 73 C56 68 62 70 61 76 C60 81 54 79 50 75Z" fill="#dca6bb" />
          <circle cx="50" cy="74.5" r="2" fill="#c88ca5" />
          <path d="M50 76 C48 81 46 84 44 86 M50 76 C52 81 54 84 56 86" fill="none" stroke="#dca6bb" strokeWidth="1.3" strokeLinecap="round" />
        </g>
      </g>

      {/* small heart-shaped lower face; the bangs cover the top and sides */}
      <path d="M36 34 C41 32 45 32 50 32 C55 32 59 32 64 34 C69 39 72 46 72 54 C72 64 63 74 50 77 C37 74 28 64 28 54 C28 46 31 39 36 34Z" fill={skin} />

      {/* solid bang mass closes the forehead gaps; individual locks add the silhouette */}
      <path d="M27 44 C26 24 36 10 50 10 C64 10 74 24 73 44 C70 49 67 53 64 55 C61 51 57 48 54 46 C52 50 51 52 50 54 C49 52 48 50 46 46 C43 48 40 51 37 55 C34 53 31 50 28 45Z" fill={hair} />
      <path d="M5 50 C4 20 22 5 48 5 C36 16 30 31 30 45 C25 39 16 42 8 54Z" fill={hair} />
      <path d="M95 50 C96 20 78 5 52 5 C64 16 70 31 70 45 C75 39 84 42 92 54Z" fill={hair} />
      <path d="M41 5 C46 18 49 34 49 48 L50 54 L51 48 C51 34 54 18 59 5Z" fill={hair} />
      <path d="M7 49 C4 62 5 74 10 84 L17 80 C14 71 14 58 19 51Z" fill={hair} />
      <path d="M93 49 C96 62 95 74 90 84 L83 80 C86 71 86 58 81 51Z" fill={hair} />
      <path d="M27 49 C25 59 26 69 30 76 L24 78 C20 67 21 55 25 48Z" fill={hair} />
      <path d="M73 49 C75 59 74 69 70 76 L76 78 C80 67 79 55 75 48Z" fill={hair} />

      {/* cat ears sit on top of the bangs */}
      <g>
        <path d="M10 30 C6 10 14 0 28 9 L40 23 C30 23 21 26 17 34Z" fill={hair} />
        <path d="M10 30 C6 10 14 0 28 9 L40 23 C30 23 21 26 17 34Z" fill="#000" opacity=".09" />
        <path d="M90 30 C94 10 86 0 72 9 L60 23 C70 23 79 26 83 34Z" fill={hair} />
        <path d="M90 30 C94 10 86 0 72 9 L60 23 C70 23 79 26 83 34Z" fill="#000" opacity=".09" />
        <path d="M18 22 C15 13 18 8 24 14 L31 21 C26 21 22 21 18 22Z" fill="#eee4ec" opacity=".55" />
        <path d="M82 22 C85 13 82 8 76 14 L69 21 C74 21 78 21 82 22Z" fill="#eee4ec" opacity=".55" />
      </g>

      {/* no eyebrows, no nose; dark dot eyes with tiny cross highlights */}
      <ellipse cx="36" cy="58" rx="6.3" ry="7.6" fill={eye} />
      <ellipse cx="64" cy="58" rx="6.3" ry="7.6" fill={eye} />
      <path d="M33.2 54.5 l1.1 2.6 2.6 1.1 -2.6 1.1 -1.1 2.6 -1.1 -2.6 -2.6 -1.1 2.6 -1.1Z" fill="#eef3ff" />
      <path d="M61.2 54.5 l1.1 2.6 2.6 1.1 -2.6 1.1 -1.1 2.6 -1.1 -2.6 -2.6 -1.1 2.6 -1.1Z" fill="#eef3ff" />
      <circle cx="38.4" cy="61.6" r=".9" fill="#eef3ff" opacity=".9" />
      <circle cx="66.4" cy="61.6" r=".9" fill="#eef3ff" opacity=".9" />
      <ellipse cx="24.5" cy="66" rx="4.6" ry="1.9" fill="#efb6c4" opacity=".42" />
      <ellipse cx="75.5" cy="66" rx="4.6" ry="1.9" fill="#efb6c4" opacity=".42" />
      <ellipse cx="50" cy="70.5" rx="1.8" ry="1.15" fill="#c98da0" />

      {/* cherry + cream, scaled down so everything stays inside 100×100 */}
      <g>
        <path d="M37 9 C38 5 43 4 45 7 C47 4 53 4 55 7 C59 4 64 7 63 10 C61 13 57 12 55 11 C52 13 48 13 45 10 C41 13 37 12 37 9Z" fill="#fbf7f1" />
        <circle cx="50" cy="4.8" r="3.4" fill="#b06b87" />
        <path d="M50 1.8 C51 0.9 53 0.5 55 0.3" fill="none" stroke="#7c5a4d" strokeWidth="1.1" strokeLinecap="round" />
      </g>

      <path d="M18 32 C24 19 34 12 45 10" fill="none" stroke="#fff" strokeOpacity=".10" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
