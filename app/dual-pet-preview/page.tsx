"use client";

import Image from "next/image";

const sets = [
  { name: "套 1 · 奶油衬衫 + 领带", src: "/dual-pet/preview/set1.png", eyes: "/dual-pet/preview/set1-eyes.png" },
  { name: "套 2 · 雾蓝连帽衫", src: "/dual-pet/preview/set2.png", eyes: "/dual-pet/preview/set2-eyes.png" },
];

export default function DualPetPreviewPage() {
  return (
    <main style={{ minHeight: "100vh", background: "#f6ece9", padding: 18, fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ margin: "0 0 4px", fontSize: 17, color: "#66566b" }}>两套上色 + 瞳色测试</h1>
      <p style={{ margin: "0 0 14px", fontSize: 11, color: "#9b889d" }}>保留原线稿；瞳色只替换虹膜，黑色瞳孔和高光不动</p>
      <div style={{ background: "#fbf4ef", borderRadius: 24, padding: 10, boxShadow: "0 4px 16px #0001", marginBottom: 14 }}>
        <div style={{ fontSize: 13, color: "#66566b", marginBottom: 6 }}>四类交叉组合测试</div>
        <Image src="/dual-pet/preview/combos.png" alt="头部/五官/身体交叉组合" width={600} height={820} style={{ display: "block", width: "100%", height: "auto", borderRadius: 16 }} />
      </div>
      <div style={{ display: "grid", gap: 14 }}>
        {sets.map(set => (
          <section key={set.name} style={{ background: "#fbf4ef", borderRadius: 24, padding: 10, boxShadow: "0 4px 16px #0001" }}>
            <div style={{ width: "100%", aspectRatio: "1 / 1", background: "linear-gradient(145deg,#fdf8f2,#efe4e6)", borderRadius: 18, overflow: "hidden" }}>
              <Image src={set.src} alt={set.name} width={1200} height={1200} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
            </div>
            <div style={{ padding: "7px 5px 2px", fontSize: 11, color: "#7c677e" }}>{set.name}</div>
            <div style={{ marginTop: 8, borderRadius: 12, overflow: "hidden", background: "#f6ece9" }}>
              <Image src={set.eyes} alt="瞳色" width={1680} height={250} style={{ display: "block", width: "100%", height: "auto" }} />
            </div>
            <div style={{ padding: "4px 5px 2px", fontSize: 10, color: "#9b889d" }}>原色 / 琥珀 / 海蓝 / 苔绿 / 紫罗兰 / 玫瑰 / 雾灰</div>
          </section>
        ))}
      </div>
    </main>
  );
}
