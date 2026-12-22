// lib/story-generation-runner.ts
// 剧情生成放在模块级跑：离开剧情页（去聊天、音乐工作室）不会中断，
// 切回来时结果已经写进存储。页面只负责发起生成、订阅状态。

import { generateStoryCompletion, type StoryGenerationOptions } from "./story-engine";
import { loadStoryMessages, pushStoryMessage, resolveStoryMemorySettings, type StoryCharacterSettings, type StoryMessage } from "./story-storage";
import { maybeRunSummarization } from "./memory-summarizer";
import { incrementEventCounter } from "./memory-storage";

export type StoryGenerationRequest = {
  sessionId: string;
  characterId: string;
  /** 不给就按会话现读存储；「发送」刚写完用户消息，用这条路径。 */
  history?: StoryMessage[];
  settings?: StoryCharacterSettings;
  foldTags?: string;
  contextExcludedTags?: string;
  floatingChatContext?: string;
  participantIds?: string[];
  storyMemory?: StoryGenerationOptions["storyMemory"];
  /** 成功后要不要写分线摘要 / 触发长期与核心记忆的总结，由分线自己的记忆设置决定。 */
  writeBranchMemory?: boolean;
  writeLongTermMemory?: boolean;
  writeCoreMemory?: boolean;
  memoryCharacters?: Array<{ id: string; name: string }>;
  /** 出错时没有具体报错信息时的兜底文案。 */
  failureFallback?: string;
};

type StoryGenerationRun = {
  runId: string;
  controller: AbortController;
};

const runs = new Map<string, StoryGenerationRun>();
const listeners = new Set<(sessionId: string, running: boolean) => void>();

/** 订阅生成状态；返回取消订阅的函数。 */
export function subscribeStoryGeneration(listener: (sessionId: string, running: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(sessionId: string): void {
  const running = runs.has(sessionId);
  for (const listener of listeners) {
    try { listener(sessionId, running); } catch { /* 订阅方的异常不影响生成 */ }
  }
}

export function isStoryGenerationRunning(sessionId: string): boolean {
  return runs.has(sessionId);
}

export function listRunningStoryGenerations(): string[] {
  return [...runs.keys()];
}

export function cancelStoryGeneration(sessionId: string): boolean {
  const run = runs.get(sessionId);
  if (!run) return false;
  run.controller.abort();
  runs.delete(sessionId);
  notify(sessionId);
  return true;
}

function isAbortLikeError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error) return error.name === "AbortError" || /aborted|abort/i.test(error.message);
  return false;
}

/**
 * 跑一次剧情生成：成功就把角色消息写进存储，失败写一条系统消息。
 * 同一个会话已有任务时，旧任务会被取消（与之前「重新生成」的语义一致）。
 * 返回是否成功；被取消或已被新任务取代时返回 false，且不写任何消息。
 */
export async function runStoryGeneration(request: StoryGenerationRequest): Promise<boolean> {
  const { sessionId } = request;
  runs.get(sessionId)?.controller.abort();
  const run: StoryGenerationRun = {
    runId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    controller: new AbortController(),
  };
  runs.set(sessionId, run);
  notify(sessionId);

  const isCurrent = () => {
    const current = runs.get(sessionId);
    return Boolean(current && current.runId === run.runId && !run.controller.signal.aborted);
  };

  try {
    const result = await generateStoryCompletion(request.characterId, request.history ?? loadStoryMessages(sessionId), {
      sessionFoldTags: request.foldTags,
      sessionContextExcludedTags: request.contextExcludedTags,
      settings: request.settings,
      floatingChatContext: request.floatingChatContext,
      participantIds: request.participantIds,
      storyMemory: request.storyMemory,
      signal: run.controller.signal,
    });
    if (!isCurrent()) return false;
    const memorySettings = resolveStoryMemorySettings({
      memorySettings: request.storyMemory?.memorySettings,
      independentStory: request.storyMemory?.independent,
    });
    // 写入公共短期时间线的分线不再额外保存一套 branchMemorySummary；
    // 只有明确关闭公共时间线写入的分线，才保留单独的未入轴摘要用于分线共享。
    const useStandaloneBranchSummary = request.writeBranchMemory && !memorySettings.writePublicShortTermMemory;
    pushStoryMessage({
      sessionId,
      role: "assistant",
      rawContent: result.rawText,
      renderedContent: result.renderedText,
      storySummary: result.storySummary,
      branchMemorySummary: useStandaloneBranchSummary ? result.storySummary : "",
      regexSignature: result.regexSignature,
      parserVersion: result.parserVersion,
    });
    if (request.writeLongTermMemory || request.writeCoreMemory) {
      // 记忆总结放到后台跑，不挡消息落地。每条消息计两次、每个角色各跑一次，与改版前的节奏保持一致。
      void (async () => {
        for (const character of request.memoryCharacters || []) {
          incrementEventCounter(character.id);
          incrementEventCounter(character.id);
          await maybeRunSummarization(character.id, character.name, {
            writeLongTermMemory: Boolean(request.writeLongTermMemory),
            writeCoreMemory: Boolean(request.writeCoreMemory),
          });
        }
      })().catch((error) => {
        console.warn("[StoryGeneration] Memory counter/summarization failed:", error);
      });
    }
    return true;
  } catch (error) {
    if (!isCurrent() || isAbortLikeError(error)) return false;
    const text = error instanceof Error && error.message
      ? error.message
      : (request.failureFallback || "剧情生成失败，请稍后再试。");
    pushStoryMessage({ sessionId, role: "system", rawContent: text, renderedContent: text });
    return false;
  } finally {
    if (runs.get(sessionId)?.runId === run.runId) runs.delete(sessionId);
    notify(sessionId);
  }
}
