# Float Phone｜AI 虚拟互动手机

Float Phone 是一个以 Next.js、React、TypeScript 构建的手机式 AI 互动应用，并包含独立的 Android WebView Shell。除聊天与角色互动外，仓库还包含生活系统、照片墙、一起看、媒体档案室、角色音乐工作室、钱包/收支与亲属卡等应用内功能，以及 Android 原生桥接能力。各模块成熟度不同，具体实现和限制以本 README 与专项文档为准。

> **重要：代码存在不等于服务已部署，也不等于功能已在所有设备验证。** 本项目的实际能力取决于网页部署、用户配置的模型服务、个人云服务、APK 版本、系统权限和设备环境。本文只陈述能够从当前仓库代码与配置定位的信息；无法由代码证明的运行状态会明确标为需自行验证。

## 文档目录

- [完整文档导航与维护约定](./docs/README.md)

## 从这里开始

| 你的目标 | 从这里开始 |
|---|---|
| 第一次体验或本地运行 | [本地开发](#本地开发) |
| 自己部署网页 | [部署边界](#部署边界) 与 `.env.example` |
| 构建 Android APK | [Android Shell 指南](./android-shell/README.md) |
| Fork 后构建自己的 APK | [Fork 与 APK 指南](./DEVICE_SETUP_GUIDE.md) |
| 排查 Android 白屏、闪退或桥接问题 | [Android 诊断](./android-shell/DIAGNOSTICS.md) |
| 了解隐私、数据发送和权限 | [隐私与权限说明](./docs/隐私与权限说明.md) |
| 了解生活系统云端日程 | [云端生活日程说明](./docs/cloud-life-scheduler.md) |
| 部署个人推送/生活日程云 | [个人云 SQL 与部署说明](./docs/personal-push-supabase.sql)（仅部署到专用个人 Supabase 项目） |
| 了解主要功能实现与限制 | [功能实现台账](./docs/feature-implementation-overview.md) |
| 角色 ID 规范 | [角色 ID 契约](./docs/character-id-contract.md) |

## 功能概览与边界

| 模块 | 当前代码入口 | 使用与验证边界 |
|---|---|---|
| 聊天与角色 | `components/chat/*`、`lib/chat-engine.ts`、提示词与记忆相关 `lib/*` | 需要在应用中配置可用模型；生成质量和上下文效果受模型、提示词、用户数据影响。不返回 CORS 头的自定义/计划型模型网关，浏览器直连失败时会自动经本站 `/api/llm-proxy` 服务端转发（需要 Next 服务端运行；只转发 chat/completions、models、embeddings 等模型接口并拦截内网地址） |
| 生活系统 | `components/life/life-engine-app.tsx`、`lib/life/*`、`supabase/functions/life-scheduler/index.ts` | 包含七日日程、场景、邀约、共同经历、观察和诊断；主动消息开关默认开启，但后台生成/通知依赖个人 Supabase 部署。前台与后台的让行规则见[云端生活日程说明](./docs/cloud-life-scheduler.md) |
| 照片墙 | `components/photo-wall-app.tsx`、`components/photo-wall/*`、`lib/photo-wall-*.ts` | 包含画布、素材、贴纸/涂鸦、模板和导出逻辑；存储、性能、手势与导出效果需在目标浏览器/WebView 验证 |
| 一起看 | `components/watch-together-app.tsx`、`lib/watch-resolver.ts`、`app/api/watch-resolver/*` | 包含链接处理、播放入口、观看记录、讨论和视频理解相关代码；第三方平台受登录态、风控、地区、DRM 和接口变化限制，不保证所有链接可解析 |
| 视频处理工具 | `tools/video-resolver`、`tools/video-transcriber`、`tools/cloudflare-video-transcriber` | 属于可选工具/服务，不等于网页部署后自动具备本地解析或转写能力 |
| 媒体档案室 | `components/archive-room-app.tsx` | 管理媒体缓存和引用；清理前需确认引用关系。缓存不等于备份 |
| 角色音乐工作室 | `components/music/music-studio.tsx`、`lib/music-studio-*` | 包含触屏演奏、录制回放、多轨编曲、角色单乐器独奏，以及依赖海绵非官方接口的翻唱/原创歌曲生成；乐器音色并非全套真实采样，接口和账号流程需自行配置并实测，见[专项说明](./docs/music-studio.md) |
| 钱包、亲属卡与关系收支 | `components/wallet-app.tsx`、`components/chat/wallet-panel.tsx`、`lib/economy/*`、`lib/wallet-*` | 包含应用内钱包、角色账本、联合资金与亲属卡额度/消费记录；属于模拟账务，不是银行账户或真实支付服务 |
| 双人桌宠 | `components/dual-pet/*`、`lib/dual-pet-*.ts`、Android `DualPetOverlayService.kt` | 包含角色外观配置、心情/互动与悬浮层代码；网页和 Android 原生悬浮层依赖不同权限与运行条件，不能据代码存在保证后台常驻 |
| 现实桥与设备联动 | `components/reality-bridge-app.tsx`、`lib/reality-bridge/*`、Android 原生桥 | 具体动作受平台 API、权限、设备能力和外部服务限制；桥接接口存在不代表每项动作已实机验收 |
| Android Shell | `android-shell/app/src/main` | WebView 壳及原生通知、回复、通话、小组件、截屏、设备感知/动作等入口；需安装对应 APK 并按设备逐项验收 |

### 生活系统：主动消息的启用条件与边界

源码中的 `LIFE_PROACTIVE_MESSAGES_ENABLED` 已恢复为 `true`，生活设置里也有独立的「后台主动消息」开关、消息间隔和现场安静时长。但**代码开启不等于你的设备已经能收到后台消息**，实际送达取决于：

1. 个人 Supabase 已部署匹配版本的推送 SQL/Schema、`life-scheduler`、`push-generate` 和 Cron；
2. 设备有有效推送订阅，Android 壳的 `PushService` 能连上 Realtime；
3. 系统通知权限、电池优化白名单和厂商自启动策略允许后台存活；
4. 生活快照持续同步，且角色与玩家处于同一现场、未睡眠、无正在进行的私聊租约。

前台判定只认「生活现场页面可见」的租约（约 120 秒过期）。现场可见时，线上主动消息暂停触发但排期保留；服务端也会把非生活任务延后到现场结束后，避免两条叙事同时推送。App 切到后台或被杀后，已存在的服务端任务可继续；第一次任务模板仍需要在打开现场时创建。

生活场景的后台通知标题为「生活现场 · 主动消息」，带「回复行动 / 回复对话」；普通线上消息按角色名分条展示，点击直达会话。详见[云端生活日程说明](./docs/cloud-life-scheduler.md)。

## 本地开发

仓库使用 Next.js 15、React 19、TypeScript 和 npm。开发与 CI 统一使用 Node.js 22；建议本地也使用 Node.js 22 LTS，并通过 `npm ci` 安装锁文件依赖。

```bash
git clone https://github.com/doremy1203/doremy.float.phone.git
cd doremy.float.phone
npm ci
cp .env.example .env.local
npm run dev
```

开发服务器启动后，以终端输出的地址为准。部分功能需要模型服务或云端配置；未配置时对应能力可能不可用。不要把真实 API Key、Supabase service role key、签名密钥或其他凭据提交到仓库。

### 常用脚本（以 package.json 为准）

| 命令 | 用途 |
|---|---|
| `npm run dev` | 启动本地开发服务器 |
| `npm run build` | 生成微信助手/个人推送构建产物并执行 Next.js 构建 |
| `npm run start` | 启动生产模式本地服务器 |
| `npm run lint` | 执行 ESLint |
| `npm run test:life` | 运行生活系统相关脚本测试集合 |
| `npm run test:photo-wall` | 运行照片墙相关脚本测试 |
| `npm run test:character-id` | 运行角色 ID 集成测试 |
| `npm run test:widget-output` | 运行桌面小组件输出测试 |
| `npm run test:economy` | 运行联合资金、角色收入与钱包记账脚本测试 |
| `npm run test:anonymous` | 运行匿名提问相关脚本测试 |
| `npm run test:tool-names` | 运行原生工具名解析测试 |
| `npm run test:playful-app-lock` | 运行应用限制/锁定相关脚本测试 |
| `npm run check:sdk` | 检查自定义应用 SDK 一致性 |
| `npm run check:weixin` | 检查微信助手提示词等价性 |
| `npm run check:push` | 检查个人推送构建产物 |

这些脚本只覆盖各自编写的检查范围。脚本存在不代表最近已执行；测试通过也不代表第三方服务、生产云环境或所有 Android 机型端到端通过。当前仓库没有一个命令能替代全量端到端验收；音乐工作室、海绵接口、现实桥和后台通知尤其需要在实际账号、个人云项目与目标手机上分别验证。

## 部署边界

项目包含多套独立部署面，不能把一次网页部署当作全栈部署完成。

1. **网页应用**：根目录 `netlify.toml` 配置 `npm run build`、`.next` 发布目录和 Netlify Next.js 插件。
2. **自部署模式**：单机模式 `NEXT_PUBLIC_SELF_HOSTED_MODE` 默认开启（不设置即 true），自部署不必再配置；要启用账号/激活码门禁需显式设为 `false`。`NEXT_PUBLIC_*` 会进入浏览器，绝不能放服务端密钥。
3. **Supabase**：主云服务、个人推送/备份、生活日程以及独立特调服务存在不同配置边界。执行 SQL、部署 Edge Functions、设置 Cron 和 Secrets 需按具体功能文档操作；网页构建不会自动完成这些步骤。
4. **Android APK**：`.github/workflows/android-shell.yml` 使用 Java 17、Gradle 8.11.1 构建。未配置完整 release 签名 Secrets 时，工作流只发布可安装的 debug APK；配置签名后才会构建签名 release APK。
5. **网页与 APK 更新不同步**：纯网页逻辑随站点部署更新；Kotlin、Manifest、原生桥、原生资源或权限声明变化需要重新构建 APK。
6. **本地数据**：浏览器与 Android WebView 沙箱不互通。清除站点/App 数据或卸载可能造成仅本地保存的数据丢失。迁移前先用应用内备份并验证恢复。

环境变量清单以 [.env.example](./.env.example) 为准；其中有些变量仅供可选集成，不代表默认启用。

## Android 版本信息

当前源码 `android-shell/app/build.gradle` 配置：versionName `1.0.29`、versionCode `28`、minSdk `26`、targetSdk `34`、compileSdk `36`。这是仓库配置值，不代表所有 Android 版本或厂商系统都已通过兼容性测试。

- [Android Shell 构建、安装和推送说明](./android-shell/README.md)
- [Fork 后构建与设备验收指南](./DEVICE_SETUP_GUIDE.md)
- [Android 运行诊断与崩溃恢复](./android-shell/DIAGNOSTICS.md)

## 数据与隐私

应用可能在用户主动配置或调用功能时向模型供应商、云端项目、视频解析/转写服务、图床或其他第三方发送相应请求。具体数据类别与 Android 权限边界见[隐私、数据流与权限说明](./docs/隐私与权限说明.md)。该技术说明不是所有部署者均可直接使用的法律隐私政策；公开部署者应补充自己的运营者身份、日志、联系渠道和适用法律要求。

## 项目来源、对照与许可

本仓库基于小笼包老师的原始项目，并承接末末老师的二次开发版本继续迭代。主要围绕 Android 原生能力、全局通话、安卓离线推送、安卓现实桥及数据与交互体验等方向进行扩展和改进。

### 上游项目的主要成果

**1. 小笼包老师：原始项目与基础框架**

感谢小笼包老师建立项目的核心框架，为后续开发提供了基础，包括但不限于：

- 仿真手机界面与 AI 角色互动机制。
- 私聊、群聊、朋友圈等社交体验。
- 角色卡、世界书、预设、记忆及剧情创作相关能力。
- 小手机内应用、多媒体及相关扩展机制。
- 本地运行、网页部署与项目基础架构。

原始项目地址：
https://github.com/xiaolongbao0709/ai-virtual-phone

**2. 末末老师：直接上游版本的持续开发**

末末老师在原始项目基础上进行了持续的二次开发，进一步丰富了剧情机制、角色互动、记忆管理和数据保护等方面的体验。

主要涉及以下方向：

- **剧情模式：** 剧情分页、分支、多人剧情与多人见面。
- **剧情互动：** 动态邀请见面卡片、离线邀请及相关工具。
- **剧情方案：** 公共方案仓库、方案备份恢复与迁移兼容。
- **记忆与关系：** 记忆标签筛选、私聊仿真拉黑、角色对用户的备注。
- **数据安全：** 修复聊天记录导入后数据被清空等问题，完善迁移保护。
- **聊天体验：** 全局聊天设置、新消息音效、头像与邀请卡片等细节优化。

以上为主要功能方向的归纳，并非完整更新日志。具体功能的引入时间、实现范围及后续修改，应以上游代码和提交记录为准。

直接上游仓库：
https://github.com/jianchu-in/momo.float.phone

### 致谢与二次开发许可

再次感谢小笼包老师提供原始项目基础，感谢末末老师在直接上游版本中的持续开发与维护。

本仓库只是在两位老师的成果上，做了一些维护、补充和适配。开源项目的贡献关系有时比较复杂，如果本说明中存在来源标注不清或归属错误，欢迎指出，我会及时更正。

也希望大家在尊重原有成果的前提下，继续探索和开发。


项目许可证见 [LICENSE](./LICENSE)，第三方声明见 [NOTICE](./NOTICE)。本仓库许可证不自动替代第三方依赖、素材或服务各自的许可条款。
