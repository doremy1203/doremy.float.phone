// lib/music-studio-haimian-sync.ts
// 把海绵音乐账号里的「作品列表」和「草稿箱列表」同步进本机音乐工作室：
// 音频下载到媒体库，歌词从逐句时间轴转成 LRC，封面也一起存下来。
// 同一个作品同时出现在作品/草稿时按 vid / song id 去重；已有本机作品只更新元数据，不重复下载音频。

import { loadCharacters } from "./character-storage";
import {
    downloadHaimianSong,
    fetchHaimianCoverBlob,
    getHaimianDraftDetail,
    listHaimianUserDrafts,
    listHaimianUserSongs,
    lrcFromHaimianUtterances,
    type HaimianRecord,
} from "./music-studio-haimian";
import {
    addStudioWork,
    listStudioWorks,
    saveStudioWorkCover,
    updateStudioWorkMetadata,
    type StudioWork,
} from "./music-studio-library";

export type HaimianSyncResult = {
    total: number;
    added: number;
    updated: number;
    skipped: number;
    failed: number;
    coverFailed: number;
    errors: string[];
};

type SyncItem = {
    sourceId: string;
    sourceVid: string;
    kind: StudioWork["kind"];
    title: string;
    lyrics?: string;
    coverUrls: string[];
    voiceTitle: string;
    createdAt: number;
};

function isRecord(value: unknown): value is HaimianRecord {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseRecord(value: unknown): HaimianRecord | null {
    if (isRecord(value)) return value;
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value) as unknown;
            return isRecord(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }
    return null;
}

function text(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function firstText(...values: unknown[]): string {
    for (const value of values) {
        const found = text(value);
        if (found) return found;
    }
    return "";
}

function normalizeTimestamp(value: unknown): number {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return Date.now();
    // 海绵的 create_time 有时是秒（10 位），有时是毫秒（13 位）。
    return num < 1_000_000_000_000 ? num * 1000 : num;
}

function normalizeForCompare(value: string): string {
    return value.replace(/\s+/g, "").toLowerCase();
}

function collectCoverUrls(item: HaimianRecord, ...extra: unknown[]): string[] {
    const found: string[] = [];
    const push = (value: unknown) => {
        if (typeof value === "string" && /^https:\/\//i.test(value.trim())) found.push(value.trim());
    };
    const coverImage = parseRecord(item.cover_image);
    if (coverImage && Array.isArray(coverImage.urls)) {
        const entries = coverImage.urls.filter(isRecord).sort((a, b) => Number(b.width) - Number(a.width));
        for (const entry of entries) {
            if (Array.isArray(entry.url_list)) entry.url_list.forEach(push);
        }
    }
    push(item.cover_url);
    for (const value of extra) {
        push(value);
        const record = parseRecord(value);
        if (record) push(record.cover_url);
    }
    return Array.from(new Set(found));
}

function detectKind(item: HaimianRecord, generated?: HaimianRecord | null, originParams?: HaimianRecord | null): StudioWork["kind"] {
    const adaptation = parseRecord(item.adaptation_source);
    if (adaptation && Object.keys(adaptation).length > 0) return "cover";
    if (text(item.source_vid) || text(item.source_task_id)) return "cover";
    for (const candidate of [generated, originParams]) {
        if (!candidate) continue;
        if (Array.isArray(candidate.source_items) && candidate.source_items.length > 0) return "cover";
        if (parseRecord(candidate.adaptation_source)) return "cover";
    }
    return "original";
}

function syncItemFromWork(item: HaimianRecord): SyncItem | null {
    const sourceVid = firstText(item.vid, item.custom_vid);
    if (!sourceVid) return null;
    const sourceId = item.id != null ? String(item.id) : "";
    const timed = lrcFromHaimianUtterances(item.utterances);
    const plain = firstText(item.lyrics, item.input_lyrics);
    const title = firstText(item.title) || "未命名作品";
    return {
        sourceId,
        sourceVid,
        kind: detectKind(item),
        title,
        lyrics: timed || plain || undefined,
        coverUrls: collectCoverUrls(item),
        voiceTitle: firstText(item.voice_title, item.timbre),
        createdAt: normalizeTimestamp(item.create_time),
    };
}

function syncItemFromDraft(brief: HaimianRecord, detail: HaimianRecord | null): SyncItem | null {
    if (!detail) return null;
    const briefInfo = parseRecord(brief.draft_brief_info) || {};
    const workflowId = firstText(detail.workflow_id, brief.workflow_id);
    const history = Array.isArray(detail.history_items) ? detail.history_items.filter(isRecord) : [];
    if (!history.length) return null;
    const currentIndex = Number(detail.current_history_item_index);
    const usable = (entry: HaimianRecord) => {
        const status = Number(entry.task_status);
        const vid = firstText(entry.vid, parseRecord(entry.generated_params)?.video_vid);
        return Boolean(vid) && (!Number.isFinite(status) || status === 3 || status === 0);
    };
    const current = Number.isInteger(currentIndex) && currentIndex >= 0 ? history[currentIndex] : undefined;
    const item = (current && usable(current) ? current : undefined)
        || [...history].reverse().find(usable)
        || [...history].reverse().find((entry) => Boolean(firstText(entry.vid, parseRecord(entry.generated_params)?.video_vid)));
    if (!item) return null;
    const generated = parseRecord(item.generated_params);
    const originParams = parseRecord(item.origin_generate_params);
    const originInput = parseRecord(detail.origin_input);
    const originInputParams = parseRecord(originInput?.origin_params);
    const sourceVid = firstText(item.vid, generated?.video_vid);
    if (!sourceVid) return null;
    const sourceId = firstText(item.song_id, brief.id) || workflowId;
    const title = firstText(
        generated?.title,
        originParams?.title,
        detail.origin_title,
        briefInfo.display_name,
    ) || "未命名草稿";
    const timed = lrcFromHaimianUtterances(item.utterances);
    const plain = firstText(
        generated?.lyrics,
        originParams?.lyrics,
        originInputParams?.lyrics,
        detail.origin_input ? parseRecord(detail.origin_input)?.lyrics : undefined,
    );
    return {
        sourceId,
        sourceVid,
        kind: detectKind(item, generated, originParams),
        title,
        lyrics: timed || plain || undefined,
        coverUrls: collectCoverUrls(item, item.cover_url, briefInfo.cover_url, brief.draft_brief_info),
        voiceTitle: firstText(item.voice_title, originParams?.timbre),
        createdAt: normalizeTimestamp(item.create_time ?? brief.create_time ?? detail.create_time),
    };
}

function mergeItems(primary: SyncItem, extra: SyncItem): SyncItem {
    return {
        ...primary,
        title: primary.title || extra.title,
        lyrics: primary.lyrics || extra.lyrics,
        coverUrls: Array.from(new Set([...primary.coverUrls, ...extra.coverUrls])),
        voiceTitle: primary.voiceTitle || extra.voiceTitle,
        kind: primary.kind === "cover" || extra.kind === "cover" ? "cover" : "original",
        sourceId: primary.sourceId || extra.sourceId,
        createdAt: primary.createdAt || extra.createdAt,
    };
}

function resolveCharacter(voiceTitle: string, existing?: StudioWork): { id: string; name: string } {
    if (existing && existing.characterName) return { id: existing.characterId, name: existing.characterName };
    const characters = loadCharacters();
    const wanted = normalizeForCompare(voiceTitle);
    if (wanted) {
        const matched = characters.find((character) => normalizeForCompare(character.name) === wanted);
        if (matched) return { id: matched.id, name: matched.name };
    }
    return { id: "", name: voiceTitle || "海绵音乐" };
}

function findExisting(item: SyncItem, works: StudioWork[]): StudioWork | undefined {
    const stableId = `haimian-${item.sourceVid || item.sourceId}`;
    const titleKey = normalizeForCompare(item.title);
    const voiceKey = normalizeForCompare(item.voiceTitle);
    const lyricsKey = item.lyrics ? normalizeForCompare(item.lyrics) : "";
    return works.find((work) => {
        if (work.id === stableId) return true;
        if (work.source === "haimian" && item.sourceVid && work.sourceVid === item.sourceVid) return true;
        if (work.source === "haimian" && item.sourceId && work.sourceId === item.sourceId) return true;
        if (work.source) return false;
        // 旧版本生成的本地作品没有来源字段：标题+歌词一致，或标题+角色名一致时接上来源，避免重复。
        if (normalizeForCompare(work.title) !== titleKey) return false;
        if (lyricsKey && work.lyrics && normalizeForCompare(work.lyrics) === lyricsKey) return true;
        if (voiceKey && normalizeForCompare(work.characterName) === voiceKey) return true;
        return false;
    });
}

async function attachCover(workId: string, item: SyncItem, cookie: string): Promise<boolean> {
    for (const coverUrl of item.coverUrls) {
        try {
            const blob = await fetchHaimianCoverBlob(cookie, coverUrl);
            if (!blob.size) continue;
            const saved = await saveStudioWorkCover(workId, {
                blob,
                mimeType: blob.type || "image/webp",
                prompt: "海绵音乐同步封面",
                manual: false,
            });
            if (saved) return true;
        } catch {
            // 换下一个候选封面地址
        }
    }
    return false;
}

export async function syncHaimianWorksToStudio(
    cookie: string,
    options: { onProgress?: (message: string) => void } = {},
): Promise<HaimianSyncResult> {
    const report = (message: string) => options.onProgress?.(message);
    const result: HaimianSyncResult = { total: 0, added: 0, updated: 0, skipped: 0, failed: 0, coverFailed: 0, errors: [] };
    if (!cookie.trim()) throw new Error("请先在 创作 → 演唱 → 设置 里填写海绵音乐 Cookie。");

    report("正在读取海绵作品列表…");
    let songs: HaimianRecord[] = [];
    let songListError = "";
    try {
        songs = await listHaimianUserSongs(cookie);
    } catch (error) {
        songListError = error instanceof Error ? error.message : String(error);
        result.errors.push(`作品列表：${songListError}`);
    }

    report("正在读取海绵草稿箱列表…");
    let drafts: HaimianRecord[] = [];
    let draftListError = "";
    try {
        drafts = await listHaimianUserDrafts(cookie);
    } catch (error) {
        draftListError = error instanceof Error ? error.message : String(error);
        result.errors.push(`草稿箱：${draftListError}`);
    }
    if (songListError && draftListError) {
        // 两个列表都失败（通常是 Cookie 失效/网络不可用），直接告诉调用方。
        throw new Error(songListError || draftListError);
    }

    const byKey = new Map<string, SyncItem>();
    const put = (item: SyncItem | null) => {
        if (!item) {
            result.skipped += 1;
            return;
        }
        const key = item.sourceVid || `id:${item.sourceId}`;
        const previous = byKey.get(key);
        byKey.set(key, previous ? mergeItems(previous, item) : item);
    };

    for (const song of songs) put(syncItemFromWork(song));

    let draftCursor = 0;
    for (const brief of drafts) {
        draftCursor += 1;
        const workflowId = firstText(brief.workflow_id);
        if (!workflowId) { result.skipped += 1; continue; }
        report(`正在读取草稿详情 ${draftCursor}/${drafts.length}…`);
        try {
            const detail = await getHaimianDraftDetail(cookie, workflowId);
            put(syncItemFromDraft(brief, detail));
        } catch (error) {
            result.skipped += 1;
            result.errors.push(`草稿 ${workflowId} 读取失败：${error instanceof Error ? error.message : String(error)}`);
        }
    }

    const items = [...byKey.values()];
    result.total = items.length;
    let done = 0;
    for (const item of items) {
        done += 1;
        report(`正在同步 ${done}/${items.length}《${item.title}》…`);
        const works = listStudioWorks();
        const existing = findExisting(item, works);
        const character = resolveCharacter(item.voiceTitle, existing);
        const noteParts = [item.kind === "cover" ? "翻唱" : "原创", "海绵音乐同步"];
        if (item.voiceTitle) noteParts.push(`音色：${item.voiceTitle}`);
        const note = noteParts.join(" · ");

        if (existing) {
            const patch: Parameters<typeof updateStudioWorkMetadata>[1] = {};
            if (existing.title !== item.title) patch.title = item.title;
            if (item.lyrics && existing.lyrics !== item.lyrics) patch.lyrics = item.lyrics;
            if (existing.kind !== item.kind) patch.kind = item.kind;
            if (existing.note !== note) patch.note = note;
            if (existing.source !== "haimian") patch.source = "haimian";
            if (item.sourceId && existing.sourceId !== item.sourceId) patch.sourceId = item.sourceId;
            if (item.sourceVid && existing.sourceVid !== item.sourceVid) patch.sourceVid = item.sourceVid;
            if (!existing.characterName && character.name) {
                patch.characterId = character.id;
                patch.characterName = character.name;
            }
            if (!existing.createdAt && item.createdAt) patch.createdAt = item.createdAt;
            if (Object.keys(patch).length > 0) updateStudioWorkMetadata(existing.id, patch);
            // 用户手动替换过的封面（coverManual）或已有封面都不再被海绵同步覆盖。
            if (!existing.coverRef && !existing.coverManual && item.coverUrls.length > 0) {
                const covered = await attachCover(existing.id, item, cookie);
                if (!covered) result.coverFailed += 1;
            }
            result.updated += 1;
            continue;
        }

        let audio: Blob;
        let url: string;
        try {
            const downloaded = await downloadHaimianSong(cookie, item.sourceVid);
            audio = downloaded.audio;
            url = downloaded.url;
        } catch (error) {
            result.failed += 1;
            result.errors.push(`《${item.title}》音频下载失败：${error instanceof Error ? error.message : String(error)}`);
            continue;
        }

        try {
            const work = await addStudioWork({
                id: `haimian-${item.sourceVid || item.sourceId}`,
                kind: item.kind,
                title: item.title,
                character,
                note,
                audio,
                url,
                lyrics: item.lyrics,
                createdAt: item.createdAt,
                source: "haimian",
                sourceId: item.sourceId || undefined,
                sourceVid: item.sourceVid || undefined,
            });
            if (item.coverUrls.length > 0) {
                const covered = await attachCover(work.id, item, cookie);
                if (!covered) result.coverFailed += 1;
            }
            result.added += 1;
        } catch (error) {
            result.failed += 1;
            result.errors.push(`《${item.title}》保存失败：${error instanceof Error ? error.message : String(error)}`);
        }
    }

    report(`同步完成：新增 ${result.added} 首，更新/已存在 ${result.updated} 首${result.failed ? `，失败 ${result.failed} 首` : ""}`);
    return result;
}
