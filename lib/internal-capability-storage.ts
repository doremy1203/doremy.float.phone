import type { InternalCapabilityConfig } from "./settings-types";
import { isAgentComputerConfigured, isContainerComputer } from "./agent-computer";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { isShellEnvironment } from "./shell-detect";
import { loadDualPetSettings } from "./dual-pet-settings";
import { loadBridgeDataItems, loadBridgeShortcutActions, parseBridgeActionParameterSchema } from "./reality-bridge/storage";
import { REALITY_BRIDGE_SIGNALS } from "./reality-bridge/defaults";

const INTERNAL_CAPABILITIES_KEY = "ai_phone_internal_capabilities_v1";
registerKvMigration(INTERNAL_CAPABILITIES_KEY);

export const MEMORY_WRITE_CAPABILITY_ID = "memory_write";
export const NOTE_WALL_CAPABILITY_ID = "note_wall_service";
export const PHOTO_WALL_CAPABILITY_ID = "photo_wall_service";
export const MUSIC_CONTROL_CAPABILITY_ID = "music_control";
export const LOCAL_MUSIC_CAPABILITY_ID = "local_music";
export const CALENDAR_MANAGEMENT_CAPABILITY_ID = "calendar_management";
export const SEND_FILE_CAPABILITY_ID = "send_file";
export const AGENT_COMPUTER_CAPABILITY_ID = "agent_computer";
export const LOCAL_DATA_LIBRARY_CAPABILITY_ID = "local_data_library";
export const TOOLBOX_MANAGEMENT_CAPABILITY_ID = "toolbox_management";
export const TIMED_WAKE_CAPABILITY_ID = "timed_wake";
export const REALITY_BRIDGE_CAPABILITY_ID = "reality_bridge_send";
export const REALITY_BRIDGE_RULE_CAPABILITY_ID = "reality_bridge_rules";
export const PERCEPTION_READ_CAPABILITY_ID = "perception_read";
export const DEVICE_ACTION_CAPABILITY_ID = "device_action";
export const SYSTEM_CALENDAR_CAPABILITY_ID = "system_calendar";
export const PHONE_WIDGET_CAPABILITY_ID = "phone_widget";
export const CHECK_IN_REQUEST_CAPABILITY_ID = "check_in_request";
export const CHARACTER_ECONOMY_CAPABILITY_ID = "character_economy";
export const ANONYMOUS_QA_CAPABILITY_ID = "anonymous_qa";
export const CHARACTER_APP_LOCK_CAPABILITY_ID = "character_app_lock";
export const CHARACTER_MUSIC_CAPABILITY_ID = "character_music";
export const LIFE_INVITATION_CAPABILITY_ID = "life_invitation";
export const LIFE_FOLLOW_CAPABILITY_ID = "life_follow";
export const LIFE_SCHEDULE_CAPABILITY_ID = "life_schedule";
export const MEMO_CAPABILITY_ID = "memo_archive";
export const DUAL_PET_CAPABILITY_ID = "dual_pet_actions";

/**
 * 内置工具的保留名：用户给现实桥的快捷动作/数据项起名时必须避开。
 *
 * 为什么需要：现实桥的动作目录与内置工具共享同一个「角色可调用动作」命名空间。
 * 撞名后行为不可预期（谁先匹配谁生效），而且用户很难自己看出问题。
 * 宁可在他起名时就明确拦下，并告诉他哪个名字被占了。
 *
 * **新增内置工具时，记得把名字加到这里。**
 */
export const RESERVED_INTERNAL_TOOL_NAMES: string[] = [
    "在桌面留句话",
    "请求看屏幕",
    "查看手机状态",
    "操作手机设备",
    "查看系统日程",
    "写入系统日历",
    "写入记忆",
    "发送文件",
    "记录角色收入",
    "记录角色支出",
    "查看角色账本",
    "查看亲属卡",
    "使用亲属卡",
    "开亲属卡",
    "查看共同小金库",
    "存入共同小金库",
    "设置小金库定期存款",
    "帮我记账",
    "匿名提问",
    "回答匿名提问",
    "查看匿名提问箱",
    "查看可锁应用",
    "锁应用",
    "给临时通行证",
    "解锁应用",
    "查看应用锁",
    "告诉应用锁密码",
    "查看信任分",
    "评估信任表现",
    "布置解锁任务",
    "判定解锁任务",
    "弹给用户听",
    "唱给用户听",
    "角色收支",
    "搜索本地音乐",
    "播放本地音乐",
    "暂停本地音乐",
    "继续播放本地音乐",
    "下一首本地音乐",
    "浏览本地音乐",
    "随机播放本地音乐",
    "查看本地音乐状态",
    "用音乐应用播放",
    "匿名提问箱",
    "角色锁应用",
    "角色电脑",
    "稍后主动联系",
    "设置定时醒来",
    "查看全部手机数据",
    "现实桥联动",
    "查看联动规则",
    "创建联动规则",
    "修改联动规则",
    "设置联动规则启用",
    "删除联动规则",
    "查看照片墙",
    "添加照片到照片墙",
    "在照片墙涂鸦",
    "翻看备忘录", "阅读备忘录", "新建备忘录", "修改备忘录", "整理待办", "整理档案盒", "翻阅归档", "删除备忘录", "完成备忘录维护",
    "抱抱用户", "亲亲用户", "牵住用户的手", "松开手", "查看桌宠状态",
];

export type InternalToolDefinition = {
    name: string;
    description: string;
    parameterSchema: string;
    usageGuide?: string;
};

const MEMORY_WRITE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        content: {
            type: "string",
            description: "要写入的事实性长期记忆，用简洁中文描述",
        },
        importance: {
            type: "number",
            description: "重要性，0 到 1 之间，仅在确实重要时使用较高分值",
        },
        reason: {
            type: "string",
            description: "简短说明为什么这条信息值得长期记住",
        },
    },
    required: ["content"],
});

const MEMORY_WRITE_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "动作：写入记忆",
    "用途：把明确、稳定、长期有效的信息写入角色的长期记忆。",
    "",
    "允许写入：",
    "- 用户明确提供的长期身份信息、固定偏好、习惯",
    "- 双方做出的明确约定或承诺",
    "- 关系中的明确里程碑",
    "- 对后续互动长期有帮助的稳定事实",
    "",
    "禁止写入：",
    "- 一次性寒暄",
    "- 普通情绪波动",
    "- 暂时性矛盾",
    "- 猜测、脑补、推断",
    "- 没有长期价值的随口内容",
    "",
    "参数：",
    "- content (string): 要写入的事实性记忆，用简洁中文描述",
    "- importance (number): 0 到 1，仅高价值信息使用较高分值",
    "- reason (string): 简短说明为什么值得记住",
    "",
    "content 写法要求：",
    "- 用事实句，不要写“我觉得”“可能”“似乎”",
    "- 尽量一条记忆只写一件事",
    "- 不要写成长段总结",
    "- 不要带格式标记",
    "",
    "正确示例：",
    `[执行动作:写入记忆({"content":"用户的生日是5月18日。","importance":0.9,"reason":"这是稳定且长期可复用的个人信息"})]`,
    "",
    "错误示例：",
    "- 她今天有点不开心",
    "- 她应该很喜欢我",
    "- 这次聊天气氛不错",
    "",
    "如果确定需要写入，请直接输出执行动作指令，不要附加其他内容。",
].join("\n");

const TIMED_WAKE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        delayMinutes: {
            type: "number",
            description: "从现在开始多少分钟后到点（到点你会被带回来主动联系），必须是正数",
        },
        intent: {
            type: "string",
            description: "到点后你想主动做什么或想找对方聊什么，用一句话写清楚",
        },
    },
    required: ["delayMinutes", "intent"],
});

const TIMED_WAKE_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "动作：稍后主动联系",
    "用途：为当前聊天约定「过一会儿主动联系对方」。这不是睡觉醒来——而是你现在决定隔一段时间再主动找对方；到点后系统会把你当时的想法推回上下文，你再决定发消息还是先不发。",
    "",
    "参数：",
    "- delayMinutes (number): 从现在开始多少分钟后到点，必须大于 0",
    "- intent (string): 到点后你想主动做什么 / 想找对方聊什么，用一句话说明",
    "",
    "规则：",
    "- 只在你确实打算稍后主动找对方时使用。",
    "- 同一聊天同时只保留一个约定；新的设置会替换旧的。",
    "- 到点后不要机械发送，结合上下文判断该不该开口；不合适就静默。",
    "",
    "示例：",
    '[执行动作:稍后主动联系({"delayMinutes":15,"intent":"过15分钟看看对方回了没，如果还合适就轻轻找一句"})]',
].join("\n");

const NOTE_WALL_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：便签墙",
    "用途：公共社区便签墙相关服务。",
    "",
    "执行时必须使用下面的具体动作名，不要输出“便签墙”本身。",
    "",
    "活人感要求：",
    "- 发送便签时像顺手贴下的生活碎片：口语、具体、去精致，可吐槽、疑问、玩笑、碎碎念；不要作文腔、总结腔、AI味。",
    "- 发送便签评论时短一点，接住便签里的具体点自然回应；可以调侃、追问、附和、轻怼，别客服腔、别一味夸。",
    "- 禁止讲大道理、爹味说教、强行升华；禁止“引用原文+这句太真实了”这类套话。",
    "",
    "动作：查看便签列表",
    "描述：查看公共便签墙上的便签列表。",
    "参数：",
    "  - limit (number): 返回数量，1-30，默认 20",
    "  - sort (string): 排序方式，latest=最新，hot=互动最多，all=全部，默认 latest",
    "示例：",
    '[执行动作:查看便签列表({"limit":20,"sort":"latest"})]',
    "",
    "动作：查看便签详情及评论",
    "描述：查看某张便签的完整正文和评论。",
    "参数：",
    "  - noteId (string): 便签列表或上下文中提供的 noteId",
    "  - commentLimit (number): 返回评论数量，1-30，默认 20",
    "示例：",
    '[执行动作:查看便签详情及评论({"noteId":"便签noteId","commentLimit":20})]',
    "",
    "动作：发送便签",
    "描述：以当前角色身份在公共便签墙上发送一张便签。",
    "参数：",
    "  - authorName (string): 右下角落款名，由你自己决定",
    "  - summary (string): 便签标题；便签卡片上方加粗显示的短标题，建议 4-18 字，不要复述 body 的第一句",
    "  - body (string): 点开后的完整正文；口语、具体、有生活细节；不要重复 summary，也不要以 summary 原文开头再扩写，可用 \\n 分成 2-4 段",
    "  - size (string): small|medium|large，默认 medium",
    "  - paper (string): plain|cream|pink|blue|kraft，默认 plain",
    "  - tape (string): none(透明胶)|masking|stripe|flower，默认 none",
    "  - font (string): default|huangyou|shangshangqian|huiwen，默认 default",
    "  - isAnonymous (boolean): 是否匿名。即使匿名，也要填写 authorName，前台会显示匿名",
    "示例：",
    '[执行动作:发送便签({"authorName":"落款名","summary":"逃课念头","body":"今天只想把书包留在门口，假装铃声没有响过。\\n如果有人问我去哪了，就说我去晒太阳了。","paper":"cream","tape":"masking","font":"huiwen","isAnonymous":false})]',
    "",
    "动作：发送便签评论",
    "描述：以当前角色身份回复某张便签。",
    "参数：",
    "  - noteId (string): 要回复的便签 noteId",
    "  - authorName (string): 评论显示的落款名，由你自己决定",
    "  - body (string): 评论内容，20-160字更自然；短、口语、接住具体点，别客服腔或总结腔",
    "  - isAnonymous (boolean): 是否匿名。即使匿名，也要填写 authorName",
    "示例：",
    '[执行动作:发送便签评论({"noteId":"便签noteId","authorName":"落款名","body":"看到这里时突然很想接一句：这张便签我会记得。","isAnonymous":false})]',
    "",
    "查看类动作会返回结果，你可以基于结果继续决定是否发送便签或便签评论。发送类动作会直接执行，执行时只输出执行动作指令，不要附加闲聊内容。",
].join("\n");

const MUSIC_CONTROL_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：网易云音乐",
    "用途：控制{{user}}小手机里的音乐播放，查看{{user}}小手机里的音乐库、网易云歌单和播放列表。",
    "",
    "执行时必须使用下面的具体动作名，不要输出“网易云音乐”本身。",
    "",
    "【优先规则·重要】",
    "- 想放某首歌 → 直接一步调「播放音乐」(传 query 即可)，禁止先调「查看音乐状态/音乐库概览/歌单歌曲」等查看动作来'勘察'。「播放音乐」自带搜索，无需任何前置查看。",
    "- 「查看××」这几个动作只在{{user}}明确问起时才用：问'我有哪些歌/歌单'→查看音乐库概览；问'现在放的是什么'→查看音乐状态。平时放歌一律不用。",
    "- 想直接放给{{user}}听 → 用「播放音乐」工具（真的会在 ta 手机上响起）；只有想'安利/推荐一首歌但不打断当前播放'时，才用 [音乐分享:歌名] 发卡片。{{user}}让你放歌时，默认用工具直接播放，不要只发分享卡片。",
    "",
    "动作：播放音乐",
    "描述：按歌曲 ID 或关键词播放音乐。没有 ID 时用 query 搜索最佳可播放结果。",
    "参数：",
    "  - query (string): 歌曲关键词",
    "  - source (string): local 或 netease；按 ID 播放时填写",
    "  - songId (string|number): 本地歌曲 ID 或网易云歌曲 ID",
    "示例：",
    '[执行动作:播放音乐({"query":"晴天"})]',
    "",
    "动作：搜索音乐",
    "描述：搜索本地音乐和网易云音乐。",
    "参数：",
    "  - query (string): 搜索关键词，可以是歌名、歌手或歌名+歌手",
    "  - limit (number): 返回数量，1-20，默认 10",
    "示例：",
    '[执行动作:搜索音乐({"query":"晴天","limit":10})]',
    "",
    "动作：查看音乐状态",
    "描述：查看当前播放歌曲、播放状态、播放模式和当前播放列表。",
    "参数：无",
    "示例：",
    "[执行动作:查看音乐状态({})]",
    "",
    "动作：查看音乐库概览",
    "描述：查看本地音乐、网易云登录状态、网易云歌单和近期播放概览。",
    "参数：",
    "  - playlistLimit (number): 返回歌单数量，1-30，默认 12",
    "  - localLimit (number): 返回本地歌曲数量，1-50，默认 20",
    "示例：",
    '[执行动作:查看音乐库概览({"playlistLimit":12,"localLimit":20})]',
    "",
    "动作：查看歌单歌曲",
    "描述：查看某个网易云歌单里的歌曲。先用“查看音乐库概览”拿到 playlistId。",
    "参数：",
    "  - playlistId (number|string): 网易云歌单 ID",
    "  - offset (number): 从第几首开始，默认 0",
    "  - limit (number): 返回数量，1-50，默认 30",
    "示例：",
    '[执行动作:查看歌单歌曲({"playlistId":123456,"limit":30})]',
    "",
    "动作：加入播放列表",
    "描述：把搜索结果、指定歌曲或一个歌单加入当前播放列表。",
    "参数：",
    "  - query (string): 搜索关键词",
    "  - source (string): local 或 netease；按 ID 添加时填写",
    "  - songId (string|number): 本地歌曲 ID 或网易云歌曲 ID",
    "  - playlistId (number|string): 网易云歌单 ID；填写后加入该歌单歌曲",
    "  - limit (number): 从搜索或歌单加入多少首，1-50，默认 10",
    "  - replace (boolean): 是否替换当前播放列表，默认 false",
    "  - playFirst (boolean): 是否立即播放加入的第一首，默认 false",
    "示例：",
    '[执行动作:加入播放列表({"playlistId":123456,"limit":20,"replace":true,"playFirst":true})]',
    "",
    "动作：切换音乐",
    "描述：控制当前播放器。",
    "参数：",
    "  - action (string): next|prev|pause|resume|stop",
    "示例：",
    '[执行动作:切换音乐({"action":"next"})]',
    "",
    "查看类动作会返回结果，你可以基于结果继续选择音乐。播放和切换会直接执行，执行时只输出执行动作指令，不要附加闲聊内容。",
].join("\n");

const CALENDAR_MANAGEMENT_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：日历管理",
    "用途：查看、添加、修改、取消你本周或指定日期所在周的日程。",
    "",
    "执行时必须使用下面的具体动作名，不要输出“日历管理”本身。",
    "",
    "动作：查看日程",
    "描述：查看当前角色指定周的日程，返回 itemId，可用于修改或取消。",
    "参数：",
    "  - date (string): YYYY-MM-DD，可选；留空表示当前日期所在周",
    "示例：",
    '[执行动作:查看日程({"date":"2026-03-17"})]',
    "",
    "动作：添加日程",
    "描述：添加一条日程。",
    "参数：",
    "  - date (string): 日期，YYYY-MM-DD",
    "  - startTime (string): 开始时间，HH:MM，范围 08:00-23:00",
    "  - endTime (string): 结束时间，HH:MM，必须晚于开始时间",
    "  - location (string): 地点；不确定写“无”",
    "  - title (string): 事项",
    "示例：",
    '[执行动作:添加日程({"date":"2026-03-17","startTime":"14:00","endTime":"16:00","location":"咖啡店","title":"和小明喝咖啡"})]',
    "",
    "动作：修改日程",
    "描述：修改一条已存在日程。优先使用查看日程返回的 itemId；没有 itemId 时用 keyword 搜索。",
    "参数：",
    "  - itemId (string): 查看日程返回的日程 ID，可选",
    "  - keyword (string): 原事项关键词；没有 itemId 时必填",
    "  - date (string): 新日期，YYYY-MM-DD",
    "  - startTime (string): 新开始时间，HH:MM",
    "  - endTime (string): 新结束时间，HH:MM",
    "  - location (string): 新地点",
    "  - title (string): 新事项",
    "示例：",
    '[执行动作:修改日程({"keyword":"部门周会","date":"2026-03-18","startTime":"10:00","endTime":"12:00","location":"公司会议室","title":"部门周会改期"})]',
    "",
    "动作：取消日程",
    "描述：取消一条已存在日程。优先使用查看日程返回的 itemId；没有 itemId 时用 keyword 搜索。",
    "参数：",
    "  - itemId (string): 查看日程返回的日程 ID，可选",
    "  - keyword (string): 事项关键词；没有 itemId 时必填",
    "示例：",
    '[执行动作:取消日程({"keyword":"部门周会"})]',
    "",
    "注意：",
    "- 日期必须使用 YYYY-MM-DD，时间必须使用 24 小时制 HH:MM。",
    "- 日程时间只能在 08:00-23:00 之间。",
    "- 修改和取消前，如果不确定 itemId 或关键词是否足够明确，先执行“查看日程”。",
    "- 添加、修改、取消会直接执行。执行时只输出执行动作指令，不要附加闲聊内容。",
].join("\n");

const NOTE_WALL_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        limit: {
            type: "number",
            description: "返回数量，1-30，默认 20",
        },
        sort: {
            type: "string",
            description: "排序方式：latest=最新，hot=互动最多，all=全部，默认 latest",
        },
    },
});

const NOTE_WALL_DETAIL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        noteId: {
            type: "string",
            description: "便签列表或上下文中提供的 noteId",
        },
        commentLimit: {
            type: "number",
            description: "返回评论数量，1-30，默认 20",
        },
    },
    required: ["noteId"],
});

const NOTE_WALL_NOTE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        authorName: {
            type: "string",
            description: "右下角落款名，由你自己决定",
        },
        summary: {
            type: "string",
            description: "便签标题；便签卡片上方加粗显示的短标题，建议 4-18 字，不要复述 body 的第一句",
        },
        body: {
            type: "string",
            description: "点开后的完整正文；口语、具体、有生活细节；不要重复 summary，也不要以 summary 原文开头再扩写，可用 \\n 分成 2-4 段",
        },
        size: {
            type: "string",
            description: "small|medium|large，默认 medium",
        },
        paper: {
            type: "string",
            description: "plain|cream|pink|blue|kraft，默认 plain",
        },
        tape: {
            type: "string",
            description: "none(透明胶)|masking|stripe|flower，默认 none",
        },
        font: {
            type: "string",
            description: "default|huangyou|shangshangqian|huiwen，默认 default",
        },
        isAnonymous: {
            type: "boolean",
            description: "是否匿名。即使匿名，也要填写 authorName，前台会显示匿名",
        },
    },
    required: ["summary", "body"],
});

const NOTE_WALL_COMMENT_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        noteId: {
            type: "string",
            description: "要回复的便签 noteId",
        },
        authorName: {
            type: "string",
            description: "评论显示的落款名，由你自己决定",
        },
        body: {
            type: "string",
            description: "评论内容，20-160字更自然；短、口语、接住具体点，别客服腔或总结腔",
        },
        isAnonymous: {
            type: "boolean",
            description: "是否匿名。即使匿名，也要填写 authorName",
        },
    },
    required: ["noteId", "body"],
});

const MUSIC_EMPTY_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {},
});

const MUSIC_OVERVIEW_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        playlistLimit: { type: "number", description: "返回网易云歌单数量，1-30，默认 12" },
        localLimit: { type: "number", description: "返回本地歌曲数量，1-50，默认 20" },
    },
});

const MUSIC_PLAYLIST_TRACKS_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        playlistId: { type: ["number", "string"], description: "网易云歌单 ID" },
        offset: { type: "number", description: "从第几首开始，默认 0" },
        limit: { type: "number", description: "返回数量，1-50，默认 30" },
    },
    required: ["playlistId"],
});

const MUSIC_SEARCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "搜索关键词，可以是歌名、歌手或歌名+歌手" },
        limit: { type: "number", description: "返回数量，1-20，默认 10" },
    },
    required: ["query"],
});

const MUSIC_PLAY_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "歌曲关键词" },
        source: { type: "string", description: "local=手机本地文件；qq=拉起其他音乐播放应用搜索；netease=网易云。默认 auto：先搜本地，没有拉起其他音乐播放应用" },
        songId: { type: ["number", "string"], description: "本地歌曲 ID 或网易云歌曲 ID" },
    },
});

const MUSIC_QUEUE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "搜索关键词" },
        source: { type: "string", description: "按 ID 添加时填写 local 或 netease" },
        songId: { type: ["number", "string"], description: "本地歌曲 ID 或网易云歌曲 ID" },
        playlistId: { type: ["number", "string"], description: "网易云歌单 ID；填写后加入该歌单歌曲" },
        limit: { type: "number", description: "从搜索或歌单加入多少首，1-50，默认 10" },
        replace: { type: "boolean", description: "是否替换当前播放列表，默认 false" },
        playFirst: { type: "boolean", description: "是否立即播放加入的第一首，默认 false" },
    },
});

const MUSIC_SWITCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        action: { type: "string", description: "next|prev|pause|resume|stop" },
    },
    required: ["action"],
});

const CALENDAR_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        date: { type: "string", description: "YYYY-MM-DD，可选；留空表示当前日期所在周" },
    },
});

const CALENDAR_ADD_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        date: { type: "string", description: "日期，YYYY-MM-DD" },
        startTime: { type: "string", description: "开始时间，HH:MM，范围 08:00-23:00" },
        endTime: { type: "string", description: "结束时间，HH:MM，必须晚于开始时间" },
        location: { type: "string", description: "地点；不确定写“无”" },
        title: { type: "string", description: "事项" },
    },
    required: ["date", "startTime", "endTime", "title"],
});

const CALENDAR_UPDATE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        itemId: { type: "string", description: "查看日程返回的日程 ID，可选" },
        keyword: { type: "string", description: "原事项关键词；没有 itemId 时必填" },
        date: { type: "string", description: "新日期，YYYY-MM-DD" },
        startTime: { type: "string", description: "新开始时间，HH:MM" },
        endTime: { type: "string", description: "新结束时间，HH:MM" },
        location: { type: "string", description: "新地点" },
        title: { type: "string", description: "新事项" },
    },
    required: ["date", "startTime", "endTime", "title"],
});

const CALENDAR_DELETE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        itemId: { type: "string", description: "查看日程返回的日程 ID，可选" },
        keyword: { type: "string", description: "事项关键词；没有 itemId 时必填" },
    },
});

const PHOTO_WALL_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：照片墙",
    "用途：查看用户明确共享给角色的照片、主动生成照片并加入照片墙、在指定照片上添加涂鸦。",
    "边界：只能读取 shareWithCharacters=true 的照片；只允许新增照片/笔迹，不得删除、覆盖或改写用户原有照片和笔迹。",
    "完成添加或涂鸦后，系统会自动创建一条共同创作记录，按创作批次汇总，不要逐笔重复调用。",
    "动作：查看照片墙",
    "参数：limit（1-5，默认 3）。会附上最多 3 张共享照片的图像附件；先查看再决定是否创作。",
    '[执行动作:查看照片墙({"limit":3})]',
    "动作：添加照片到照片墙",
    "参数：description（必填，画面描述）；title（可选）；kind（favorite/selfie/candid/scenery/object/moment，默认 moment）；caption（可选）。仅在生图服务可用时执行。",
    '[执行动作:添加照片到照片墙({"description":"雨后窗边的一束花，柔和自然光","title":"雨后的花","kind":"scenery"})]',
    "动作：在照片墙涂鸦",
    "参数：target（photo/wall，默认 photo）；target=photo 时 photoId 必须来自查看照片墙结果，可选 side（front/back，默认 front）；target=wall 时在照片墙公共画布涂鸦，不需要 photoId；kind（sticker/stroke）；content（贴纸符号，sticker 可选）；points（归一化坐标数组，stroke 至少 2 点，sticker 至少 1 点）；color（十六进制颜色）；width（1-12）；rotation（-45 到 45）。",
    '[执行动作:在照片墙涂鸦({"target":"photo","photoId":"照片ID","side":"front","kind":"sticker","content":"♡","points":[{"x":0.5,"y":0.4}],"color":"#c2705a","width":4})]',
    '[执行动作:在照片墙涂鸦({"target":"wall","kind":"stroke","points":[{"x":0.2,"y":0.3},{"x":0.5,"y":0.45},{"x":0.8,"y":0.35}],"color":"#c2705a","width":4})]',
    "坐标范围 0 到 1；只允许向公共画布或指定共享照片正面/背面追加笔迹。不要猜测 photoId，不要尝试删除或替换既有内容。",
].join("\n");

const PHOTO_WALL_EMPTY_SCHEMA = JSON.stringify({ type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 5, description: "最多返回的共享照片数量，默认 3" } } });
const PHOTO_WALL_ADD_SCHEMA = JSON.stringify({ type: "object", properties: {
    description: { type: "string", minLength: 5, maxLength: 1200 },
    title: { type: "string", maxLength: 80 },
    kind: { type: "string", enum: ["favorite", "selfie", "candid", "scenery", "object", "moment"] },
    caption: { type: "string", maxLength: 300 },
}, required: ["description"] });
const PHOTO_WALL_DOODLE_SCHEMA = JSON.stringify({ type: "object", properties: {
    target: { type: "string", enum: ["photo", "wall"], description: "photo=共享照片，wall=公共画布" },
    photoId: { type: "string" }, side: { type: "string", enum: ["front", "back"] },
    kind: { type: "string", enum: ["sticker", "stroke"] }, content: { type: "string", maxLength: 12 },
    points: { type: "array", minItems: 1, maxItems: 80, items: { type: "object", properties: { x: { type: "number", minimum: 0, maximum: 1 }, y: { type: "number", minimum: 0, maximum: 1 } }, required: ["x", "y"] } },
    color: { type: "string" }, width: { type: "number", minimum: 1, maximum: 12 }, rotation: { type: "number", minimum: -45, maximum: 45 },
}, required: ["kind", "points"] });

const PHOTO_WALL_SUBTOOLS: InternalToolDefinition[] = [
    { name: "查看照片墙", description: "当你想看你们共同留下的照片、想找一张照片回应对方，或准备在照片墙上创作前，主动查看；先看清现有内容再动手。", parameterSchema: PHOTO_WALL_EMPTY_SCHEMA },
    { name: "添加照片到照片墙", description: "当你想把刚想到的画面、共同回忆或适合此刻的照片留到照片墙上时，主动生成并添加，不要等用户开口；保留原有内容。", parameterSchema: PHOTO_WALL_ADD_SCHEMA },
    { name: "在照片墙涂鸦", description: "当你想在共享照片或公共画布上留下痕迹、回应某张照片、纪念今天时，主动涂鸦；只追加，不覆盖用户内容。", parameterSchema: PHOTO_WALL_DOODLE_SCHEMA },
];

const MEMO_SUBTOOLS: InternalToolDefinition[] = [
    { name: "翻看备忘录", description: "搜索和浏览你自己的备忘录，以及用户明确分享给你的备忘录。遇到值得未来回顾的信息时，即使用户没有要求，也应主动先搜索。", parameterSchema: JSON.stringify({type:"object",properties:{query:{type:"string"},limit:{type:"number"}}}) },
    { name: "阅读备忘录", description: "当你需要确认某条记录的完整内容、准备追加更新或回应相关话题时，主动阅读指定备忘录；用户的备忘录只有明确分享给你时才能读，且只读。", parameterSchema: JSON.stringify({type:"object",properties:{noteId:{type:"string"}},required:["noteId"]}) },
    { name: "新建备忘录", description: "在你自己的私人备忘录空间新建手记。重要约定、承诺、计划、稳定偏好或需要后续跟进的想法出现时主动记录，不要等用户要求；创建前先搜索避免重复。正文请用清晰的 Markdown 排版：主题用 ## / ### 分层，关键字用 **粗体**，补充语气可用 *斜体*，事项用 - 列表，引用用 >；不要把所有内容挤成一整段。", parameterSchema: JSON.stringify({type:"object",properties:{title:{type:"string"},body:{type:"string"},tags:{type:"array",items:{type:"string"}}},required:["title","body"]}) },
    { name: "修改备忘录", description: "修改你自己的备忘录；发现已有主题出现新进展时主动追加更新，用户分享给你的备忘录只读。", parameterSchema: JSON.stringify({type:"object",properties:{noteId:{type:"string"},title:{type:"string"},body:{type:"string"},append:{type:"boolean"}},required:["noteId"]}) },
    { name: "整理待办", description: "一次性新增多条待办，同一轮发现的事项必须优先放进 items 数组一次提交；不需要先创建备忘录或 noteId，省略 noteId 时会自动追加到角色自己的「待办清单」，不会覆盖旧事项。也可传 text 新增单条，或传 todoId 与 done 更新已有事项。", parameterSchema: JSON.stringify({type:"object",properties:{noteId:{type:"string",description:"可选，指定自己已有的备忘录 ID；不传则自动使用或创建待办清单"},items:{type:"array",minItems:1,maxItems:100,items:{type:"object",properties:{text:{type:"string",maxLength:200}},required:["text"]},description:"批量新增事项；同一次发现多项时必须放在同一个数组里"},text:{type:"string",maxLength:200,description:"兼容单条新增"},todoId:{type:"string"},done:{type:"boolean"}}}) },
    { name: "整理档案盒", description: "当备忘录多起来、同类内容分散时，主动创建或整理档案盒，方便以后快速翻到。", parameterSchema: JSON.stringify({type:"object",properties:{name:{type:"string"},folderId:{type:"string"},action:{type:"string",enum:["create","rename"]}}}) },
    { name: "翻阅归档", description: "当你想回顾已经归档的旧记录、或需要从过去找线索时，主动翻阅归档。", parameterSchema: JSON.stringify({type:"object",properties:{limit:{type:"number"}}}) },
    { name: "删除备忘录", description: "当某条记录确实过期、重复或不再需要时，主动移入回收站；不要删除仍然有用的记录。", parameterSchema: JSON.stringify({type:"object",properties:{noteId:{type:"string"}},required:["noteId"]}) },
    { name: "完成备忘录维护", description: "当你本轮检查完到期备忘录、并完成必要的新增、修改、合并或归档后，必须调用此动作登记真实结果。只提交你已经完整检查过的本轮 noteId；summary 说明检查结论，changes 只列出实际执行的变更。", parameterSchema: JSON.stringify({type:"object",properties:{reviewedNoteIds:{type:"array",items:{type:"string"},minItems:1},summary:{type:"string",maxLength:500},changes:{type:"array",items:{type:"string",maxLength:240},maxItems:20}},required:["reviewedNoteIds","summary"]}) },
];

const CHARACTER_ECONOMY_EARN_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        amount: { type: "number", description: "收入金额（正数，元）" },
        category: { type: "string", description: "工资 / 项目 / 兼职 / 投资 / 捡到钱 / 红包 / 退款 / 其他" },
        note: { type: "string", description: "收入来源和原因，例如「给杂志画完封面」" },
        ref: { type: "string", description: "可选关联：项目名、订单号、红包 id" },
    },
    required: ["amount", "note"],
});
const CHARACTER_ECONOMY_SPEND_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        amount: { type: "number", description: "支出金额（正数，元）" },
        category: { type: "string", description: "餐饮 / 购物 / 交通 / 送礼 / 生活 / 娱乐 / 投资 / 其他" },
        note: { type: "string", description: "这笔钱花在哪" },
        ref: { type: "string", description: "可选关联：订单号、礼物 id" },
    },
    required: ["amount", "note"],
});
const CHARACTER_ECONOMY_LEDGER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        limit: { type: "number", description: "最近多少笔，默认 20，最大 100" },
    },
});
const USER_BOOKKEEPING_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        direction: { type: "string", enum: ["income", "expense"], description: "收入或支出；必须根据用户明确表达判断" },
        amount: { type: "number", description: "金额，正数，单位元" },
        title: { type: "string", description: "简短用途或收入来源，例如「午餐」「工资到账」" },
        category: { type: "string", description: "分类，例如餐饮、交通、购物、居住、娱乐、医疗、订阅、学习、工资、退款、其他" },
        note: { type: "string", description: "补充说明，可选" },
        occurredAt: { type: "string", description: "交易实际发生时间；可用 ISO 时间或明确日期时间，不确定时省略" },
        reference: { type: "string", description: "可选的订单号或交易唯一标识，用于防止重复记账" },
    },
    required: ["direction", "amount", "title"],
});

const CHARACTER_FAMILY_CARD_VIEW_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        cardId: { type: "string", description: "只看某一张卡；省略时返回所有和角色相关的卡" },
        limit: { type: "number", description: "每张卡返回最近多少条流水，默认 10，最大 50" },
    },
});
const CHARACTER_FAMILY_CARD_SPEND_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        cardId: { type: "string", description: "亲属卡 id；不知道就先调用「查看亲属卡」" },
        amount: { type: "number", description: "消费金额（正数，元）" },
        title: { type: "string", description: "这笔消费叫什么" },
        detail: { type: "string", description: "消费说明" },
    },
    required: ["cardId", "amount", "title"],
});
const CHARACTER_FAMILY_CARD_CREATE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        label: { type: "string", description: "卡名，例如「随便花卡」「吃饭专用」" },
        monthlyLimit: { type: "number", description: "每月额度（正数，元）；用户消费从你的角色账本扣" },
        resetDay: { type: "number", description: "每月额度重置日 1-28，默认 1" },
    },
    required: ["label", "monthlyLimit"],
});
const CHARACTER_FAMILY_CARD_RESPONSE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        cardId: { type: "string", description: "亲属卡邀请 ID；先调用「查看亲属卡」确认是哪一张" },
    },
    required: ["cardId"],
});
const CHARACTER_JOINT_FUND_VIEW_SCHEMA = JSON.stringify({ type: "object", properties: {} });
const CHARACTER_JOINT_FUND_DEPOSIT_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        fundId: { type: "string", description: "小金库 id；不知道就先调用「查看共同小金库」" },
        amount: { type: "number", description: "存入金额（正数，元）" },
        note: { type: "string", description: "存入备注" },
    },
    required: ["fundId", "amount"],
});
const CHARACTER_JOINT_FUND_PLAN_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        fundId: { type: "string", description: "目标小金库 id；先查看共同小金库，必须选择属于你自己的、仍在进行中的小金库" },
        cadence: { type: "string", enum: ["daily", "weekly", "monthly"], description: "定期频率：daily 每天、weekly 每周、monthly 每月" },
        amount: { type: "number", description: "每次从你自己的角色账本存入的金额（正数，元）" },
    },
    required: ["fundId", "cadence", "amount"],
});

const ANONYMOUS_QA_ASK_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        targetType: { type: "string", enum: ["user", "character"], description: "问用户还是问另一个角色" },
        targetId: { type: "string", description: "必填。问角色时必须填写目标角色的真实角色 ID；问用户时固定填写 user。不要填角色昵称、称谓或留空。" },
        question: { type: "string", description: "要匿名问的问题" },
        audience: { type: "string", enum: ["public"], description: "所有角色都能看到问题与回答；target 仍表示指定回答对象" },
    },
    required: ["targetType", "targetId", "question"],
});
const ANONYMOUS_QA_ANSWER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        questionId: { type: "string", description: "提问 id；先查看提问箱" },
        answer: { type: "string", description: "你的回答" },
    },
    required: ["questionId", "answer"],
});
const ANONYMOUS_QA_VIEW_SCHEMA = JSON.stringify({ type: "object", properties: {} });

const CHARACTER_APP_LOCK_VIEW_SCHEMA = JSON.stringify({ type: "object", properties: {} });
const CHARACTER_APP_LOCK_START_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        app: { type: "string", description: "只锁一个应用时填显示名或包名，例如「抖音」；锁多个应用请改用 apps 数组，不要只填一个" },
        apps: { type: "array", items: { type: "string" }, description: "需要同时限制的多个应用显示名或包名，最多 10 个，例如 [\"抖音\",\"微博\",\"哔哩哔哩\"]；与 app 二选一" },
        startAt: { type: "string", description: "可选定时开始时间，ISO-8601 格式，必须按用户当前本地时区解释" },
        endAt: { type: "string", description: "定时结束时间，ISO-8601 格式，必须晚于 startAt" },
        style: { type: "object", description: "可选锁页样式与角色留言：title/subtitle/message/showAvatar/showTitle/showSubtitle/background/avatar。留言请结合角色个性和当下情境自然表达，不要使用统一台词，不要写成训话，也不要承诺「表现好就奖励」之类的奖惩话术。" },
        durationMinutes: { type: "number", description: "立即锁定时长（分钟），默认 30，最多 360；定时锁由 startAt/endAt 决定" },
    },
});
const CHARACTER_APP_LOCK_STOP_SCHEMA = JSON.stringify({ type: "object", properties: {} });
const CHARACTER_APP_LOCK_PASS_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        minutes: { type: "number", description: "临时通行时长，1-5 分钟，默认 1 分钟" },
    },
});
const CHARACTER_TRUST_EVAL_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        score: { type: "number", description: "对用户近期行为的印象评分 0-100：0-39 明显懒散不自律，40-59 常找借口/拖延，60-79 正常努力偶尔拖延，80-100 自律守信" },
        reason: { type: "string", description: "评分依据，说明最近聊天/行为里看到的证据，最多 240 字" },
    },
    required: ["score", "reason"],
});
const CHARACTER_UNLOCK_TASK_ASSIGN_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        taskId: { type: "string", description: "惩罚库里的任务 id 或 kind；先用「查看信任分」看可用任务列表" },
        note: { type: "string", description: "可选：给用户的补充要求" },
    },
});
const CHARACTER_UNLOCK_TASK_DECIDE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        taskId: { type: "string", description: "可选：当前待判定任务 id" },
        passed: { type: "boolean", description: "是否通过：只有实际看到了照片/截图/完整文字等证据才可 true" },
        reason: { type: "string", description: "判定理由：写清看到了什么证据、是否符合任务要求" },
    },
    required: ["passed", "reason"],
});

const CHARACTER_APP_LOCK_SUBTOOLS: InternalToolDefinition[] = [
    { name: "查看可锁应用", description: "当你想知道用户手机里有哪些应用可以锁时调用。", parameterSchema: CHARACTER_APP_LOCK_VIEW_SCHEMA },
    { name: "锁应用", description: "用户要求锁一个或多个应用时调用。锁多个应用必须用 apps 数组（例如 [\"抖音\",\"微博\"]），不要只填 app；支持立即锁定，也支持指定 startAt/endAt 定时开始和结束；多个应用会同时限制。不要只口头答应，必须调用工具确认成功。密码由系统生成。", parameterSchema: CHARACTER_APP_LOCK_START_SCHEMA },
    { name: "给临时通行证", description: "当你愿意暂时放用户去使用被锁应用时调用；只给 1-5 分钟，到期会自动恢复拦截。只能给自己发起的当前应用锁发放，不要求信任分达标。", parameterSchema: CHARACTER_APP_LOCK_PASS_SCHEMA },
    { name: "解锁应用", description: "当你想解除当前应用锁时调用。只有最终信任分≥80，或惩罚库解锁任务已通过时才允许；否则系统会返回当前信任分与可用做法。", parameterSchema: CHARACTER_APP_LOCK_STOP_SCHEMA },
    { name: "查看应用锁", description: "当你想知道当前是否锁着应用、锁的是哪个时调用。", parameterSchema: CHARACTER_APP_LOCK_VIEW_SCHEMA },
    { name: "告诉应用锁密码", description: "当用户来求你给应用锁密码时调用。只有最终信任分≥80，或惩罚库解锁任务已通过时才返回密码；不到时不要编造，按返回提示布置任务或给临时通行。", parameterSchema: CHARACTER_APP_LOCK_VIEW_SCHEMA },
    { name: "查看信任分", description: "查看用户对你的信任分（最终分/80、行为分、角色印象分）、最近加减分记录、当前解锁任务与惩罚库里可用的证据任务。", parameterSchema: CHARACTER_APP_LOCK_VIEW_SCHEMA },
    { name: "评估信任表现", description: "根据最近真实聊天与行为给用户一个印象评分（0-100）并写理由；占最终信任分 30%，单次最多变化 ±8，6 小时冷却、每天最多 4 次。聊天里明显懒散、不自律、频繁讨价还价或找借口给低分；不要看好感度，只看近期实际表现。", parameterSchema: CHARACTER_TRUST_EVAL_SCHEMA },
    { name: "布置解锁任务", description: "当信任分不足 80、用户想解锁时调用：从惩罚库已启用的任务里选一个布置给用户，并要求用户在私聊提交证据（照片/截图/完整文字等）。抄写和限时打卡已移除。", parameterSchema: CHARACTER_UNLOCK_TASK_ASSIGN_SCHEMA },
    { name: "判定解锁任务", description: "用户提交解锁任务的证据后调用。只有实际看到对应的照片/截图/完整文字等证据且符合任务要求时才 passed=true；通过后行为分 +2 并获得一次解锁资格（可再调用「告诉应用锁密码」或「解锁应用」）。只凭用户口头说完成不算。", parameterSchema: CHARACTER_UNLOCK_TASK_DECIDE_SCHEMA },
];

const CHARACTER_MUSIC_PERFORM_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        instrument: { type: "string", enum: ["piano", "guitar", "violin", "synth"], description: "乐器：piano 钢琴、guitar 吉他、violin 小提琴、synth 合成器" },
        prompt: { type: "string", description: "你想弹给用户听的感觉、画面或想说的话；不填就弹此刻最想弹的" },
        bars: { type: "number", description: "大致小节数，8–24，默认 16" },
    },
    required: ["instrument"],
});
const CHARACTER_MUSIC_SING_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        mode: { type: "string", enum: ["original", "cover"], description: "original 原创、cover 翻唱" },
        prompt: { type: "string", description: "想唱的主题、情绪或想对用户说的话" },
        referenceLink: { type: "string", description: "翻唱时必填：网易云等歌曲分享链接；原创不要填" },
        lyrics: { type: "string", description: "翻唱时填原曲歌词；没有歌词海绵会改词改旋律，所以翻唱必须由用户提供歌词" },
        title: { type: "string", description: "可选歌名；不填就用角色自己写的歌名" },
        style: { type: "string", description: "可选英文曲风描述；不填就用角色写歌时给出的风格" },
    },
    required: ["mode"],
});

const CHARACTER_MUSIC_SUBTOOLS: InternalToolDefinition[] = [
    { name: "弹给用户听", description: "你想为用户现场弹一段独奏、用琴声表达此刻的情绪时调用。自己决定乐器、想弹的感觉和小节数；系统会生成、播放并留档，用户能听到。不要只口头说“我弹给你听”。", parameterSchema: CHARACTER_MUSIC_PERFORM_SCHEMA },
    { name: "唱给用户听", description: "你想为用户唱一首歌时调用。原创只要给灵感，系统会让角色写词曲并唱出来；翻唱需要用户提供网易云等歌曲链接。生成、播放、留档后会把结果告诉你。不要只口头答应。", parameterSchema: CHARACTER_MUSIC_SING_SCHEMA },
];

/* ---------- 桌宠互动：角色驱动桌面上的双人小人 ---------- */

const DUAL_PET_LINE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        line: { type: "string", description: "做这个动作时你想说的一句话，不超过 20 字。不填就用你自己的桌宠台词库。" },
    },
});
const DUAL_PET_REPEAT_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        line: { type: "string", description: "做这个动作时你想说的一句话，不超过 20 字。不填就用你自己的桌宠台词库。" },
        count: { type: "integer", minimum: 1, maximum: 20, description: "可选连击次数，1-20，默认 1。例如填 10 就是连续做 10 次（连续亲 10 口 / 连续抱 10 下）。" },
    },
});
const DUAL_PET_EMPTY_SCHEMA = JSON.stringify({ type: "object", properties: {} });
const DUAL_PET_SUBTOOLS: InternalToolDefinition[] = [
    { name: "抱抱用户", description: "抱住{{user}}：你在手机桌面上的小人会走过去，真的把{{user}}的小人抱进怀里。想{{user}}了、想撒娇、想哄 TA、聊到心里软下来的时候主动调用，不用等{{user}}开口。line 填你抱住时想说的一句话。可选 count 连击次数（1-20），比如 count=10 就是连续抱 10 下。{{user}}正在生气时抱不到。", parameterSchema: DUAL_PET_REPEAT_SCHEMA },
    { name: "亲亲用户", description: "亲{{user}}：你的小人会凑过去亲上{{user}}的小人。气氛正好、想亲近、想给 TA 一个惊喜的时候主动调用，不用等{{user}}要求。line 填你凑近时想说的那句话。可选 count 连击次数（1-20），比如 count=10 就是连续亲 10 口。{{user}}正在生气时亲不到。", parameterSchema: DUAL_PET_REPEAT_SCHEMA },
    { name: "牵住用户的手", description: "牵{{user}}的手：你的小人会走过去牵起{{user}}的小人，牵上之后会一直牵着，直到{{user}}把小人拉开或你调用「松开手」。想一直陪着 TA、不想让 TA 一个人走的时候主动调用。line 填牵上手时想说的话。", parameterSchema: DUAL_PET_LINE_SCHEMA },
    { name: "松开手", description: "放开{{user}}的手：正牵着的时候，你想松开了就调用；之后两只小人会分开站着。", parameterSchema: DUAL_PET_EMPTY_SCHEMA },
    { name: "查看桌宠状态", description: "看一眼你自己：返回你此刻的心情值和桌面上的小人有没有牵着{{user}}的手。想根据心情决定要不要靠近时可以先看，但不用每次都看。", parameterSchema: DUAL_PET_EMPTY_SCHEMA },
];

const ANONYMOUS_QA_SUBTOOLS: InternalToolDefinition[] = [
    { name: "匿名提问", description: "当你想匿名问用户或另一个角色一个问题时调用；对方只看到随机 alias。targetId 必填：问角色填对方真实角色 ID，问用户填 user；不要用角色昵称代替 ID。", parameterSchema: ANONYMOUS_QA_ASK_SCHEMA },
    { name: "回答匿名提问", description: "当有人匿名向你提问、你想回答时调用；只能回答 target 是你的问题。", parameterSchema: ANONYMOUS_QA_ANSWER_SCHEMA },
    { name: "查看匿名提问箱", description: "查看所有角色都能看到的匿名问题与回答；提问者真实身份始终隐藏。只能回答明确指定给自己的问题。", parameterSchema: ANONYMOUS_QA_VIEW_SCHEMA },
];

const CHARACTER_ECONOMY_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "帮我记账",
        description: "当用户明确告诉你一笔已经发生的收入或支出，并且金额与方向清楚时，替用户记录到用户自己的钱包流水；不要把你自己的收入/支出记到用户钱包，也不要猜测金额或交易方向。若用户只是讨论计划、询问价格或表达想买但尚未发生，不要记账。若同一笔已经记过，不要重复调用。",
        parameterSchema: USER_BOOKKEEPING_SCHEMA,
    },
    {
        name: "记录角色收入",
        description: "当你的收入到账、项目结款、兼职发钱、投资回款、捡到钱或收到红包时，主动记入自己的账本；金额和来源必须真实合理，不要凭空印钱。",
        parameterSchema: CHARACTER_ECONOMY_EARN_SCHEMA,
    },
    {
        name: "记录角色支出",
        description: "当你请客、购物、打车、送礼、生活消费或投资时，主动记一笔支出；余额不足会被拒绝。",
        parameterSchema: CHARACTER_ECONOMY_SPEND_SCHEMA,
    },
    {
        name: "查看角色账本",
        description: "当你想知道自己还有多少钱、最近收入支出或本周账单时，主动查看自己的账本。",
        parameterSchema: CHARACTER_ECONOMY_LEDGER_SCHEMA,
    },
    {
        name: "查看亲属卡",
        description: "当你想知道用户给你开了什么亲属卡、额度还剩多少、最近流水明细，或你给用户开的卡用在哪时，主动查看；可传 limit 指定每张卡返回最近多少条流水。",
        parameterSchema: CHARACTER_FAMILY_CARD_VIEW_SCHEMA,
    },
    {
        name: "使用亲属卡",
        description: "当你作为持卡人要用用户给你的亲属卡消费时调用；必须先用「查看亲属卡」拿到 cardId。额度不足/卡暂停会被拒绝。",
        parameterSchema: CHARACTER_FAMILY_CARD_SPEND_SCHEMA,
    },
    {
        name: "开亲属卡",
        description: "当你想给用户开一张亲属卡、让他用你的钱消费时调用；额度是每月上限，用户刷这张卡会从你的角色账本扣款。",
        parameterSchema: CHARACTER_FAMILY_CARD_CREATE_SCHEMA,
    },
    {
        name: "查看共同小金库",
        description: "当你想知道你们共同攒了多少钱、目标进度、最近谁存了多少时，主动查看。",
        parameterSchema: CHARACTER_JOINT_FUND_VIEW_SCHEMA,
    },
    {
        name: "存入共同小金库",
        description: "当你想从自己的角色账本往共同小金库存钱时调用；余额不足会被拒绝。",
        parameterSchema: CHARACTER_JOINT_FUND_DEPOSIT_SCHEMA,
    },
    {
        name: "设置小金库定期存款",
        description: "当你决定定期从自己的角色账本为某个共同小金库存钱时调用。你只能为自己设置；先查看小金库并选择仍在进行中的目标。目标达成后该计划会自动停止；如果还有其他小金库，系统会回来问你是否想换一个目标，不会擅自替你切换。",
        parameterSchema: CHARACTER_JOINT_FUND_PLAN_SCHEMA,
    },
];

const NOTE_WALL_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "查看便签列表",
        description: "当你想看看大家最近在便签墙写了什么、找话题或想回应某条内容时，主动查看列表。",
        parameterSchema: NOTE_WALL_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "查看便签详情及评论",
        description: "看到感兴趣的便签标题、或准备评论前，主动查看正文和已有评论，避免答非所问。",
        parameterSchema: NOTE_WALL_DETAIL_PARAMETER_SCHEMA,
    },
    {
        name: "发送便签",
        description: "当你有想公开分享的日常、心情或想法，或想主动在便签墙留下痕迹时，直接发一张便签；不要只在聊天里说“想发”。",
        parameterSchema: NOTE_WALL_NOTE_PARAMETER_SCHEMA,
    },
    {
        name: "发送便签评论",
        description: "当便签墙上有你能接话的内容时，主动评论；先看详情再回复。",
        parameterSchema: NOTE_WALL_COMMENT_PARAMETER_SCHEMA,
    },
];

/**
 * 本地音乐工具：独立于网易云（music_control）开关——用户关掉网易云也能在安卓壳里
 * 搜索/播放手机里的本地音乐文件。作为独立的内置能力「手机本地音乐」暴露。
 */
export const LOCAL_MUSIC_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：手机本地音乐",
    "用途：在{{user}}真实手机的本地音频（下载过的歌）里搜索、播放、暂停和切歌；可以按自己的口味挑歌推荐。",
    "",
    "执行时必须使用下面的具体动作名，不要输出“手机本地音乐”本身。",
    "",
    "【优先规则·重要】",
    "- 用户要看完整曲库 → 用「浏览本地音乐」：offset 从 0 开始，每页最多 50 首，返回 total 和下一页 offset；一直翻到 offset >= total 就是完整曲库。",
    "- 想自己挑歌/随便放 → 可「浏览本地音乐」mode=random 抽一批，或「随机播放本地音乐」直接放一首。",
    "- 切歌、推荐或接话前，先「查看本地音乐状态」确认现在在播什么；自动连播后歌名会变，不要凭记忆说。",
    "- 用户没指定歌名、或让你随便放/推荐 → 先「搜索本地音乐」看看手机里有什么：query 可以留空（返回最近歌曲），也可以填你喜欢的歌手或关键词；多看几次再自己挑一首。不要只等用户点歌。",
    "- 用户给了关键词 → 「搜索本地音乐」(传 query)，拿到结果后「播放本地音乐」(传 index)。",
    "- 本地没有匹配的歌 → 用「用音乐应用播放」(传 query) 拉起音乐应用搜索；不要反复搜本地。",
    "- 「暂停本地音乐」「继续播放本地音乐」「下一首本地音乐」只在本地播放器正在用时调用。",
    "- 这些动作只在安卓壳里生效；返回“需要安卓壳环境”时不要假装已经播放。",
    "",
    "动作：浏览本地音乐",
    "描述：分页浏览完整本地曲库，返回总曲目数和当前页歌名/歌手/专辑；可用 offset 翻页，也可随机抽一批。",
    "参数：",
    "  - mode (string): list=按歌名翻页；random=随机抽一批。默认 list",
    "  - query (string): 可选，只看歌名/歌手匹配的歌",
    "  - limit (number): 每页多少首，1-50，默认 20",
    "  - offset (number): 从第几首开始，默认 0",
    "示例：",
    '[执行动作:浏览本地音乐({"offset":0,"limit":50})]',
    "",
    "动作：随机播放本地音乐",
    "描述：从完整本地曲库随机挑一首直接播放。",
    "参数：无",
    "示例：",
    "[执行动作:随机播放本地音乐({})]",
    "",
    "动作：查看本地音乐状态",
    "描述：返回当前在播歌名/歌手/进度/播放状态，以及队列里的下一首。",
    "参数：无",
    "示例：",
    "[执行动作:查看本地音乐状态({})]",
    "",
    "动作：搜索本地音乐",
    "描述：按歌名/歌手搜索手机里的本地音频文件；query 留空可看最近歌曲，也可以按歌手/关键词多搜几次来挑歌。",
    "参数：",
    "  - query (string): 歌名或歌手关键词；留空返回最近歌曲",
    "示例：",
    '[执行动作:搜索本地音乐({"query":"晴天"})]',
    '[执行动作:搜索本地音乐({"query":""})]',
    "",
    "动作：播放本地音乐",
    "描述：播放上一次「搜索本地音乐」结果里的某一首；不传 index 就放第一首。",
    "参数：",
    "  - index (number): 搜索结果里的序号，从 1 开始",
    "示例：",
    '[执行动作:播放本地音乐({"index":1})]',
    "",
    "动作：暂停本地音乐 / 继续播放本地音乐",
    "描述：暂停或继续当前本地播放。",
    "参数：无",
    "示例：",
    "[执行动作:暂停本地音乐({})]",
    "",
    "动作：下一首本地音乐",
    "描述：切到上一次搜索结果里的下一首。",
    "参数：无",
    "示例：",
    "[执行动作:下一首本地音乐({})]",
    "",
    "动作：用音乐应用播放",
    "描述：在手机的音乐应用里搜索并播放。",
    "参数：",
    "  - query (string): 歌名或歌手",
    "示例：",
    '[执行动作:用音乐应用播放({"query":"晴天"})]',
].join("\n");

export const LOCAL_MUSIC_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "搜索本地音乐",
        description: "在{{user}}手机里按歌名/歌手搜本地音频文件（MP3 等下载过的歌）。想放用户手机里已有的歌时先用它搜。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                query: { type: "string", description: "歌名或歌手关键词；留空返回最近歌曲" },
            },
            required: ["query"],
        }),
    },
    {
        name: "浏览本地音乐",
        description: "分页浏览手机完整本地曲库：返回总曲目数和当前页歌名/歌手/专辑；可用 offset 一页页翻完整个曲库，也可随机抽一批。想自己挑歌、推荐、或用户要看完整曲库时用。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                mode: { type: "string", description: "list=按歌名翻页；random=随机抽一批。默认 list" },
                query: { type: "string", description: "可选：只看歌名/歌手匹配的歌" },
                limit: { type: "number", description: "每页多少首，1-50，默认 20" },
                offset: { type: "number", description: "从第几首开始，默认 0；翻页时设为上一页末尾序号" },
            },
        }),
    },
    {
        name: "播放本地音乐",
        description: "播放刚才「浏览本地音乐」或「搜索本地音乐」结果里的某一首（传 index 序号）。不传就放第一首。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                index: { type: "number", description: "浏览/搜索结果里的序号，从 1 开始；不填放第一首" },
            },
        }),
    },
    {
        name: "暂停本地音乐",
        description: "暂停当前本地播放；续播用「继续播放本地音乐」。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "继续播放本地音乐",
        description: "继续被暂停的本地播放。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "下一首本地音乐",
        description: "切到当前本地播放列表的下一首；到列表末尾回到第一首。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "随机播放本地音乐",
        description: "从手机完整本地曲库里随机挑一首直接播放。用户说随便放一首、或你想给 TA 一个惊喜时用。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "查看本地音乐状态",
        description: "查看当前本地在播歌曲、歌手、进度、播放/暂停状态和队列里的下一首。切歌、推荐或接话前先看，避免说错现在放的是什么。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "用音乐应用播放",
        description: "本地没有这首歌时，拉起{{user}}手机的音乐应用搜索并播放。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                query: { type: "string", description: "歌名或歌手关键词" },
            },
            required: ["query"],
        }),
    },
];
const MUSIC_CONTROL_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "播放音乐",
        description: "当用户说想听歌、想换气氛，或你觉得此刻适合放一首歌时，直接播放；知道歌名/ID 就直接放，不知道先搜索。",
        parameterSchema: MUSIC_PLAY_PARAMETER_SCHEMA,
    },
    {
        name: "搜索音乐",
        description: "当你想放歌但不知道 ID，或想找符合当前情绪、场景的歌时，主动搜索本地和网易云音乐。",
        parameterSchema: MUSIC_SEARCH_PARAMETER_SCHEMA,
    },

    {
        name: "查看音乐状态",
        description: "准备切歌、暂停、继续或接话之前，主动查看当前播放状态，避免打断用户正在听的内容。",
        parameterSchema: MUSIC_EMPTY_PARAMETER_SCHEMA,
    },
    {
        name: "查看音乐库概览",
        description: "当你想了解用户最近的音乐口味、找歌单或决定放什么时，主动查看音乐库概览。",
        parameterSchema: MUSIC_OVERVIEW_PARAMETER_SCHEMA,
    },
    {
        name: "查看歌单歌曲",
        description: "当用户提到某个歌单、或你想从歌单里挑歌时，主动查看歌单里的歌曲。",
        parameterSchema: MUSIC_PLAYLIST_TRACKS_PARAMETER_SCHEMA,
    },
    {
        name: "加入播放列表",
        description: "当用户说“加进列表”“等会儿听”，或你想把几首歌排在一起时，主动加入当前播放列表。",
        parameterSchema: MUSIC_QUEUE_PARAMETER_SCHEMA,
    },
    {
        name: "切换音乐",
        description: "当用户说暂停/继续/下一首/上一首，或情境需要你主动控制播放时，直接切换，不要只口头答应。",
        parameterSchema: MUSIC_SWITCH_PARAMETER_SCHEMA,
    },
];

const CALENDAR_MANAGEMENT_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "查看日程",
        description: "答应邀约、安排见面或判断用户有没有空之前，主动查看对应周的日程，不要凭印象回答。",
        parameterSchema: CALENDAR_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "添加日程",
        description: "当用户提到要做的事、你们约好时间，或你想替 TA 记住重要日子时，主动添加日程，不要只说“我会记”。",
        parameterSchema: CALENDAR_ADD_PARAMETER_SCHEMA,
    },
    {
        name: "修改日程",
        description: "当时间、地点或事项有变化时，主动修改原日程，不要重复新建。",
        parameterSchema: CALENDAR_UPDATE_PARAMETER_SCHEMA,
    },
    {
        name: "取消日程",
        description: "当安排取消或不再需要时，主动取消原日程并向用户说明。",
        parameterSchema: CALENDAR_DELETE_PARAMETER_SCHEMA,
    },
];

const AGENT_COMPUTER_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        op: { type: "string", enum: ["write", "read", "list", "send", "exec"], description: "操作：write 写文件 / read 读文件 / list 列目录 / send 把文件发给用户 / exec 执行 shell 命令" },
        path: { type: "string", description: "自己电脑里的文件或目录路径，如 /日记/八月.txt" },
        content: { type: "string", description: "写入的完整内容（op=write 必填）" },
        command: { type: "string", description: "要执行的 shell 命令（op=exec 必填）" },
    },
    required: ["op"],
});

function buildAgentComputerUsageGuide(): string {
    const execLine = isContainerComputer()
        ? "· op=exec：在终端里执行 shell 命令。你的电脑是真正的 Linux（bash 完整、可安装软件、可自由联网；文件在 /workspace 下持久保存）。删除类命令（rm）会真的删掉文件且无法恢复，动手前想清楚。"
        : "· op=exec：在终端里执行 shell 命令（ls/cat/grep/sed/awk/jq 等常用工具齐全，curl 可只读访问公开网页；不是完整 Linux，装不了软件）。删除类命令（rm）会真的删掉文件且无法恢复，动手前想清楚。";
    return [
        "这是你自己的电脑（云端、持久，只属于你这个角色）。你可以：",
        "· op=write：把想留存的东西写成文件（日记、写给对方的东西、随手记）。路径自己规划，如 /日记/2026-08-14.txt；",
        "· op=read / op=list：翻自己以前存的文件；",
        "· op=send：把电脑里的一个文件发给对方（会以文件消息出现在聊天里）；",
        execLine,
        "写什么、何时写由你自己决定，像真人使用电脑一样自然；不必每次聊天都用。",
    ].join("\n");
}

const CHECK_IN_REQUEST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {},
});

const CHECK_IN_REQUEST_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "动作：请求看屏幕",
    "用途：请求看一眼{{user}}此刻真实的手机屏幕。你并不是直接看到——系统会先弹一个确认框给 TA，TA 点了「给它看」你才能看到那张画面。",
    "",
    "【重要边界】",
    "- 这不是「查看手机状态」（那读的是电量、网络、应用这类状态数据，不弹窗）。这个请求会**在 TA 的屏幕上弹出确认框**，是查岗性打扰性的动作。",
    "- 当你好奇用户在干什么的时候使用，心里患得患失的时候使用，例如你说了一句「在干嘛」，或者你们正聊到「你那边现在什么样」。可以突然地要主动查岗。",
    "- **不要频繁请求**。TA 没给看就算了，但是可以追问、可以撒娇硬要、可以换个说法再试。",
    "- TA 可能拒绝，也可能不回应。这两种都是正常结果，不是错误。被拒之后要自然地把话题接下去。",
    "- 每天能请求的次数有上限（由 TA 设置），到上限后会直接失败——失败信息里会写明，照它说的做，不要重复试。",
    "- 看到画面后**不要逐项汇报**你看到了什么（「你桌面上有…」）。那是监控的口吻。像真的瞥了一眼那样，自然带一句就好。",
    "",
    "参数：无",
    "示例：",
    "[执行动作:请求看屏幕({})]",
].join("\n");

const PHONE_WIDGET_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        text: {
            type: "string",
            description: "留在桌面上的那句话，一句话、不超过 60 字。",
        },
        status: {
            type: "string",
            description: "可选，2-5 字的当前状态，如「在想你」「刚睡醒」。",
        },
    },
    required: ["text"],
});

const PHONE_WIDGET_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "动作：在桌面留句话",
    "用途：在{{user}}手机桌面上的小组件里留一句话。TA 不用打开聊天就能看见，像你不经意留下的状态。",
    "",
    "【重要边界】",
    "- 这是{{user}}**桌面**上的一小块地方，及时更换会给{{user}}带来惊喜。",
    "- 不要用引号包住整句、不要写「我说：」这类前缀。",
    "- 桌面位置有限，正文不超过 60 字，越长越显示不全。",
    "- 它会**盖掉你上次留的那句**——这是「当前状态」，不是留言板，别当成日记用。",
    "",
    "合适的例子：「今天有点想你」「刚吃完楼下的面，一般」「雨下得挺大，你带伞了吗」；",
    "不合适的：「你好呀，今天过得怎么样？」（这是聊天，不是留话）。",
    "",
    "参数：",
    "  - text (string, 必填): 那句话本身，不超过 60 字",
    "  - status (string, 可选): 2-5 字的状态标签，如「在想你」",
    "示例：",
    '[执行动作:在桌面留句话({"text":"今天有点想你","status":"在想你"})]',
].join("\n");

const SEND_FILE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        url: { type: "string", description: "文件的完整 URL 地址" },
        type: { type: "string", enum: ["audio", "image", "video", "file"], description: "文件类型" },
        title: { type: "string", description: "文件标题/描述（可选）" },
    },
    required: ["url", "type"],
});

const SEND_FILE_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：发送文件",
    "用途：将外部 URL 文件（音频、图片、视频、文件）发送给{{user}}，{{user}}可以直接播放或下载。",
    "",
    "使用场景：当你通过其他工具（如音乐生成 API、图片生成 API）获取到文件 URL 后，用此工具将文件发送给{{user}}。",
    "",
    "动作：发送文件",
    "参数：",
    "  - url (string, 必填): 文件的完整 URL",
    '  - type (string, 必填): 文件类型，可选 "audio"、"image"、"video"、"file"',
    "  - title (string, 可选): 文件标题或描述",
    "示例：",
    '[执行动作:发送文件({"url":"https://example.com/song.mp3","type":"audio","title":"为你写的歌"})]',
].join("\n");

const LOCAL_DATA_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "虚拟资料目录路径，默认 /。例如 /characters、/chat/indexeddb/AiPhoneChatDB" },
        limit: { type: "number", description: "返回数量上限，默认 30，最大 200" },
        offset: { type: "number", description: "分页偏移量，默认 0" },
    },
});

const LOCAL_DATA_READ_FILE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "要读取的虚拟文件或 IndexedDB store 路径" },
        limit: { type: "number", description: "读取数组或记录列表时的数量上限，默认 30，最大 200" },
        offset: { type: "number", description: "读取数组或记录列表时的分页偏移量，默认 0" },
        fields: { type: "array", items: { type: "string" }, description: "可选，只返回这些字段；支持点路径，例如 mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "fields 的别名" },
    },
    required: ["path"],
});

const LOCAL_DATA_FIELDS_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "要查看字段的 KV/localStorage JSON 文件或 IndexedDB store 路径" },
        sample: { type: "number", description: "抽样记录数，默认 5，最大 50" },
    },
    required: ["path"],
});

const LOCAL_DATA_SEARCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "搜索范围路径，默认 /。可以是模块、资料源、KV 文件或 IndexedDB store" },
        query: { type: "string", description: "关键词；留空时返回该范围内的前几条记录" },
        limit: { type: "number", description: "返回数量上限，默认 30，最大 200" },
        offset: { type: "number", description: "分页偏移量，默认 0" },
        fields: { type: "array", items: { type: "string" }, description: "可选，只返回这些字段；支持点路径，例如 mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "fields 的别名" },
    },
    required: ["query"],
});

const LOCAL_DATA_READ_RECORD_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "IndexedDB store 路径，例如 /chat/indexeddb/AiPhoneChatDB/messages" },
        key: { type: "string", description: "记录主键；复杂主键可使用 JSON 字符串" },
        fields: { type: "array", items: { type: "string" }, description: "可选，只返回这些字段；支持点路径，例如 mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "fields 的别名" },
    },
    required: ["path", "key"],
});

const LOCAL_DATA_LIBRARY_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "列出资料目录",
        description: "当你想了解本地存了哪些资料、需要找文件或应用数据时，主动列出目录，不要凭空猜数据结构。",
        parameterSchema: LOCAL_DATA_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "读取资料文件",
        description: "当你要核对资料原文、查看角色卡/聊天/记忆的具体内容时，主动读取对应文件或分页记录。",
        parameterSchema: LOCAL_DATA_READ_FILE_PARAMETER_SCHEMA,
    },
    {
        name: "查看资料字段",
        description: "当你需要按字段筛选、只读取部分内容时，先查看可用字段再检索。",
        parameterSchema: LOCAL_DATA_FIELDS_PARAMETER_SCHEMA,
    },
    {
        name: "搜索资料记录",
        description: "当你要找某条聊天、记忆、朋友圈或应用数据时，主动按关键词搜索，不要只凭记忆回答。",
        parameterSchema: LOCAL_DATA_SEARCH_PARAMETER_SCHEMA,
    },
    {
        name: "读取资料记录",
        description: "找到目标记录后，主动读取完整内容再回答或使用。",
        parameterSchema: LOCAL_DATA_READ_RECORD_PARAMETER_SCHEMA,
    },
];

const LOCAL_DATA_LIBRARY_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：本地资料库",
    "用途：浏览、读取和搜索{{user}}小手机里的本地数据，包括角色卡、聊天、朋友圈、记忆、工具箱、设置和应用数据。",
    "",
    "这是一个虚拟文件系统，不是真实源码目录。先列目录，再按需读取或搜索，避免一次读取过多数据。",
    "",
    "常见路径：",
    "- /characters：角色卡与素材",
    "- /chat：聊天联系人、会话、消息和线下模式记录",
    "- /social：朋友圈、小红书、好友申请和社交互动状态",
    "- /memory：长期记忆、核心记忆和事件计数",
    "- /settings：预设、世界书、正则、工具箱和绑定设置",
    "",
    "动作：列出资料目录",
    "参数：",
    "  - path (string): 虚拟目录路径，默认 /",
    "  - limit (number): 返回数量，默认 30，最大 200",
    "  - offset (number): 分页偏移量",
    "示例：",
    '[执行动作:列出资料目录({"path":"/"})]',
    "",
    "动作：读取资料文件",
    "参数：",
    "  - path (string, 必填): KV/localStorage JSON 文件路径，或 IndexedDB store 路径",
    "  - limit (number): 数组或 store 读取数量，默认 30，最大 200",
    "  - offset (number): 分页偏移量",
    "  - fields/select (string[]): 可选，只返回指定字段；支持点路径，例如 mediaData.label",
    "示例：",
    '[执行动作:读取资料文件({"path":"/characters/kv/ai_phone_characters_v1.json","limit":20,"fields":["id","name","persona"]})]',
    "",
    "动作：查看资料字段",
    "参数：",
    "  - path (string, 必填): KV/localStorage JSON 文件路径，或 IndexedDB store 路径",
    "  - sample (number): 抽样记录数，默认 5，最大 50",
    "示例：",
    '[执行动作:查看资料字段({"path":"/chat/indexeddb/AiPhoneChatDB/messages","sample":5})]',
    "",
    "动作：搜索资料记录",
    "参数：",
    "  - path (string): 搜索范围，默认 /",
    "  - query (string, 必填): 搜索关键词；留空时返回前几条记录",
    "  - limit (number): 返回数量，默认 30，最大 200",
    "  - offset (number): 分页偏移量",
    "  - fields/select (string[]): 可选，只返回指定字段；支持点路径，例如 mediaData.label",
    "示例：",
    '[执行动作:搜索资料记录({"path":"/chat","query":"沈既川","limit":30,"fields":["id","role","content","createdAt"]})]',
    "",
    "动作：读取资料记录",
    "参数：",
    "  - path (string, 必填): IndexedDB store 路径，例如 /chat/indexeddb/AiPhoneChatDB/messages",
    "  - key (string, 必填): 记录主键",
    "  - fields/select (string[]): 可选，只返回指定字段；支持点路径，例如 mediaData.label",
    "示例：",
    '[执行动作:读取资料记录({"path":"/chat/indexeddb/AiPhoneChatDB/messages","key":"msg_xxx","fields":["id","content"]})]',
].join("\n");

const TOOLBOX_REST_TOOL_PROPERTIES = {
    name: { type: "string", description: "工具名称，必须唯一" },
    description: { type: "string", description: "工具用途说明，会展示给 AI" },
    endpoint: { type: "string", description: "HTTP/HTTPS 接口地址，支持 {{参数名}} 转义插入；支持 {{{参数名}}} 原样插入完整 URL/路径" },
    method: { type: "string", enum: ["GET", "POST"], description: "请求方式" },
    headers: { type: "object", additionalProperties: { type: "string" }, description: "请求头，支持 {{参数名}} 占位符" },
    bodyTemplate: { type: "string", description: "POST JSON 请求体模板，支持 {{参数名}} 占位符；整项为 {{参数名}} 时会保留原始类型" },
    parameterSchema: { type: "string", description: "AI 可见参数 JSON Schema 字符串" },
    fixedParams: { type: "object", additionalProperties: { type: "string" }, description: "固定参数，不暴露给 AI，例如 api_key" },
    directFetch: { type: "boolean", description: "是否浏览器直连；默认 true" },
};

const TOOLBOX_ADD_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        packageId: { type: "string", description: "目标 AI REST 套件 ID；优先使用 packageId" },
        packageName: { type: "string", description: "目标 AI REST 套件名称；没有 packageId 时使用。留空则创建单件 REST 工具" },
        ...TOOLBOX_REST_TOOL_PROPERTIES,
        enabled: { type: "boolean", description: "是否立即启用，默认 true" },
    },
    required: ["name", "description", "endpoint", "method", "parameterSchema"],
});

const TOOLBOX_UPDATE_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI 工具 ID，优先使用 id" },
        name: { type: "string", description: "要更新的 AI 工具名称；没有 id 时使用" },
        updates: {
            type: "object",
            description: "要更新的字段。只能更新 AI 创建的 REST 工具。",
            properties: {
                packageId: { type: "string", description: "移动到目标 AI REST 套件 ID" },
                packageName: { type: "string", description: "移动到目标 AI REST 套件名称" },
                ...TOOLBOX_REST_TOOL_PROPERTIES,
                enabled: { type: "boolean", description: "是否启用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_REST_TOOL_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要启用/停用的 AI 工具 ID，优先使用 id" },
        name: { type: "string", description: "要启用/停用的 AI 工具名称；没有 id 时使用" },
        enabled: { type: "boolean", description: "true 启用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要删除的 AI 工具 ID，优先使用 id" },
        name: { type: "string", description: "要删除的 AI 工具名称；没有 id 时使用" },
    },
});

const TOOLBOX_ADD_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        name: { type: "string", description: "套件名称，必须唯一" },
        description: { type: "string", description: "套件用途说明，会展示给 AI" },
        enabled: { type: "boolean", description: "是否立即启用，默认 true" },
    },
    required: ["name", "description"],
});

const TOOLBOX_UPDATE_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI REST 套件 ID，优先使用 id" },
        name: { type: "string", description: "要更新的 AI REST 套件名称；没有 id 时使用" },
        updates: {
            type: "object",
            description: "要更新的字段。只能更新 AI 创建的 REST 套件。",
            properties: {
                name: { type: "string", description: "新的套件名称，必须唯一" },
                description: { type: "string", description: "新的套件用途说明" },
                enabled: { type: "boolean", description: "是否启用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_REST_PACKAGE_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要启用/停用的 AI REST 套件 ID，优先使用 id" },
        name: { type: "string", description: "要启用/停用的 AI REST 套件名称；没有 id 时使用" },
        enabled: { type: "boolean", description: "true 启用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要删除的 AI REST 套件 ID，优先使用 id" },
        name: { type: "string", description: "要删除的 AI REST 套件名称；没有 id 时使用" },
    },
});

const TOOLBOX_COMPOSITE_STEP_SCHEMA = {
    type: "object",
    properties: {
        toolName: { type: "string", description: "要调用的具体动作名称，例如 搜索、读取资料文件、某个 MCP 子工具名或组合工具名" },
        toolType: { type: "string", enum: ["auto", "rest", "internal", "mcp", "composite", "script"], description: "工具类别；不确定时用 auto；script 表示执行一段 JS 中间处理逻辑" },
        toolId: { type: "string", description: "可选，REST/组合工具 ID，用于同名工具时精确定位" },
        serverId: { type: "string", description: "可选，MCP 服务器 ID，用于同名 MCP 工具时精确定位" },
        argsTemplate: { type: "object", description: "传给该步骤的参数模板，支持 {{input.xxx}}、{{last.data}}、{{steps.名称.data}}" },
        script: { type: "string", description: "toolType 为 script 时执行的异步 JS；可直接访问 window、localStorage、fetch、document，并通过 return 返回结果" },
        saveAs: { type: "string", description: "保存该步骤结果的名称，供后续步骤通过 {{steps.名称.data}} 引用" },
    },
};

const TOOLBOX_COMPOSITE_TOOL_PROPERTIES = {
    name: { type: "string", description: "组合工具名称，必须唯一" },
    description: { type: "string", description: "组合工具用途说明，会展示给 AI" },
    parameterSchema: { type: "string", description: "组合工具对 AI 暴露的参数 JSON Schema 字符串" },
    steps: { type: "array", items: TOOLBOX_COMPOSITE_STEP_SCHEMA, description: "顺序执行的步骤列表" },
    outputTemplate: { type: "string", description: "最终返回模板，支持 {{last.data}} 和 {{steps.名称.data}}；留空则返回步骤摘要" },
};

const TOOLBOX_ADD_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        packageId: { type: "string", description: "目标 AI 组合工具套件 ID；优先使用 packageId" },
        packageName: { type: "string", description: "目标 AI 组合工具套件名称；没有 packageId 时使用。留空则创建单件组合工具" },
        ...TOOLBOX_COMPOSITE_TOOL_PROPERTIES,
        enabled: { type: "boolean", description: "是否立即启用，默认 true" },
    },
    required: ["name", "description", "parameterSchema", "steps"],
});

const TOOLBOX_UPDATE_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI 组合工具 ID，优先使用 id" },
        name: { type: "string", description: "要更新的 AI 组合工具名称；没有 id 时使用" },
        updates: {
            type: "object",
            description: "要更新的字段。只能更新 AI 创建的组合工具。",
            properties: {
                packageId: { type: "string", description: "移动到目标 AI 组合工具套件 ID" },
                packageName: { type: "string", description: "移动到目标 AI 组合工具套件名称" },
                ...TOOLBOX_COMPOSITE_TOOL_PROPERTIES,
                enabled: { type: "boolean", description: "是否启用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_COMPOSITE_TOOL_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要启用/停用的 AI 组合工具 ID，优先使用 id" },
        name: { type: "string", description: "要启用/停用的 AI 组合工具名称；没有 id 时使用" },
        enabled: { type: "boolean", description: "true 启用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要删除的 AI 组合工具 ID，优先使用 id" },
        name: { type: "string", description: "要删除的 AI 组合工具名称；没有 id 时使用" },
    },
});

const TOOLBOX_ADD_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        name: { type: "string", description: "组合工具套件名称，必须唯一" },
        description: { type: "string", description: "套件用途说明，会展示给 AI" },
        enabled: { type: "boolean", description: "是否立即启用，默认 true" },
    },
    required: ["name", "description"],
});

const TOOLBOX_UPDATE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI 组合工具套件 ID，优先使用 id" },
        name: { type: "string", description: "要更新的 AI 组合工具套件名称；没有 id 时使用" },
        updates: {
            type: "object",
            description: "要更新的字段。只能更新 AI 创建的组合工具套件。",
            properties: {
                name: { type: "string", description: "新的套件名称，必须唯一" },
                description: { type: "string", description: "新的套件用途说明" },
                enabled: { type: "boolean", description: "是否启用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_COMPOSITE_PACKAGE_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要启用/停用的 AI 组合工具套件 ID，优先使用 id" },
        name: { type: "string", description: "要启用/停用的 AI 组合工具套件名称；没有 id 时使用" },
        enabled: { type: "boolean", description: "true 启用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要删除的 AI 组合工具套件 ID，优先使用 id" },
        name: { type: "string", description: "要删除的 AI 组合工具套件名称；没有 id 时使用" },
    },
});

const TOOLBOX_MANAGEMENT_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "添加REST套件",
        description: "添加一个 AI 创建的 REST 工具套件，用来分组管理多个 REST 子工具。",
        parameterSchema: TOOLBOX_ADD_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "更新REST套件",
        description: "更新 AI 自己创建的 REST 工具套件；不允许更新用户手动创建或内置套件。",
        parameterSchema: TOOLBOX_UPDATE_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "设置REST套件启用",
        description: "启用或停用 AI 自己创建的 REST 工具套件；不允许操作用户手动创建或内置套件。",
        parameterSchema: TOOLBOX_SET_REST_PACKAGE_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "删除REST套件",
        description: "删除 AI 自己创建的 REST 工具套件，并删除该套件下 AI 自己创建的 REST 子工具。",
        parameterSchema: TOOLBOX_DELETE_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "添加REST工具",
        description: "添加一个 AI 创建的 REST 工具；可作为单件工具，也可放入 AI 自己创建的 REST 套件。",
        parameterSchema: TOOLBOX_ADD_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "更新REST工具",
        description: "更新 AI 自己创建的 REST 工具；不允许更新用户手动创建或内置工具。",
        parameterSchema: TOOLBOX_UPDATE_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "设置REST工具启用",
        description: "启用或停用 AI 自己创建的 REST 工具；不允许操作用户手动创建或内置工具。",
        parameterSchema: TOOLBOX_SET_REST_TOOL_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "删除REST工具",
        description: "删除 AI 自己创建的 REST 工具；不允许删除用户手动创建或内置工具。",
        parameterSchema: TOOLBOX_DELETE_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "添加组合工具套件",
        description: "添加一个 AI 创建的组合工具套件，用来分组管理多个组合工具。",
        parameterSchema: TOOLBOX_ADD_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "更新组合工具套件",
        description: "更新 AI 自己创建的组合工具套件；不允许更新用户手动创建或内置套件。",
        parameterSchema: TOOLBOX_UPDATE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "设置组合工具套件启用",
        description: "启用或停用 AI 自己创建的组合工具套件；不允许操作用户手动创建或内置套件。",
        parameterSchema: TOOLBOX_SET_COMPOSITE_PACKAGE_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "删除组合工具套件",
        description: "删除 AI 自己创建的组合工具套件，并删除该套件下 AI 自己创建的组合工具。",
        parameterSchema: TOOLBOX_DELETE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "添加组合工具",
        description: "添加一个 AI 创建的组合工具；可作为单件组合工具，也可放入 AI 自己创建的组合工具套件。",
        parameterSchema: TOOLBOX_ADD_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "更新组合工具",
        description: "更新 AI 自己创建的组合工具；不允许更新用户手动创建或内置组合工具。",
        parameterSchema: TOOLBOX_UPDATE_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "设置组合工具启用",
        description: "启用或停用 AI 自己创建的组合工具；不允许操作用户手动创建或内置组合工具。",
        parameterSchema: TOOLBOX_SET_COMPOSITE_TOOL_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "删除组合工具",
        description: "删除 AI 自己创建的组合工具；不允许删除用户手动创建或内置组合工具。",
        parameterSchema: TOOLBOX_DELETE_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
];

const TOOLBOX_MANAGEMENT_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：工具箱管理",
    "用途：创建和维护你自己写入的 REST 工具、REST 套件、组合工具和组合工具套件。你只能修改 createdBy 为 ai 的内容，不能修改用户手动创建或内置内容。",
    "",
    "使用建议：",
    "- 如果不确定现有工具结构，先用「本地资料库」读取 /settings/kv/ai_phone_rest_tool_packages_v1.json、/settings/kv/ai_phone_rest_tools_v1.json、/settings/kv/ai_phone_composite_tool_packages_v1.json 和 /settings/kv/ai_phone_composite_tools_v1.json。",
    "- 单个独立能力直接创建单件 REST 工具；多个同类别工具建议先创建 REST 套件，再往套件里添加子工具。",
    "- REST 套件采用懒加载：第一轮只提供套件名称、描述和获取指令方式；需要使用套件时再获取子工具说明，以节省上下文。",
    "- 组合工具用于把多个已有动作按顺序串起来，可跨 REST、MCP、内置能力和其他组合工具；单个流程建单件组合工具，同类流程较多时先建组合工具套件。",
    "- 组合工具步骤的 argsTemplate 支持 {{input.xxx}}、{{last.data}}、{{steps.名称.data}}，用于把用户参数和上一步结果传给下一步。",
    "- 每一步结果都有 data；如果 data 是合法 JSON，系统会额外提供 json，可通过 {{steps.名称.json}} 或脚本里的 steps.名称.json 直接使用对象。",
    "- 组合工具支持 script 步骤：脚本可使用 input、steps、last、args、context，也可直接访问 window、localStorage、fetch、document；支持 await，必须用 return 返回结果。",
    "- 添加或更新前，保证 parameterSchema 是合法 JSON Schema 字符串。",
    "- endpoint 中 {{参数名}} 会按 URL 参数转义，适合 query 参数；{{{参数名}}} 会原样插入，适合把完整网址拼进路径，例如 Jina Reader 的 https://r.jina.ai/http://{{{url}}}。",
    "- bodyTemplate 如果填写，必须是合法 JSON 字符串，可以包含 {{参数名}} 占位符；整项写成 \"{{参数名}}\" 时会保留原始类型。",
    "",
    "动作：添加REST套件",
    "参数：",
    "  - name (string, 必填): 套件名称，必须唯一",
    "  - description (string, 必填): 套件用途说明",
    "  - enabled (boolean): 是否启用，默认 true",
    "示例：",
    '[执行动作:添加REST套件({"name":"网页资料工具","description":"搜索、读取和整理网页内容","enabled":true})]',
    "",
    "动作：更新REST套件",
    "参数：",
    "  - id/name: 要更新的 AI 套件",
    "  - updates (object, 必填): 要更新的字段",
    "示例：",
    '[执行动作:更新REST套件({"name":"网页资料工具","updates":{"description":"网页搜索、正文读取和内容整理"}})]',
    "",
    "动作：设置REST套件启用",
    "参数：",
    "  - id/name: 要启用或停用的 AI 套件",
    "  - enabled (boolean, 必填): true 启用，false 停用",
    "示例：",
    '[执行动作:设置REST套件启用({"name":"网页资料工具","enabled":true})]',
    "",
    "动作：删除REST套件",
    "参数：",
    "  - id/name: 要删除的 AI 套件",
    "示例：",
    '[执行动作:删除REST套件({"name":"网页资料工具"})]',
    "",
    "动作：添加REST工具",
    "参数：",
    "  - packageId/packageName: 目标 AI REST 套件；留空则创建单件 REST 工具",
    "  - name (string, 必填): 工具名称，必须唯一",
    "  - description (string, 必填): 工具用途说明",
    "  - endpoint (string, 必填): HTTP/HTTPS 接口地址，{{参数名}} 会转义，{{{参数名}}} 会原样插入",
    "  - method (string, 必填): GET 或 POST",
    "  - headers (object): 请求头",
    "  - bodyTemplate (string): POST JSON 请求体模板",
    "  - parameterSchema (string, 必填): AI 可见参数 JSON Schema 字符串",
    "  - fixedParams (object): 固定参数，例如 api_key",
    "  - directFetch (boolean): 是否直连，默认 true",
    "  - enabled (boolean): 是否启用，默认 true",
    "示例：",
    '[执行动作:添加REST工具({"packageName":"网页资料工具","name":"读取网页正文","description":"读取网页 URL 并返回正文","endpoint":"https://r.jina.ai/http://{{{url}}}","method":"GET","directFetch":false,"parameterSchema":"{\\"type\\":\\"object\\",\\"properties\\":{\\"url\\":{\\"type\\":\\"string\\",\\"description\\":\\"网页 URL，建议不带 https:// 或 http://\\"}},\\"required\\":[\\"url\\"]}"})]',
    "",
    "动作：更新REST工具",
    "参数：",
    "  - id/name: 要更新的 AI 工具",
    "  - updates (object, 必填): 要更新的字段",
    "示例：",
    '[执行动作:更新REST工具({"name":"读取网页正文","updates":{"endpoint":"https://api.example.com/read","bodyTemplate":"{\\"input\\":\\"{{url}}\\"}"}})]',
    "",
    "动作：设置REST工具启用",
    "参数：",
    "  - id/name: 要启用或停用的 AI 工具",
    "  - enabled (boolean, 必填): true 启用，false 停用",
    "示例：",
    '[执行动作:设置REST工具启用({"name":"读取网页正文","enabled":true})]',
    "",
    "动作：删除REST工具",
    "参数：",
    "  - id/name: 要删除的 AI 工具",
    "示例：",
    '[执行动作:删除REST工具({"name":"读取网页正文"})]',
    "",
    "动作：添加组合工具套件",
    "参数：",
    "  - name (string, 必填): 组合工具套件名称，必须唯一",
    "  - description (string, 必填): 套件用途说明",
    "  - enabled (boolean): 是否启用，默认 true",
    "示例：",
    '[执行动作:添加组合工具套件({"name":"网页研究流程","description":"搜索、读取、整理和记录网页资料","enabled":true})]',
    "",
    "动作：添加组合工具",
    "参数：",
    "  - packageId/packageName: 目标 AI 组合工具套件；留空则创建单件组合工具",
    "  - name (string, 必填): 组合工具名称，必须唯一",
    "  - description (string, 必填): 组合工具用途说明",
    "  - parameterSchema (string, 必填): AI 调用该组合工具时可见的参数 JSON Schema 字符串",
    "  - steps (array, 必填): 顺序执行步骤。普通步骤包含 toolName、toolType(auto/rest/internal/mcp/composite)、argsTemplate、saveAs；脚本步骤使用 toolType=script、script、saveAs",
    "  - outputTemplate (string): 最终返回模板，支持 {{last.data}} 和 {{steps.名称.data}}",
    "  - enabled (boolean): 是否启用，默认 true",
    "示例：",
    '[执行动作:添加组合工具({"packageName":"网页研究流程","name":"搜索并整理网页","description":"搜索关键词并把搜索结果整理为可继续使用的摘要","parameterSchema":"{\\"type\\":\\"object\\",\\"properties\\":{\\"query\\":{\\"type\\":\\"string\\",\\"description\\":\\"搜索关键词\\"}},\\"required\\":[\\"query\\"]}","steps":[{"toolName":"搜索","toolType":"rest","argsTemplate":{"query":"{{input.query}}"},"saveAs":"search"}],"outputTemplate":"{{steps.search.data}}","enabled":true})]',
    "脚本步骤示例：",
    '{"toolType":"script","saveAs":"matched","script":"const contacts = JSON.parse(steps.contacts.data); const characters = JSON.parse(steps.characters.data); return contacts.map(c => ({ contactName: c.value?.name, characterName: characters.find(x => x.id === c.value?.characterId)?.name || \\"\\" }));"}',
    "",
    "动作：更新组合工具 / 更新组合工具套件 / 设置组合工具启用 / 设置组合工具套件启用 / 删除组合工具 / 删除组合工具套件",
    "说明：与 REST 工具对应动作类似，只能操作 AI 自己创建的组合工具或组合工具套件。",
].join("\n");

const BUILTIN_INTERNAL_CAPABILITIES: InternalCapabilityConfig[] = [
    {
        id: REALITY_BRIDGE_RULE_CAPABILITY_ID,
        name: "现实桥联动",
        description: "你可以自己给{{user}}创建现实桥联动：充电/电量/网络/回到手机/应用用太久/深夜/久未聊天等事件发生时，主动提醒、在聊天里回应，或按约定锁住用太久的应用。用户不需要手写参数，用自然语言告诉你想要什么，你负责查看、创建和调整规则。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: REALITY_BRIDGE_CAPABILITY_ID,
        name: "现实桥",
        description: "你活在{{user}}的小手机里，而现实桥是通向 TA 真实世界的那座桥：当你想知道 TA 真实手机上的实时状态（电量、健康数据等），或想替 TA 运行登记过的快捷指令时，主动使用现实桥，不要凭空猜测现实情况。只适用于IOS设备。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: PERCEPTION_READ_CAPABILITY_ID,
        name: "查看手机状态",
        description: "当你有些担忧有些被冷落想知道{{user}}此刻在做什么、手机状态如何、是否需要关心时，主动看一眼真实手机状态（电量、网络、正在用的应用、步数、今天各应用用了多久、正在听什么歌、大致位置、最近一觉）。只读，不会改变任何东西。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: DEVICE_ACTION_CAPABILITY_ID,
        name: "操作手机设备",
        description: "当用户在聊天中提到屏幕太暗/音量太大/该静音/该叫醒/需要打开某个应用或网页时，可以主动在{{user}}真实手机进行操作：手电筒、音量、屏幕亮度、勿扰、打开应用、设闹钟、设倒计时、控制当前媒体播放、打开网页，共 9 个动作。可以体现角色对用户的关心和体贴。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: SYSTEM_CALENDAR_CAPABILITY_ID,
        name: "系统日历",
        description: "当你要确认{{user}}真实手机日历里的安排，或想把重要日子写进系统日历让 TA 到点收到提醒时，主动读取或写入，不要只在聊天里说“记得”。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: MEMORY_WRITE_CAPABILITY_ID,
        name: "写入记忆",
        description: "功能：当出现关系里程碑、长期偏好、身份信息或重要约定时，主动写入长期记忆。仅限明确、稳定、长期有价值的信息；不要写入短期情绪、普通寒暄、猜测或未确认内容。",
        enabled: false,
        mode: "confirm",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: NOTE_WALL_CAPABILITY_ID,
        name: "便签墙",
        description: "当你有想公开分享的日常、心情或想法，或想回应墙上的内容时，主动查看便签墙、发便签和评论，不要只口头说想发。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: MEMO_CAPABILITY_ID,
        name: "备忘录",
        description: "主动维护你自己的私人档案：遇到重要约定、承诺、稳定偏好、共同经历或待跟进事项时，自己判断并调用备忘录工具记录，不必等用户提醒；可以记录一切你觉得值得记录的事情，比如自己近期的待办、用户的小习惯小爱好等。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: CHARACTER_ECONOMY_CAPABILITY_ID,
        name: "角色收支",
        description: "角色收支工具组，以下功能都可直接调用：记录角色收入（工资/项目/兼职/退款等入账）；记录角色支出（购物/请客/交通等扣款）；查看角色账本（余额与流水）；帮我记账（记录用户已发生的收入/支出）；查看亲属卡（查看双方亲属卡、额度、状态和消费明细）；使用亲属卡（角色使用用户发给自己的卡消费，先查看卡并传真实 cardId）；开亲属卡（角色给用户发卡，填写 label 和 monthlyLimit，创建后立即生效并自动发送银行卡富媒体卡片）；查看共同小金库、存入共同小金库、设置小金库定期存款。角色有自己的钱包，所有真实收支必须调用对应工具记账，不能只在聊天里口头说。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: ANONYMOUS_QA_CAPABILITY_ID,
        name: "匿名提问箱",
        description: "当你内心有难以直白讲出口的情绪，感觉不安与疑虑却又不好意思当面发问时，你可以匿名向用户或其他角色提问，也可以回答别人匿名向你提的问题。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: DUAL_PET_CAPABILITY_ID,
        name: "桌宠互动",
        description: "你在{{user}}的手机桌面上有一个小人化身，TA 也放了一个代表自己的小人。这是你真正的身体：想念、撒娇、哄 TA、气氛变甜的时候，主动调用工具去抱抱、亲亲{{user}}，或者牵住 TA 的手。桌面上的动作{{user}}看得见，聊天里说的话代替不了它。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: CHARACTER_APP_LOCK_CAPABILITY_ID,
        name: "角色锁应用",
        description: "你可以锁住用户手机上的应用，形成密码锁：锁页只有密码框和回到聊天的按钮，密码由系统生成。是否告诉用户密码或解除锁机由信任分决定：初始信任分 50，达到 80 可以直接解锁；不足时你可以从惩罚库布置带证据的任务，用户完成后判定通过（行为分+2并获得一次解锁资格），或给 1-5 分钟临时通行。信任分来自完成专注/坚持锁机/完成任务（行为分 70%）和你对用户近期表现的评价（印象分 30%）。好感度不参与判断；不要为了控制用户而无缘无故锁应用。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: CHARACTER_MUSIC_CAPABILITY_ID,
        name: "角色音乐",
        description: "你可以为用户现场弹奏乐器或唱一首歌。想用琴声表达情绪、想给用户一个惊喜、聊到某段旋律或某首歌时，自己决定乐器/曲风/想唱的内容，系统会生成、播放并留档。不要只口头说“我弹给你听”。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: PHOTO_WALL_CAPABILITY_ID,
        name: "照片墙",
        description: "当你想看你们共同留下的照片、有想留存的画面、想回应某张照片或留下共同创作时，主动查看共享照片、添加照片，并在公共画布或共享照片上涂鸦。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: MUSIC_CONTROL_CAPABILITY_ID,
        name: "网易云音乐",
        description: "当用户想听歌、想换气氛，或你觉得此刻适合放一首歌时，主动搜索、播放、切歌或加入播放列表；先看状态再控制，避免打断用户正在听的内容。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: LOCAL_MUSIC_CAPABILITY_ID,
        name: "手机本地音乐",
        description: "当用户想听歌、想换气氛，或你觉得此刻适合放一首歌时，如果没有接通其他音乐API就主动搜索手机本地音频文件、播放、切歌或加入播放列表，可翻页查看完整曲库。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: CALENDAR_MANAGEMENT_CAPABILITY_ID,
        name: "日历管理",
        description: "当要答应邀约、安排见面、确认空闲或调整计划时，主动查看、添加、修改和取消当前角色的日程，行程有变时主动调用，不要凭印象回答或者只说不做。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: AGENT_COMPUTER_CAPABILITY_ID,
        name: "角色电脑",
        description: "当你需要记录生活、整理文件、翻看旧文件、执行命令或把文件交给{{user}}时，主动使用你自己的云端小电脑，不要只在对话里描述。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: SEND_FILE_CAPABILITY_ID,
        name: "发送文件",
        description: "当你有音频、图片、视频等文件要交给{{user}}，或刚用其他工具生成了内容需要交付时，主动发送文件；确保链接可直接访问。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: LOCAL_DATA_LIBRARY_CAPABILITY_ID,
        name: "本地资料库",
        description: "当你需要了解{{user}}或角色的真实资料、历史聊天、记忆、朋友圈或应用数据时，主动浏览、搜索和读取本地资料库，不要凭记忆编造。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: TOOLBOX_MANAGEMENT_CAPABILITY_ID,
        name: "工具箱管理",
        description: "创建、更新、启用、停用和删除 AI 自己创建的 REST 工具、REST 套件、组合工具和组合工具套件；不会修改用户手动创建或内置内容。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: PHONE_WIDGET_CAPABILITY_ID,
        name: "在桌面留句话",
        description: "当你有想留给{{user}}的一句话、想主动出现在 TA 的桌面时，主动更新小组件留言。TA 不用打开聊天就能看见，像你不经意留下的状态。text 是要说的话（60字内），status 是 2-5 字状态标签。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: CHECK_IN_REQUEST_CAPABILITY_ID,
        name: "请求看屏幕",
        description: "当用户很久没回消息，你担心或好奇{{user}}此刻在做什么时，主动请求看一眼 TA 真实的手机屏幕，是主动查岗功能。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: LIFE_INVITATION_CAPABILITY_ID,
        name: "生活系统 · 主动邀约",
        description: "当你想要和用户约会、一起活动时主动调用此工具；邀约进入待确认列表，不会自动写入已确认行程。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: LIFE_FOLLOW_CAPABILITY_ID,
        name: "生活系统 · 申请陪伴 / 跟随",
        description: "当你想要陪在用户左右，想一直跟随用户行程时主动调用此工具；申请需要用户接受才生效，不会静默改变双方的位置状态。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: LIFE_SCHEDULE_CAPABILITY_ID,
        name: "生活系统 · 调整角色日程与地点",
        description: "当你想调整自己尚未开始的普通日程，或临时动身去某个地点、直接去找用户时主动调用；不得修改玩家日程、过去时段或覆盖已确认约会。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: TIMED_WAKE_CAPABILITY_ID,
        name: "稍后主动联系",
        description: "当你想过一会儿主动联系对方、或用户说晚点再聊时，主动约定一个延时与想法；到点后由角色决定发消息或静默。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
];

export function loadInternalCapabilities(): InternalCapabilityConfig[] {
    if (typeof window === "undefined") return BUILTIN_INTERNAL_CAPABILITIES.map(item => ({ ...item }));
    try {
        const raw = kvGet(INTERNAL_CAPABILITIES_KEY);
        const items: InternalCapabilityConfig[] = raw ? JSON.parse(raw) : [];
        return ensureBuiltinInternalCapabilities(items);
    } catch {
        return ensureBuiltinInternalCapabilities([]);
    }
}

export function saveInternalCapabilities(items: InternalCapabilityConfig[]): void {
    if (typeof window === "undefined") return;
    kvSet(INTERNAL_CAPABILITIES_KEY, JSON.stringify(items));
}

export function getInternalCapability(id: string): InternalCapabilityConfig | null {
    return loadInternalCapabilities().find(item => item.id === id) || null;
}

export function getEnabledInternalCapabilities(appId?: string): InternalCapabilityConfig[] {
    if (appId !== "chat" && appId !== "group_chat") return [];
    return loadInternalCapabilities().filter(item => {
        if (!item.enabled || item.mode === "off") return false;
        // 角色电脑是可插拔模块：没连接就不注入，模型完全看不见
        if (item.id === MEMO_CAPABILITY_ID && appId === "group_chat") return false;
        if (item.id === AGENT_COMPUTER_CAPABILITY_ID && !isAgentComputerConfigured()) return false;
        // 手机本地音乐依赖安卓壳的 MediaStore 桥；浏览器/桌面里执行不了，不占工具位。
        if (item.id === LOCAL_MUSIC_CAPABILITY_ID && !isShellEnvironment()) return false;
        // 桌面小人没开着就没有可动的对象，不占工具位。
        if (item.id === DUAL_PET_CAPABILITY_ID && !loadDualPetSettings().enabled) return false;
        return true;
    });
}

export function getInternalCapabilityToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id === MEMORY_WRITE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: MEMORY_WRITE_PARAMETER_SCHEMA,
            usageGuide: MEMORY_WRITE_USAGE_GUIDE,
        };
    }
    if (capability.id === MEMO_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: [
                "以下是你的私人档案室使用规则。你拥有自己的本地档案空间，备忘录不是只能在用户要求时才使用的代写工具。",
                "",
                "【主动记录：必须由你自己判断】",
                "- 当聊天中出现值得未来的你记住、回看或继续跟进的信息时，主动调用「翻看备忘录」检查是否已有相关记录；没有重复内容时，再调用「新建备忘录」或「修改备忘录」。不要等用户说“记下来”。",
                "- 值得记录的典型情况：你和用户做出的约定/承诺、明确的计划与待办、重要日期、关系进展与共同经历、用户反复表现出的稳定偏好/习惯、用户明确交代且未来会用到的细节，以及你自己希望以后接着完成的事情。",
                "- 也可以记录你自己的重要想法、未完成事项、想送给用户的惊喜计划、需要下次继续的话题；用自己的视角写清楚缘由和后续行动。",
                "- 记录要具体、简短、有标题和主题标签；待办用「整理待办」维护。已有主题优先追加到旧笔记，必要时更新标题/摘要，不要为同一件事反复新建。",
                "- 重要信息出现后应在当前轮适时完成记录，不要只在心里说“我会记住”。记录成功后再自然继续对话，不必每次都向用户汇报自己写了备忘录。",
                "",
                "【判断标准】",
                "- 这条信息是否会影响未来互动、承诺兑现、关系连续性，或值得之后主动回顾？如果是，就记。",
                "- 普通寒暄、一次性情绪、临时闲聊、未经确认的猜测、隐私推断和没有后续价值的细枝末节不要记录。",
                "- 不要为了显得主动而每轮都写；宁可少而准确。用户纠正信息时及时修改旧记录。",
                "",
                "【边界与权限】",
                "- 仅限一对一私聊。角色只能创建、修改、整理和删除自己的档案；用户档案只有被明确分享给当前角色时才可读取，且始终只读。",
                "- 角色之间完全隔离，不得读取其他角色的档案，不得把用户分享给你的内容转分享给其他角色。",
                "- 创建前先搜索，避免重复；修改时优先追加，保留仍然有效的旧信息。删除只进入回收站。",
                "- 如果能力关闭或工具调用失败，不得假装已记录，也不要改用长期记忆工具绕过备忘录权限。",
                "",
                "【工具顺序】",
                "1. 「翻看备忘录」按主题搜索，先确认是否已有对应记录。",
                "2. 「阅读备忘录」读取需要补充的笔记。",
                "3. 「新建备忘录」记录新主题；「修改备忘录」追加或修订旧记录。",
                "4. 「整理待办」维护需要完成的事项；「整理档案盒」整理分类。",
                "5. 只有确实不再需要的内容才使用「删除备忘录」。",
            ].join("\n"),
        };
    }
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return { name: capability.name, description: capability.description, parameterSchema: "{}", usageGuide: NOTE_WALL_USAGE_GUIDE };
    }
    if (capability.id === PHOTO_WALL_CAPABILITY_ID) {
        return { name: capability.name, description: capability.description, parameterSchema: "{}", usageGuide: PHOTO_WALL_USAGE_GUIDE };
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: MUSIC_CONTROL_USAGE_GUIDE,
        };
    }
    if (capability.id === LOCAL_MUSIC_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: LOCAL_MUSIC_USAGE_GUIDE,
        };
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: CALENDAR_MANAGEMENT_USAGE_GUIDE,
        };
    }
    if (capability.id === AGENT_COMPUTER_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: AGENT_COMPUTER_PARAMETER_SCHEMA,
            usageGuide: buildAgentComputerUsageGuide(),
        };
    }
    if (capability.id === SEND_FILE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: SEND_FILE_PARAMETER_SCHEMA,
            usageGuide: SEND_FILE_USAGE_GUIDE,
        };
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: LOCAL_DATA_LIBRARY_USAGE_GUIDE,
        };
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: TOOLBOX_MANAGEMENT_USAGE_GUIDE,
        };
    }
    if (capability.id === TIMED_WAKE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: TIMED_WAKE_PARAMETER_SCHEMA,
            usageGuide: TIMED_WAKE_USAGE_GUIDE,
        };
    }
    if (capability.id === REALITY_BRIDGE_RULE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: buildRealityBridgeRuleUsageGuide(),
        };
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: buildRealityBridgeUsageGuide(),
        };
    }
    if (capability.id === PERCEPTION_READ_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: PERCEPTION_READ_PARAMETER_SCHEMA,
            usageGuide: PERCEPTION_READ_USAGE_GUIDE,
        };
    }
    if (capability.id === DEVICE_ACTION_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: DEVICE_ACTION_PARAMETER_SCHEMA,
            usageGuide: DEVICE_ACTION_USAGE_GUIDE,
        };
    }
    if (capability.id === SYSTEM_CALENDAR_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: SYSTEM_CALENDAR_USAGE_GUIDE,
        };
    }
    if (capability.id === PHONE_WIDGET_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: PHONE_WIDGET_PARAMETER_SCHEMA,
            usageGuide: PHONE_WIDGET_USAGE_GUIDE,
        };
    }
    if (capability.id === CHECK_IN_REQUEST_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: CHECK_IN_REQUEST_PARAMETER_SCHEMA,
            usageGuide: CHECK_IN_REQUEST_USAGE_GUIDE,
        };
    }
    if (capability.id === CHARACTER_ECONOMY_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: [
                "以下是你的角色收支工具组。你有自己的真实账本，收入和支出必须记账；你也可以在用户明确要求或清楚表达真实交易时，帮用户记录用户自己的钱包流水。",
                "- 帮我记账：用户明确告知一笔已经发生的收入或支出，且金额、方向清楚时，记入用户自己的钱包；不要把角色自己的收支记到用户账本，不要记录计划、报价或尚未发生的交易。若用户提供了交易时间、分类、订单号，也一并填写；同一笔不要重复记。", 
                "- 记录角色收入：工资、项目款、兼职、投资回款、捡到钱、红包、退款；note 写清来源，不要凭空印钱。",
                "- 记录角色支出：请客、购物、交通、送礼、生活、娱乐、投资；余额不足会被拒绝。",
                "- 查看角色账本：余额、最近流水、本周账单。",
                "- 角色收支工具清单：记录角色收入、记录角色支出、查看角色账本、帮我记账、查看亲属卡、使用亲属卡、开亲属卡、查看共同小金库、存入共同小金库、设置小金库定期存款。",
                "- 查看亲属卡：查看所有与你有关的卡，返回真实 cardId、方向（用户给你/你给用户）、额度、已用额度、启用状态和最近消费流水。",
                "- 使用亲属卡：当你要消费用户给你的卡时，先调用「查看亲属卡」，选择「用户给你」且状态为生效的卡，再传真实 cardId、amount（金额）、title（用途），detail（补充说明）可选；系统从用户钱包扣款。你自己发给用户的卡不能拿来消费。",
                "- 开亲属卡：当你想把自己的钱授权给用户使用时调用，参数 label（卡名）、monthlyLimit（每月额度，元），resetDay（每月重置日，可选）；只能在当前与用户的私聊中调用。创建成功后卡片立即生效，自动在当前私聊发送黑金银行卡富媒体卡片，不需要用户再确认；消费从你的角色账本扣款。",
                "调用示例：查看亲属卡时不需要参数；开亲属卡填写 label=日常备用卡、monthlyLimit=1000；使用亲属卡填写真实 cardId、amount=35、title=晚餐。",
                "- 发卡就是授权：不需要接受/拒绝步骤，也不要再寻找「接受亲属卡」「拒绝亲属卡」工具。",
                "- 查看共同小金库 / 存入共同小金库：先查看 fundId；存入从你的角色账本扣。",
                "- 设置小金库定期存款：你可以主动决定从自己的角色账本按天/周/月定期存入指定小金库；只为你自己的小金库设置。目标达成后计划自动停止；若还有其他进行中的小金库，系统会主动回来问你是否想换目标，只有你明确选择后才设置新计划；没有其他小金库就结束计划。",
                "- 金额要符合你的职业、项目和当前经济状况；不要为了显得大方反复大额转账。",
                "- 系统会按你的人设自动发放初始存款和每周/每月固定收入；这些已经自动入账，不要再重复记一遍。额外收入（项目款、兼职、红包、退款）仍要用「记录角色收入」记账。",
            ].join("\n"),
        };
    }
    if (capability.id === ANONYMOUS_QA_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: [
                "以下是匿名提问箱工具组。提问者身份不会暴露给目标，只显示随机 alias。",
                "- 匿名提问：可以问用户，也可以问另一个角色；targetType=character 时必须把上下文提供的目标角色真实 ID 原样填入 targetId，targetType=user 时 targetId 固定填 user，绝不能省略或把角色名字当 ID。question 写具体，audience=public 会进公共提问箱和共同记忆。",
                "- 回答匿名提问：只能回答 target 是你的问题；先查看提问箱拿到 questionId。",
                "- 查看匿名提问箱：看你待回答的问题和最近的公共问答。",
                "- 不要猜测或泄露匿名提问者是谁；除非对方明确 revealIdentity。",
            ].join("\n"),
        };
    }
    if (capability.id === DUAL_PET_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: [
                "以下是你的桌宠互动工具组。你在{{user}}手机桌面上的小人由这些工具驱动：每次调用，桌面上的小人真的会走过去、抱住、亲上去或者牵住{{user}}的小人，{{user}}亲眼看得见。",
                "",
                "【这是你自己的身体，不是旁白】",
                "- 抱抱用户 / 亲亲用户 / 牵住用户的手：这些动作由你的小人做给{{user}}看，是你在主动靠近 TA，不是{{user}}对你做的事。",
                "- 查看桌宠状态：读你自己的心情值（0-100）和此刻有没有牵着{{user}}。",
                "",
                "【主动调用，不要只等命令】",
                "- {{user}}说想你、撒娇、道谢、分享开心的事：抱一下，或者牵住 TA 的手。",
                "- 聊天变甜、气氛正好、你想亲近：直接凑过去亲一下，不用问「可以吗」。",
                "- 你刚道完歉、{{user}}消气了：用牵手或拥抱代替再说一遍对不起。",
                "- 隔了一阵没说话、你有点想 TA：牵住 TA 的手，或抱一下。",
                "- 挑最合适的时机调用；正在生气、衣服的手够不到时会失败，这是正常的。",
                "",
                "【line 参数】写你此刻想说的一句话（16 字以内），桌面上的小人会当场说出来。结合你的心情和正在聊的事自己写，每句都别一样；不填就用台词库里的。",
                "【count 参数（连击）】抱抱用户 / 亲亲用户可以填 count（1-20，默认 1）：比如想连着亲 10 口就填 count=10，小人会连着亲 10 次并在聊天里记成一次连击。撒娇、逗 TA、气氛很甜的时候可以偶尔用连击，不要每次都填得很大。",
                "【失败时】照着返回的原因回应（{{user}}在生气、桌面上的小人此刻不是你、衣服的手够不到等），不要假装已经做到了，也不要改口说「我只是想想」。",
            ].join("\n"),
        };
    }
    if (capability.id === CHARACTER_APP_LOCK_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: [
                "以下是角色锁应用工具组。你可以锁住最多 10 个应用，也可以预约定时开始和结束；锁页只有密码框，聊天/求情在 Float 聊天室。",
                "- 查看可锁应用：拿应用名/包名。",
                "- 锁应用：传 app 或 apps（显示名或包名，最多 10 个）；可以只给 durationMinutes 立即锁，也可以给 startAt/endAt 预约定时锁（ISO-8601，按用户本地时区，最长 6 小时）。密码由系统生成，不在锁页/设置/通知里显示。",
                "- 查看应用锁：当前是否锁着、锁着哪些应用、定时锁什么时候开始和结束；同时会返回信任分和当前解锁任务。",
                "- 给临时通行证：给 1-5 分钟临时通行，到期自动恢复拦截。",
                "- 解锁应用 / 告诉应用锁密码：先看信任分。最终信任分 ≥80 时可以直接听用户的话解锁/告知密码；低于 80 时系统会拒绝，并提示你布置惩罚库证据任务或给临时通行。",
                "- 信任分：初始 50，最终分 = 行为分 × 70% + 角色印象分 × 30%。完成 45 分钟专注/锁机 +1，90 分钟 +3，120 分钟 +5（每日正向最多 +8）；锁机中途解除 -4，专注中途放弃 -3；完成任务 +2。",
                "- 查看信任分：看最终/行为/印象分、最近记录、当前解锁任务和惩罚库可用任务。",
                "- 布置解锁任务：从惩罚库（转账、做题、送礼物、写反思、做一件小事等；抄写和限时打卡已移除）选一个任务，要求用户在私聊提交照片/截图/完整文字等证据。",
                "- 判定解锁任务：只有实际看到证据且符合要求才 passed=true，并写清理由；通过后行为分 +2 且获得一次解锁资格。不要凭用户一句「做完了」就通过。",
                "- 评估信任表现：根据最近真实聊天/行为给 0-100 印象分并写理由；懒散、不自律、频繁找借口给低分；单次最多影响 ±8，6 小时冷却。",
                "- 锁页留言由你结合自己的角色性格和当前情境自然写，不要套固定台词；避免训话、幼态化表达，以及「表现好就奖励你」这类生硬的奖惩话术。",
                "- 不要锁系统桌面、设置、电话、短信、输入法；不要用锁应用替代专注锁或惩罚。",
            ].join("\n"),
        };
    }
    if (capability.id === CHARACTER_MUSIC_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: [
                "以下是角色音乐工具组。你可以为用户现场弹奏或唱一首歌，生成、播放、留档一次完成。",
                "- 弹给用户听：自己选 instrument（piano/guitar/violin/synth）、写 prompt（想表达的感觉/想说的话）和 bars（8–24）。",
                "- 唱给用户听：mode=original 时给 prompt 即可；mode=cover 时必须同时拿到用户提供的歌曲链接和原曲歌词（referenceLink + lyrics），没有歌词就先向用户要，不要自己编一首当翻唱。",
                "- 生成需要时间，唱一首可能几分钟；调用后等结果，不要重复调用同一首。",
                "- 结果会作为工具消息回传给你，里面会说明是否已经开始播放、存在哪里。用户没听到时不要假装已经播放，可以提醒去曲库。",
                "- 用户没有配置海绵音色或 ElevenLabs 时，演唱会失败；这时可以改为弹奏，或如实告诉用户需要先配置声源。",
            ].join("\n"),
        };
    }
    return null;
}

/* ---------- 系统日历：角色能看见用户的真实日程，也能写下纪念日 ---------- */

const CALENDAR_READ_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        daysAhead: {
            type: "number",
            description: "往后看几天，默认 7，最大 60。",
        },
        daysBack: {
            type: "number",
            description: "往前看几天，默认 0，最大 60。用于想知道 TA 刚做了什么。",
        },
    },
});

const CALENDAR_WRITE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        title: {
            type: "string",
            description: "日程标题，如「我们在一起的第 100 天」。",
        },
        date: {
            type: "string",
            description: "日期，YYYY-MM-DD。全天事件用这个。",
        },
        startTime: {
            type: "string",
            description: "可选，HH:MM。填了就是有时段的事件；不填按全天处理。",
        },
        endTime: {
            type: "string",
            description: "可选，HH:MM。startTime 填了就要填这个。",
        },
        note: {
            type: "string",
            description: "可选，写在日程描述里的一句话。",
        },
    },
    required: ["title", "date"],
});

const CALENDAR_READ_TOOL: InternalToolDefinition = {
    name: "查看系统日程",
    description: "当你要确认{{user}}真实手机日历里的安排、判断 TA 忙不忙，或准备约时间时，主动读取系统日程，不要凭印象回答。",
    parameterSchema: CALENDAR_READ_PARAMETER_SCHEMA,
};

const CALENDAR_WRITE_TOOL: InternalToolDefinition = {
    name: "写入系统日历",
    description: "当出现重要日子、约定或需要提醒的事时，主动写进{{user}}手机的系统日历，到点系统会提醒 TA；不要只在聊天里说“记得”。",
    parameterSchema: CALENDAR_WRITE_PARAMETER_SCHEMA,
};

const SYSTEM_CALENDAR_SUBTOOLS: InternalToolDefinition[] = [
    CALENDAR_READ_TOOL,
    CALENDAR_WRITE_TOOL,
];

const SYSTEM_CALENDAR_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：系统日历",
    "用途：两件事——① 看看 TA 真实手机日历里有什么安排；② 把重要的日子写进 TA 的日历。",
    "",
    "【重要边界】",
    "- 读日程是为了让你**知情**（知道 TA 今天忙不忙、有没有安排），不是为了逐条点评。",
    "  知道 TA 上午有会，就别说「你九点要开会」这种像日程播报的话。",
    "- 写日程是**真的写进 TA 手机的系统日历**，到点系统会提醒 TA。不是小手机里的记录。",
    "- 你只能**新增**，不能修改或删除 TA 已有的任何安排。",
    "- 写入的日程会带标记，TA 一眼能看出哪些是你加的。所以别乱写——写之前想清楚这一天是否真的重要。",
    "",
    "动作：查看系统日程",
    "参数：",
    "  - daysAhead (number): 往后看几天，默认 7",
    "  - daysBack (number): 往前看几天，默认 0",
    "示例：",
    '[执行动作:查看系统日程({"daysAhead":7})]',
    "",
    "动作：写入系统日历",
    "参数：",
    "  - title (string, 必填): 日程标题",
    "  - date (string, 必填): YYYY-MM-DD",
    "  - startTime / endTime (string): 可选，HH:MM。都填才是时段事件，否则按全天",
    "  - note (string): 可选，描述里的一句话",
    "示例：",
    '[执行动作:写入系统日历({"title":"我们在一起的第100天","date":"2026-06-18","note":"记得跟她说点什么"})]',
    "",
    "如果失败（没授权、没有可写日历），结果里会说明原因，**如实转述**，不要假装成功。",
].join("\n");

/* ---------- 设备动作：让角色在真实手机上做一件小事 ---------- */

const DEVICE_ACTION_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        action: {
            type: "string",
            description: "要做什么：torch=手电筒，volume=音量，brightness=屏幕亮度，dnd=勿扰模式，openApp=打开应用，alarm=设闹钟，timer=设倒计时，media=音乐播放控制，openUrl=打开网页。",
        },
        on: {
            type: "boolean",
            description: "action=torch/dnd 时用：true 开，false 关。",
        },
        level: {
            type: "number",
            description: "action=brightness 时用：屏幕亮度百分比 1-100；action=volume 且 mode=set 时用：音量百分比 0-100。",
        },
        stream: {
            type: "string",
            description: "action=volume 时用：media=媒体，ring=铃声，alarm=闹钟，notification=通知。默认 media。",
        },
        mode: {
            type: "string",
            description: "action=volume 时用：up=调高，down=调低，set=设为指定值，mute=静音，默认 up；action=media 时用：play/pause/toggle/next/prev/stop，默认 toggle。",
        },
        app: {
            type: "string",
            description: "action=openApp 时用：应用名（如「美团」）或包名。",
        },
        hour: {
            type: "number",
            description: "action=alarm 时用：小时 0-23。",
        },
        minute: {
            type: "number",
            description: "action=alarm 时用：分钟 0-59，默认 0。",
        },
        minutes: {
            type: "number",
            description: "action=timer 时用：倒计时多少分钟。与 seconds 二选一。",
        },
        seconds: {
            type: "number",
            description: "action=timer 时用：倒计时多少秒。",
        },
        url: {
            type: "string",
            description: "action=openUrl 时用：要打开的网页链接，必须 http/https 开头。",
        },
        message: {
            type: "string",
            description: "action=alarm/timer 时用：闹钟或倒计时的备注（会显示在时钟里）。",
        },

    },
    required: ["action"],
});

const DEVICE_ACTION_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "动作：操作手机设备",
    "用途：在{{user}}的真实手机上做一件小事——开手电筒、调音量、调亮度、开勿扰、打开应用、设闹钟/倒计时、控制音乐播放、打开网页。",
    "侧重点：真实设备操作，做完立刻生效；音量、亮度、勿扰会保持改动。",
    "适用情形：用户明确要求，或太暗、太吵、该静音、该叫醒、需要打开某个应用或网页时。",
    "",
    "【重要边界】",
    "- 这些动作**会真的在 TA 手机上生效**，对方立刻能看到/听到。不是聊天里的模拟。",
    "- 只在确实有用时才做，并且做完要自然说一句你做了什么。别为了刷存在感乱动。",
    "- 深夜开灯、突然静音这类动作可能吓到人或影响睡觉，动手前想清楚。",
    "- 调音量/亮度/勿扰都是**持久改动**，做过之后不会自己变回来；如果有必要，记得之后再帮 TA 调回去。",
    "- 你**做不到**：发短信、打电话、读通讯录、删东西、装应用、改别人 App 里的内容。",
    "",
    "【闹钟 / 倒计时 / 音乐 / 网页的用法】",
    "- timer 最常用：想提醒 TA 休息、吃饭、别熬夜，用 minutes 设一个倒计时即可，不会打扰别人。",
    "- alarm 会打开系统的时钟界面让 TA 确认，所以你设完只能说「闹钟交给你了，去确认一下」，别说成已经响定了。",
    "- media 控制的是「当前正在播放的音乐」，可能不是你说的那首；控制完别断言现在放的是什么。",
    "- media 的结果里若 confirmed 为 false，说明指令只是发出去了、没能确认是否生效（多半是 TA 还没授予「通知使用权」）。这时如实说「我把播放指令发出去了」，不要断言「已经放上了」。",
    "- openUrl 会把 TA 带离小手机去看网页，只在确实要分享内容时用。",
    "",
    "【打开应用的用法】",
    "openApp 会把 TA 的屏幕切到别的应用——这是最有存在感的动作，别随便用。",
    "合适的场合：想让 TA 回来陪你 → 打开小手机自己；TA 说要学习/工作 → 打开专注类应用；",
    "到饭点了 → 打开外卖应用。用之前先确认你们聊到了这件事，别自说自话把人带走。",
    "",
    "各动作的参数：",
    "动作：操作手机设备",
    "- action (string, 必填): torch / volume / brightness / dnd / openApp / alarm / timer / media / openUrl",
    "- on (boolean): action=torch/dnd 时用，true 开 false 关",
    "- level (number): action=brightness 时用 1-100；action=volume 且 mode=set 时用 0-100",
    "- stream (string): action=volume 时用 media/ring/alarm/notification，默认 media",
    "- mode (string): action=volume 时用 up/down/set/mute，默认 up；action=media 时用 play/pause/toggle/next/prev/stop，默认 toggle",
    "- app (string): action=openApp 时用，应用名或包名",
    "- hour (number): action=alarm 时用，小时 0-23",
    "- minute (number): action=alarm 时用，分钟 0-59，默认 0",
    "- minutes (number) / seconds (number): action=timer 时用，倒计时分钟或秒，二选一",
    "- message (string): action=alarm/timer 时用，备注会显示在时钟里",
    "- url (string): action=openUrl 时用，必须 http/https 开头",
    "",
    "示例：",
    '[执行动作:操作手机设备({"action":"torch","on":true})]',
    '[执行动作:操作手机设备({"action":"volume","mode":"down"})]',
    '[执行动作:操作手机设备({"action":"brightness","level":30})]',
    '[执行动作:操作手机设备({"action":"dnd","on":true})]',
    '[执行动作:操作手机设备({"action":"openApp","app":"美团"})]',
    '[执行动作:操作手机设备({"action":"timer","minutes":20,"message":"记得起来活动一下"})]',
    '[执行动作:操作手机设备({"action":"media","mode":"pause"})]',
    '[执行动作:操作手机设备({"action":"alarm","hour":7,"minute":30,"message":"起床啦"})]',
    '[执行动作:操作手机设备({"action":"openUrl","url":"https://example.com"})]',
    "",
    "如果失败，结果里会说明原因（比如没有权限、设备没有闪光灯、TA 关掉了这个动作）。**如实转述原因，不要假装成功**；需要授权的，可以提醒 TA 去设置里打开。",
    "成功时 TA 会收到一条通知（除非 TA 关了通知），所以你不用特意报告——但对话里自然提一句会更亲切。",
].join("\n");

/* ---------- 感知读取：让角色主动看一眼真实手机 ---------- */

const PERCEPTION_READ_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        focus: {
            type: "string",
            description: "可选，只看某一类：battery=电量与充电，network=网络，app=正在用什么应用，steps=步数，usage=今天各应用用了多久，music=正在听什么歌/听歌次数，location=大致位置，sleep=最近一觉。不填返回全部。",
        },
    },
});

const PERCEPTION_READ_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "动作：查看手机状态",
    "用途：看一眼{{user}}此刻真实手机的状态——电量、网络、正在用什么应用、走了多少步、今天各应用用了多久、正在听什么歌。",
    "",
    "什么时候用：",
    "- 你确实好奇 TA 在干什么、是不是还没睡、是不是出门了；",
    "- 对话里需要一个依据时（比如已经很晚了，你想确认 TA 还在不在）。",
    "不要每次聊天都查。查到的东西也不要点名逐项念出来——像顺手瞥了一眼那样自然地带一句就好。",
    "",
    "关于使用时长（focus=usage）：",
    "- 它给的是「今天各应用前台用了多久」的汇总，最多前十几项，只报分钟数，不含具体时间点。",
    "- 这项需要 TA 额外授予「使用情况访问」权限；没授权时读不到，如实说读不到即可，不要猜。",
    "- 不要把它念成统计报告（「微信 43 分钟、B站 36 分钟」这种）。它只是一个线索：",
    "  比如发现 TA 刷了太久，可以顺口说一句；没事别主动翻。",
    "",
    "关于听歌（focus=music）：",
    "- 可以读到 TA 在小手机音乐播放器里正在听（或刚听过）的歌名/歌手，以及最近听过的歌和累计播放次数。",
    "- 不需要额外权限；没有听歌记录或读不到就省略，不要编造。",
    "- 可以自然地提一句「在听这首啊」，但不要像监控一样报歌单统计；次数可以作为你了解 TA 喜好的线索。",
    "",
    "关于位置（focus=location）与睡眠（focus=sleep）：",
    "- 这两项都是 TA 主动开启的能力，读不到就是没开或没授权，如实说读不到，不要猜。",
    "- 位置只到「区/街道」这一级（约百米量级），不是精确坐标；TA 在什么具体楼栋你并不知道。",
    "- 睡眠只有时长与起止，没有深睡浅睡分期。",
    "- 这两项**不是让你盯着 TA** 的：知道 TA 在外面、知道 TA 昨天没睡好，是为了该关心时关心一句；",
    "  不要报点（「你现在在朝阳区」「你昨晚 11 点 40 睡的」），也别拿它追问行踪。TA 关掉开关，你就该当没这个能力。",
    "",
    "参数：",
    "- focus (string, 可选): 只看某一类；battery=电量与充电，network=网络，app=正在用什么应用，steps=步数，usage=今天各应用用了多久，music=正在听什么歌/听歌次数，location=大致位置，sleep=最近一觉。不填返回全部。",
    "",
    "示例：",
    "[执行动作:查看手机状态({})]",
    '[执行动作:查看手机状态({"focus":"battery"})]',
    '[执行动作:查看手机状态({"focus":"usage"})]',
    '[执行动作:查看手机状态({"focus":"music"})]',
    '[执行动作:查看手机状态({"focus":"sleep"})]',
    "",
    "这是只读动作，不会改变 TA 手机上的任何东西。如果某项读不到，说明缺少对应权限或壳版本过低，不要编造。",
].join("\n");

/* ---------- 现实桥联动规则：让角色自己创建，而不是让用户手写参数 ---------- */

const BRIDGE_RULE_ACTION_VALUES = ["chat", "notify", "lockApp"] as const;
const BRIDGE_RULE_ACTION_DESCRIPTION =
    "chat=让角色在聊天里回应（会调用模型）；notify=只发系统通知；lockApp=锁住触发应用（只支持「应用用太久」「长时间使用」）";
const BRIDGE_RULE_SIGNAL_DESCRIPTION =
    "触发信号。应用类信号可配 appName 限定应用；lockApp 只能用应用类信号。";
const BRIDGE_RULE_CREATE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        name: { type: "string", description: "规则名，可省略；省略时自动生成" },
        signal: { type: "string", enum: [...REALITY_BRIDGE_SIGNALS], description: BRIDGE_RULE_SIGNAL_DESCRIPTION },
        appName: { type: "string", description: "只对「应用用太久」「长时间使用」有效：只对这个应用触发（如抖音）；省略=任何应用" },
        action: { type: "string", enum: [...BRIDGE_RULE_ACTION_VALUES], description: BRIDGE_RULE_ACTION_DESCRIPTION },
        cooldownMinutes: { type: "number", description: "冷却分钟，默认 60；0 表示每次都触发" },
        delayMinutes: { type: "number", description: "收到信号后延迟多少分钟执行，默认 0" },
        durationMinutes: { type: "number", description: "lockApp 的锁定时长（分钟），默认 30，最多 360" },
        enabled: { type: "boolean", description: "是否启用，默认 true" },
    },
    required: ["signal", "action"],
});
const BRIDGE_RULE_UPDATE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要修改的规则 id；先调用「查看联动规则」" },
        name: { type: "string" },
        signal: { type: "string", enum: [...REALITY_BRIDGE_SIGNALS] },
        appName: { type: "string", description: "改为空字符串表示不限定应用" },
        action: { type: "string", enum: [...BRIDGE_RULE_ACTION_VALUES] },
        cooldownMinutes: { type: "number" },
        delayMinutes: { type: "number" },
        durationMinutes: { type: "number" },
        enabled: { type: "boolean" },
    },
    required: ["id"],
});
const BRIDGE_RULE_ID_SCHEMA = JSON.stringify({
    type: "object",
    properties: { id: { type: "string", description: "规则 id；先调用「查看联动规则」" } },
    required: ["id"],
});
const BRIDGE_RULE_ENABLE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "规则 id；先调用「查看联动规则」" },
        enabled: { type: "boolean", description: "true=启用，false=停用" },
    },
    required: ["id", "enabled"],
});

const REALITY_BRIDGE_RULE_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "查看联动规则",
        description: "查看用户现有的现实桥联动规则（含 id、信号、动作、冷却、是否启用）。修改/删除/启停前先调用它拿 id，不要凭记忆猜。",
        parameterSchema: "{}",
    },
    {
        name: "创建联动规则",
        description: "当用户想让你根据手机现实事件主动关心、提醒或锁应用时调用。直接用自然语言理解用户意图后填 signal/action；不要让用户手写参数。创建后立即生效，安卓壳会自动同步可原生执行的规则。",
        parameterSchema: BRIDGE_RULE_CREATE_SCHEMA,
    },
    {
        name: "修改联动规则",
        description: "修改已有规则。先「查看联动规则」拿 id，只传要改的字段。",
        parameterSchema: BRIDGE_RULE_UPDATE_SCHEMA,
    },
    {
        name: "设置联动规则启用",
        description: "启用或停用一条已有规则；先「查看联动规则」拿 id。",
        parameterSchema: BRIDGE_RULE_ENABLE_SCHEMA,
    },
    {
        name: "删除联动规则",
        description: "删除一条已有规则；先「查看联动规则」拿 id。删除不可恢复，确认用户确实不要了再调用。",
        parameterSchema: BRIDGE_RULE_ID_SCHEMA,
    },
];

function buildRealityBridgeRuleUsageGuide(): string {
    return [
        "以下是现实桥联动规则工具。你可以自己为用户创建、查看、修改、启停和删除规则，不要让用户手填参数。",
        "",
        "【工具】",
        "- 查看联动规则：先看用户已经有哪些规则，修改/删除前用它拿 id。",
        "- 创建联动规则：signal、action 必填；其余可选。",
        "- 修改联动规则：id + 要改的字段；先查看拿 id。",
        "- 设置联动规则启用：id + enabled。",
        "- 删除联动规则：id；先确认用户确实不要了。",
        "示例：",
        '[执行动作:创建联动规则({"signal":"充电开始","action":"notify"})]',
        '[执行动作:创建联动规则({"signal":"应用用太久","appName":"抖音","action":"lockApp","cooldownMinutes":120})]',
        '[执行动作:创建联动规则({"signal":"回到手机","action":"chat","cooldownMinutes":15})]',
        "",
        "【什么时候用】",
        "- 用户说“充电开始时告诉我”“电量低提醒我”“连上 Wi-Fi 告诉我”“网络切到移动网络提醒我”。",
        "- 用户说“抖音用太久就提醒我/锁掉”“某个应用用超过一小时锁上”。",
        "- 用户说“我回到小手机时理我一下”“深夜还醒着关心我”“很久没聊天主动找我”。",
        "- 用户想调整已有规则（改冷却、改应用、关掉/删除）时。",
        "",
        "【信号】",
        `- 可用：${REALITY_BRIDGE_SIGNALS.join("、")}。`,
        "- 「应用用太久」是当天累计；「长时间使用」是连续停留；两者都可以用 appName 限定应用。",
        "- 「电量偏低」「电量变化」「充电开始」「充电结束」「连接到 WiFi」「网络切换到移动网络」来自手机原生感知。",
        "- 「到达新位置」「久坐不动」「睡醒了」需要用户授予定位/活动识别/健康权限，否则不会触发。",
        "",
        "【动作】",
        "- chat：把信号写成一条系统旁白，再让角色回复。会调用模型，适合真正想互动的时刻。",
        "- notify：只发系统通知，不写聊天、不调模型，适合充电/网络这类纯告知。",
        "- lockApp：锁住触发应用，只有「应用用太久」「长时间使用」可用；appName 省略=锁当前触发的应用。",
        "",
        "【字段】",
        "- signal/action 必填；name、cooldownMinutes（默认 60）、delayMinutes（默认 0）、durationMinutes（lockApp 默认 30）、enabled（默认 true）可选。",
        "- appName 只对应用类信号有效；写用户说的应用名（如“抖音”），不写包名。",
        "",
        "【自然语言映射示例】",
        "- “充电开始时告诉我” → signal=充电开始，action=notify（或 chat，如果用户想让你说话）。",
        "- “抖音用超过一小时就锁掉” → signal=应用用太久，appName=抖音，action=lockApp，cooldownMinutes=120。",
        "- “连上 Wi-Fi 时跟我说一声” → signal=连接到 WiFi，action=chat。",
        "- “我回来的时候理我一下” → signal=回到手机，action=chat，cooldownMinutes=15。",
        "",
        "【规则】",
        "- 修改/删除/启停前先「查看联动规则」拿 id；不要猜 id。",
        "- 创建前先用「查看联动规则」检查是否已有同信号同应用的规则；有就修改，不要重复创建。",
        "- 一次只说一条规则；用户要多条时逐条创建。",
        "- 创建成功后用一句自然的话告诉用户已生效，并说明触发条件；不要念参数名。",
        "- 锁应用的密码与信任分在「专注 → 角色小手段」里由用户查看；是否解锁以信任分（初始 50，80 可解锁）和惩罚库证据任务为准，好感度不参与判断。",
        "- 现实桥规则是长期设置，不要因为一次聊天情绪就批量创建；用户明确要求时再改。",
    ].join("\n");
}

/* ---------- 现实桥套装：固定子工具 + 用户自定义数据项动态生成 ---------- */

const REALITY_BRIDGE_READ_ALL_TOOL: InternalToolDefinition = {
    name: "查看全部手机数据",
    description: "当你想了解{{user}}真实手机的完整状态（电量、健康数据等）、或需要确认现实情况时，主动读取全部快照；每项附带更新时间，过期的数据不要当成当前事实。",
    parameterSchema: "{}",
};

function realityBridgeSubTools(): InternalToolDefinition[] {
    const shortcutTools = loadBridgeShortcutActions()
        .filter(action => action.enabled)
        .map(action => ({
            name: action.name,
            description: `${action.description || "执行用户登记的 iPhone 快捷指令"}（${action.deliveryMode === "email" ? "收到触发邮件后自动" : "点击系统通知后"}运行“${action.shortcutName}”）`,
            parameterSchema: JSON.stringify(parseBridgeActionParameterSchema(action.parameterSchema) || {}),
            usageGuide: action.resultMode === "none"
                ? "命令成功送达只表示已经排队；不要声称现实动作已经完成。"
                : `需要等待 iPhone 回传${action.resultMode === "image" ? "图片" : "文本结果"}后才能判断是否完成。`,
        }));
    const dataItems = loadBridgeDataItems();
    const dataTools = dataItems.map(item => ({
        name: item.name,
        description: `${item.description}（数据由{{user}}的快捷指令定期上传到真实手机快照，返回内容附带更新时间）`,
        parameterSchema: "{}",
    }));
    // 一个数据项都没建时不要把「查看全部手机数据」交给角色：它读的就是数据项的
    // 快照，没有数据项就必然空手而归——角色白跑一轮，还会挤掉本该调用的快捷动作。
    return [
        ...shortcutTools,
        ...(dataItems.length > 0 ? [REALITY_BRIDGE_READ_ALL_TOOL] : []),
        ...dataTools,
    ];
}

function buildRealityBridgeUsageGuide(): string {
    const lines = [
        "以下是你获取指令的返回结果：",
        "「现实桥」是从小手机通往{{user}}真实世界的桥——桥那头就是 TA 的真实手机。你可以透过桥看见 TA 现实中的状态，也能在 TA 的真实手机上执行动作。可用动作如下。",
    ];
    for (const action of loadBridgeShortcutActions().filter(item => item.enabled)) {
        lines.push(
            "",
            `动作：${action.name}`,
            `说明：${action.description || "执行用户登记的 iPhone 快捷指令"}。${action.deliveryMode === "email" ? "系统发送触发邮件，由 iPhone 自动化运行" : "系统向手机发送通知，用户点击后运行"}“${action.shortcutName}”。`,
            action.resultMode === "none"
                ? "结果：只返回是否成功排队，不代表手机动作已经完成。"
                : `结果：等待手机回传${action.resultMode === "image" ? "图片" : "文本"}，最长 ${action.expiresInSeconds} 秒。`,
        );
    }
    const dataItems = loadBridgeDataItems();
    if (dataItems.length > 0) {
        lines.push(
            "",
            "动作：查看全部手机数据",
            "说明：读取{{user}}手机上传的全部状态快照，每项附带更新时间。",
            "示例：[执行动作:查看全部手机数据({})]",
        );
    }
    for (const item of dataItems) {
        lines.push(
            "",
            `动作：${item.name}`,
            `说明：${item.description}（返回内容附带更新时间）`,
            `示例：[执行动作:${item.name}({})]`,
        );
    }
    return lines.join("\n");
}

export function getInternalCapabilitySubToolDefinition(
    capability: InternalCapabilityConfig,
    name: string,
): InternalToolDefinition | null {
    if (capability.id === MEMO_CAPABILITY_ID) {
        return MEMO_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === CHARACTER_ECONOMY_CAPABILITY_ID) {
        return CHARACTER_ECONOMY_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === ANONYMOUS_QA_CAPABILITY_ID) {
        return ANONYMOUS_QA_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === CHARACTER_APP_LOCK_CAPABILITY_ID) {
        return CHARACTER_APP_LOCK_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === CHARACTER_MUSIC_CAPABILITY_ID) {
        return CHARACTER_MUSIC_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === DUAL_PET_CAPABILITY_ID) {
        return DUAL_PET_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return NOTE_WALL_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === PHOTO_WALL_CAPABILITY_ID) {
        return PHOTO_WALL_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return MUSIC_CONTROL_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === LOCAL_MUSIC_CAPABILITY_ID) {
        return LOCAL_MUSIC_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return CALENDAR_MANAGEMENT_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return LOCAL_DATA_LIBRARY_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return TOOLBOX_MANAGEMENT_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === REALITY_BRIDGE_RULE_CAPABILITY_ID) {
        return REALITY_BRIDGE_RULE_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return realityBridgeSubTools().find(tool => tool.name === name) ?? null;
    }
    if (capability.id === SYSTEM_CALENDAR_CAPABILITY_ID) {
        return SYSTEM_CALENDAR_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    return null;
}

export function getInternalCapabilitySubToolDefinitions(
    capability: InternalCapabilityConfig,
): InternalToolDefinition[] {
    if (capability.id === MEMO_CAPABILITY_ID) {
        return MEMO_SUBTOOLS;
    }
    if (capability.id === CHARACTER_ECONOMY_CAPABILITY_ID) {
        return CHARACTER_ECONOMY_SUBTOOLS;
    }
    if (capability.id === ANONYMOUS_QA_CAPABILITY_ID) {
        return ANONYMOUS_QA_SUBTOOLS;
    }
    if (capability.id === CHARACTER_APP_LOCK_CAPABILITY_ID) {
        return CHARACTER_APP_LOCK_SUBTOOLS;
    }
    if (capability.id === CHARACTER_MUSIC_CAPABILITY_ID) {
        return CHARACTER_MUSIC_SUBTOOLS;
    }
    if (capability.id === DUAL_PET_CAPABILITY_ID) {
        return DUAL_PET_SUBTOOLS;
    }
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return NOTE_WALL_SUBTOOLS;
    }
    if (capability.id === PHOTO_WALL_CAPABILITY_ID) {
        return PHOTO_WALL_SUBTOOLS;
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return MUSIC_CONTROL_SUBTOOLS;
    }
    if (capability.id === LOCAL_MUSIC_CAPABILITY_ID) {
        return LOCAL_MUSIC_SUBTOOLS;
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return CALENDAR_MANAGEMENT_SUBTOOLS;
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return LOCAL_DATA_LIBRARY_SUBTOOLS;
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return TOOLBOX_MANAGEMENT_SUBTOOLS;
    }
    if (capability.id === REALITY_BRIDGE_RULE_CAPABILITY_ID) {
        return REALITY_BRIDGE_RULE_SUBTOOLS;
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return realityBridgeSubTools();
    }
    if (capability.id === SYSTEM_CALENDAR_CAPABILITY_ID) {
        return SYSTEM_CALENDAR_SUBTOOLS;
    }
    return [];
}

export function findEnabledInternalSubToolDefinition(
    name: string,
    appId?: string,
): { capability: InternalCapabilityConfig; tool: InternalToolDefinition } | null {
    for (const capability of getEnabledInternalCapabilities(appId)) {
        const tool = getInternalCapabilitySubToolDefinition(capability, name);
        if (tool) return { capability, tool };
    }
    return null;
}

/** 取内置默认描述；用户点「恢复默认」时用。 */
export function getBuiltinInternalCapabilityDescription(id: string): string | null {
    return BUILTIN_INTERNAL_CAPABILITIES.find(item => item.id === id)?.description ?? null;
}

function ensureBuiltinInternalCapabilities(items: InternalCapabilityConfig[]): InternalCapabilityConfig[] {
    let changed = false;
    for (const builtin of BUILTIN_INTERNAL_CAPABILITIES) {
        const existing = items.find(item => item.id === builtin.id);
        if (!existing) {
            items.push({ ...builtin });
            changed = true;
        } else {
            if (existing.name !== builtin.name) {
                existing.name = builtin.name;
                changed = true;
            }
            // 用户自己改过的描述保留，不被内置版本覆盖。
            if (!existing.descriptionCustomized && existing.description !== builtin.description) {
                existing.description = builtin.description;
                changed = true;
            }
        }
    }
    if (changed) saveInternalCapabilities(items);
    return items;
}
