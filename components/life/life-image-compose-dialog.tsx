"use client";

import { useEffect, type ReactNode } from "react";
import { ImageParticipantPicker } from "@/components/chat/image-participant-picker";

/**
 * 生活生图的「生成前确认」弹窗：先把这次要发给生图模型的画面描述、出镜角色和完整提示词
 * 摆出来，用户改好再生成。场景图、时间线记录图、观察记录图共用这一个。
 */
export function LifeImageComposeDialog({
  title,
  confirmLabel = "生成",
  prompt,
  onPromptChange,
  participantIds,
  onParticipantIdsChange,
  fullPrompt,
  referenceLabels,
  busy,
  onCancel,
  onConfirm,
  children,
}: {
  title: string;
  confirmLabel?: string;
  /** 可编辑的画面描述。 */
  prompt: string;
  onPromptChange: (value: string) => void;
  /** 勾选的出镜人；用户本人使用保留 ID "__user__"。 */
  participantIds: string[];
  onParticipantIdsChange: (value: string[]) => void;
  /** 实际会发给生图模型的完整提示词（只读预览）。 */
  fullPrompt: string;
  /** 会附带身份参考图的人。 */
  referenceLabels: string[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[130] flex items-center justify-center bg-black/45 p-4" onClick={onCancel}>
      {/* 生活主题里的 bg-white 是半透明的；确认弹窗要挡住后面的内容，用主题同色的不透明底。 */}
      <div className="flex max-h-[88dvh] w-full max-w-lg flex-col rounded-2xl p-4 shadow-xl" style={{ backgroundColor: "rgb(var(--life-surface-rgb, 255 255 255))" }} onClick={event => event.stopPropagation()}>
        {/* 操作按钮放在标题栏：桌宠浮层常驻在屏幕下方，放底部会被挡住。 */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="min-w-0 truncate text-sm font-semibold text-stone-800">{title}</h3>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={onCancel} className="rounded-xl border border-stone-200 bg-white/70 px-3 py-2 text-xs text-stone-600">取消</button>
            <button type="button" disabled={busy || !prompt.trim()} onClick={onConfirm} className="rounded-xl bg-[var(--life-accent)] px-3 py-2 text-xs font-medium text-white disabled:opacity-40">{busy ? "生成中…" : confirmLabel}</button>
          </div>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto">
          <label className="block">
            <span className="text-xs font-medium text-stone-700">画面描述（可以直接改，改完的就是发给生图模型的内容）</span>
            <textarea value={prompt} onChange={event => onPromptChange(event.target.value)} rows={6} placeholder="写这一帧的画面…" className="mt-1 w-full resize-y rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm leading-relaxed" />
          </label>
          <ImageParticipantPicker value={participantIds} onChange={onParticipantIdsChange} busy={busy} compact />
          {children}
          <details className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
            <summary className="cursor-pointer text-xs text-stone-600">查看完整提示词</summary>
            <p className="mt-2 text-[11px] leading-relaxed text-stone-500">{referenceLabels.length ? "会附带身份参考图：" + referenceLabels.join("、") + "。" : "不附带身份参考图，只靠文字描述认人。"}</p>
            <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-stone-500">{fullPrompt}</pre>
          </details>
        </div>
      </div>
    </div>
  );
}
