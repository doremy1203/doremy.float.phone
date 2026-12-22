/** 内置「互动衣橱」的元信息（不含 HTML 本体）。
 *
 * · 本文件：id / 名称 / 版本 / manifest，体积很小，任何模块都可以直接 import。
 * · interactive-wardrobe-source.ts：入口 HTML（~500KB），只在自动安装和打开应用时动态 import。
 *
 * 安装方式与手作 / 专注不同：不在桌面壳里特殊处理，而是首次启动自动装成普通的已安装记录，
 * 老用户已有的记录就地更新（app id 和数据都不动），见 wardrobe-builtin.ts。
 * 本文件由 scripts/build-interactive-wardrobe-dist.mjs 生成，不要手改 manifest 部分。
 */
import type { CustomAppAsset, InstalledCustomApp } from "../custom-app-types";

export const INTERACTIVE_WARDROBE_APP_ID = "doris.interactive.wardrobe";
export const INTERACTIVE_WARDROBE_APP_NAME = "互动衣橱";
export const INTERACTIVE_WARDROBE_APP_VERSION = "1.5.0";
export const INTERACTIVE_WARDROBE_APP_DESCRIPTION = "可定制的 AI 衣橱：上传衣物图片自动识别打标、用文字描述生成新衣、角色挑选穿搭与多角色 PK、今日 OOTD 展示图，所有 AI 结果可单张重生成/收藏/编辑/删除，并可与聊天联动分享。";

/** 用户在内置版出现过之后又手动卸载：记住这个选择，下次启动不再自动装回来。 */
export const INTERACTIVE_WARDROBE_OPT_OUT_KEY = "ai_phone_builtin_wardrobe_optout_v1";

/** 内置版的安装检查至少跑过一次；只有这之后用户再卸载，才记成「不想要」。 */
export const INTERACTIVE_WARDROBE_SEEN_KEY = "ai_phone_builtin_wardrobe_seen_v1";

export const INTERACTIVE_WARDROBE_MANIFEST: InstalledCustomApp["manifest"] =
  {
  "id": "doris.interactive.wardrobe",
  "name": "互动衣橱",
  "version": "1.5.0",
  "sdkVersion": "1.0",
  "author": "doris",
  "description": "可定制的 AI 衣橱：上传衣物图片自动识别打标、用文字描述生成新衣、角色挑选穿搭与多角色 PK、今日 OOTD 展示图，所有 AI 结果可单张重生成/收藏/编辑/删除，并可与聊天联动分享。",
  "icon": "icon.png",
  "entry": "index.html",
  "permissions": [
    "app.data.read",
    "app.data.write",
    "app.manifest.read",
    "characters.read",
    "characters.state.read",
    "characters.state.write",
    "characters.relations.read",
    "user.profile.read",
    "user.persona.read",
    "user.preferences.read",
    "ai.generate",
    "ai.chat",
    "ai.generateImage",
    "memory.readCore",
    "memory.readLongTerm",
    "memory.readShortTerm",
    "memory.search",
    "memory.write",
    "memory.suggest",
    "chat.read",
    "chat.read.background",
    "chat.write",
    "chat.sendCard",
    "chat.requestReply",
    "chat.tools",
    "media.pick",
    "media.save",
    "voice.readProfiles",
    "voice.tts",
    "ui.toast",
    "ui.notification",
    "notifications.read",
    "notifications.write",
    "tasks.schedule",
    "world.read",
    "calendar.read",
    "calendar.write"
  ],
  "resources": {
    "presets": [
      "presets.json"
    ],
    "regexes": [],
    "worldBooks": [],
    "bindings": [],
    "tools": [],
    "voices": [],
    "assets": []
  },
  "primaryTags": [],
  "extensions": {
    "chat": {
      "directives": [
        {
          "id": "wardrobe-share",
          "label": "分享今日穿搭",
          "syntax": "[衣橱穿搭:穿搭名称:搭配单品:描述]",
          "description": "当角色想把自己今天穿的一身、或给用户搭好的一身分享到聊天里时使用；会渲染成一张互动衣橱的穿搭卡片。",
          "card": {
            "appLabel": "互动衣橱",
            "title": "{{穿搭名称}}",
            "subtitle": "今日穿搭",
            "body": "{{搭配单品}}",
            "status": "已上身",
            "accentColor": "#e0708f",
            "sections": [
              {
                "title": "搭配说明",
                "rows": [
                  {
                    "label": "单品",
                    "value": "{{搭配单品}}"
                  },
                  {
                    "label": "描述",
                    "value": "{{描述}}"
                  }
                ]
              }
            ],
            "actions": [
              {
                "label": "打开互动衣橱"
              }
            ]
          },
          "tags": []
        }
      ],
      "plusActions": [
        {
          "id": "wardrobe-dress-me",
          "label": "让TA帮我搭今天",
          "description": "打开互动衣橱的角色挑选穿搭页面，让当前聊天对象从衣橱里为你挑一身。",
          "entry": "pick",
          "presentation": "app",
          "tags": []
        },
        {
          "id": "wardrobe-open",
          "label": "打开衣橱",
          "description": "直接打开互动衣橱的衣物列表。",
          "entry": "closet",
          "presentation": "app",
          "tags": []
        }
      ],
      "tools": [
        {
          "id": "wardrobe-query",
          "name": "查询衣橱",
          "description": "查询用户互动衣橱里的衣物。当角色需要知道用户有哪些衣服、某类衣物、或想给用户搭配时调用。只读，不会修改衣橱。",
          "parameterSchema": {
            "type": "object",
            "properties": {
              "keyword": {
                "type": "string",
                "description": "关键词，匹配衣物名称、描述、标签；留空表示不限"
              },
              "category": {
                "type": "string",
                "description": "一级分类，例如 上装 / 外套 / 下装 / 鞋子 / 包包；留空表示不限"
              },
              "limit": {
                "type": "number",
                "description": "最多返回几件，默认 12"
              }
            }
          },
          "visibility": "shared",
          "handler": "wardrobeQuery"
        },
        {
          "id": "wardrobe-outfit",
          "name": "我的穿搭",
          "description": "查看或更换你自己今天的穿搭。想知道今天穿什么、这一周怎么安排时调用（action 不填或 look）；聊到想换一身、或用户让你换装时用 action=change：items 填你自己衣橱里有的衣物名，可以再用 desc 描述这一身的样子。换完后当天给你生图都会按新的一身画。",
          "parameterSchema": {
            "type": "object",
            "properties": {
              "action": {
                "type": "string",
                "enum": [
                  "look",
                  "change"
                ],
                "description": "look（或不填）= 查看今天和这一周的穿搭；change = 换一身"
              },
              "items": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "action=change 时：要穿的衣物名，必须是你自己衣橱里有的"
              },
              "name": {
                "type": "string",
                "description": "action=change 时：这身穿搭的名字，可空"
              },
              "desc": {
                "type": "string",
                "description": "action=change 时：这一身的外观描述（颜色、版型、搭配）；衣橱里没有想穿的衣服时就用它直接描述"
              },
              "reason": {
                "type": "string",
                "description": "action=change 时：用你的口吻说一句为什么这么穿，可空"
              }
            }
          },
          "visibility": "shared",
          "handler": "wardrobeOutfit"
        },
        {
          "id": "wardrobe-recommend",
          "name": "给用户搭一身",
          "description": "从用户的衣橱里挑几件衣服，给用户搭配一身并放进互动衣橱的「推荐」页，用户可以在那里接受或拒绝。调用前先用「查询衣橱」看用户有哪些可穿衣物；只能使用用户衣橱里真实存在的衣物名称。",
          "parameterSchema": {
            "type": "object",
            "properties": {
              "items": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "推荐给用户的衣物名称（必须是用户衣橱里有的，先用「查询衣橱」确认）"
              },
              "name": {
                "type": "string",
                "description": "这一身的名字，可空"
              },
              "reason": {
                "type": "string",
                "description": "用你自己的口吻说明为什么这么搭，可空"
              },
              "desc": {
                "type": "string",
                "description": "搭配说明或画面描述（颜色、版型、场合），可空"
              },
              "scene": {
                "type": "string",
                "description": "适合的场合，可空"
              }
            },
            "required": [
              "items"
            ]
          },
          "visibility": "shared",
          "handler": "wardrobeRecommend"
        },
        {
          "id": "wardrobe-style",
          "name": "穿搭偏好",
          "description": "查看或修改你自己的穿搭偏好（审美倾向文字、要避开的标签）。当你的审美想法变了、或用户给了你穿搭上的建议时调用；会影响之后为你自动安排的一周穿搭与为你推荐衣服时的判断。",
          "parameterSchema": {
            "type": "object",
            "properties": {
              "prefs": {
                "type": "string",
                "description": "你的审美倾向/穿搭偏好文字（会覆盖原有内容，最多 300 字）；不传则不改"
              },
              "avoid": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "要避开的标签（如 运动鞋、荧光色；整体替换原有避雷标签）；不传则不改"
              }
            }
          },
          "visibility": "shared",
          "handler": "wardrobeStyle"
        }
      ]
    },
    "tools": [
      {
        "id": "wardrobe-query",
        "name": "查询衣橱",
        "description": "查询用户互动衣橱里的衣物。当角色需要知道用户有哪些衣服、某类衣物、或想给用户搭配时调用。只读，不会修改衣橱。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "keyword": {
              "type": "string",
              "description": "关键词，匹配衣物名称、描述、标签；留空表示不限"
            },
            "category": {
              "type": "string",
              "description": "一级分类，例如 上装 / 外套 / 下装 / 鞋子 / 包包；留空表示不限"
            },
            "limit": {
              "type": "number",
              "description": "最多返回几件，默认 12"
            }
          }
        },
        "visibility": "shared",
        "handler": "wardrobeQuery"
      },
      {
        "id": "wardrobe-outfit",
        "name": "我的穿搭",
        "description": "查看或更换你自己今天的穿搭。想知道今天穿什么、这一周怎么安排时调用（action 不填或 look）；聊到想换一身、或用户让你换装时用 action=change：items 填你自己衣橱里有的衣物名，可以再用 desc 描述这一身的样子。换完后当天给你生图都会按新的一身画。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "action": {
              "type": "string",
              "enum": [
                "look",
                "change"
              ],
              "description": "look（或不填）= 查看今天和这一周的穿搭；change = 换一身"
            },
            "items": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "description": "action=change 时：要穿的衣物名，必须是你自己衣橱里有的"
            },
            "name": {
              "type": "string",
              "description": "action=change 时：这身穿搭的名字，可空"
            },
            "desc": {
              "type": "string",
              "description": "action=change 时：这一身的外观描述（颜色、版型、搭配）；衣橱里没有想穿的衣服时就用它直接描述"
            },
            "reason": {
              "type": "string",
              "description": "action=change 时：用你的口吻说一句为什么这么穿，可空"
            }
          }
        },
        "visibility": "shared",
        "handler": "wardrobeOutfit"
      },
      {
        "id": "wardrobe-recommend",
        "name": "给用户搭一身",
        "description": "从用户的衣橱里挑几件衣服，给用户搭配一身并放进互动衣橱的「推荐」页，用户可以在那里接受或拒绝。调用前先用「查询衣橱」看用户有哪些可穿衣物；只能使用用户衣橱里真实存在的衣物名称。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "items": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "description": "推荐给用户的衣物名称（必须是用户衣橱里有的，先用「查询衣橱」确认）"
            },
            "name": {
              "type": "string",
              "description": "这一身的名字，可空"
            },
            "reason": {
              "type": "string",
              "description": "用你自己的口吻说明为什么这么搭，可空"
            },
            "desc": {
              "type": "string",
              "description": "搭配说明或画面描述（颜色、版型、场合），可空"
            },
            "scene": {
              "type": "string",
              "description": "适合的场合，可空"
            }
          },
          "required": [
            "items"
          ]
        },
        "visibility": "shared",
        "handler": "wardrobeRecommend"
      },
      {
        "id": "wardrobe-style",
        "name": "穿搭偏好",
        "description": "查看或修改你自己的穿搭偏好（审美倾向文字、要避开的标签）。当你的审美想法变了、或用户给了你穿搭上的建议时调用；会影响之后为你自动安排的一周穿搭与为你推荐衣服时的判断。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "prefs": {
              "type": "string",
              "description": "你的审美倾向/穿搭偏好文字（会覆盖原有内容，最多 300 字）；不传则不改"
            },
            "avoid": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "description": "要避开的标签（如 运动鞋、荧光色；整体替换原有避雷标签）；不传则不改"
            }
          }
        },
        "visibility": "shared",
        "handler": "wardrobeStyle"
      }
    ],
    "events": [
      {
        "event": "chat.message.created",
        "entry": "wardrobe-chat-watch",
        "background": true,
        "description": "监听聊天新消息，把角色发出的「衣橱穿搭」分享记录进衣橱数据库。"
      }
    ]
  },
  "events": [
    {
      "event": "chat.message.created",
      "entry": "wardrobe-chat-watch",
      "background": true,
      "description": "监听聊天新消息，把角色发出的「衣橱穿搭」分享记录进衣橱数据库。"
    }
  ],
  "chatDirectives": [
    {
      "id": "wardrobe-share",
      "label": "分享今日穿搭",
      "syntax": "[衣橱穿搭:穿搭名称:搭配单品:描述]",
      "description": "当角色想把自己今天穿的一身、或给用户搭好的一身分享到聊天里时使用；会渲染成一张互动衣橱的穿搭卡片。",
      "card": {
        "appLabel": "互动衣橱",
        "title": "{{穿搭名称}}",
        "subtitle": "今日穿搭",
        "body": "{{搭配单品}}",
        "status": "已上身",
        "accentColor": "#e0708f",
        "sections": [
          {
            "title": "搭配说明",
            "rows": [
              {
                "label": "单品",
                "value": "{{搭配单品}}"
              },
              {
                "label": "描述",
                "value": "{{描述}}"
              }
            ]
          }
        ],
        "actions": [
          {
            "label": "打开互动衣橱"
          }
        ]
      },
      "tags": []
    }
  ],
  "chatPlusActions": [
    {
      "id": "wardrobe-dress-me",
      "label": "让TA帮我搭今天",
      "description": "打开互动衣橱的角色挑选穿搭页面，让当前聊天对象从衣橱里为你挑一身。",
      "entry": "pick",
      "presentation": "app",
      "tags": []
    },
    {
      "id": "wardrobe-open",
      "label": "打开衣橱",
      "description": "直接打开互动衣橱的衣物列表。",
      "entry": "closet",
      "presentation": "app",
      "tags": []
    }
  ],
  "chatExtensions": {
    "directives": [
      {
        "id": "wardrobe-share",
        "label": "分享今日穿搭",
        "syntax": "[衣橱穿搭:穿搭名称:搭配单品:描述]",
        "description": "当角色想把自己今天穿的一身、或给用户搭好的一身分享到聊天里时使用；会渲染成一张互动衣橱的穿搭卡片。",
        "card": {
          "appLabel": "互动衣橱",
          "title": "{{穿搭名称}}",
          "subtitle": "今日穿搭",
          "body": "{{搭配单品}}",
          "status": "已上身",
          "accentColor": "#e0708f",
          "sections": [
            {
              "title": "搭配说明",
              "rows": [
                {
                  "label": "单品",
                  "value": "{{搭配单品}}"
                },
                {
                  "label": "描述",
                  "value": "{{描述}}"
                }
              ]
            }
          ],
          "actions": [
            {
              "label": "打开互动衣橱"
            }
          ]
        },
        "tags": []
      }
    ],
    "plusActions": [
      {
        "id": "wardrobe-dress-me",
        "label": "让TA帮我搭今天",
        "description": "打开互动衣橱的角色挑选穿搭页面，让当前聊天对象从衣橱里为你挑一身。",
        "entry": "pick",
        "presentation": "app",
        "tags": []
      },
      {
        "id": "wardrobe-open",
        "label": "打开衣橱",
        "description": "直接打开互动衣橱的衣物列表。",
        "entry": "closet",
        "presentation": "app",
        "tags": []
      }
    ],
    "tools": [
      {
        "id": "wardrobe-query",
        "name": "查询衣橱",
        "description": "查询用户互动衣橱里的衣物。当角色需要知道用户有哪些衣服、某类衣物、或想给用户搭配时调用。只读，不会修改衣橱。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "keyword": {
              "type": "string",
              "description": "关键词，匹配衣物名称、描述、标签；留空表示不限"
            },
            "category": {
              "type": "string",
              "description": "一级分类，例如 上装 / 外套 / 下装 / 鞋子 / 包包；留空表示不限"
            },
            "limit": {
              "type": "number",
              "description": "最多返回几件，默认 12"
            }
          }
        },
        "visibility": "shared",
        "handler": "wardrobeQuery"
      },
      {
        "id": "wardrobe-outfit",
        "name": "我的穿搭",
        "description": "查看或更换你自己今天的穿搭。想知道今天穿什么、这一周怎么安排时调用（action 不填或 look）；聊到想换一身、或用户让你换装时用 action=change：items 填你自己衣橱里有的衣物名，可以再用 desc 描述这一身的样子。换完后当天给你生图都会按新的一身画。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "action": {
              "type": "string",
              "enum": [
                "look",
                "change"
              ],
              "description": "look（或不填）= 查看今天和这一周的穿搭；change = 换一身"
            },
            "items": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "description": "action=change 时：要穿的衣物名，必须是你自己衣橱里有的"
            },
            "name": {
              "type": "string",
              "description": "action=change 时：这身穿搭的名字，可空"
            },
            "desc": {
              "type": "string",
              "description": "action=change 时：这一身的外观描述（颜色、版型、搭配）；衣橱里没有想穿的衣服时就用它直接描述"
            },
            "reason": {
              "type": "string",
              "description": "action=change 时：用你的口吻说一句为什么这么穿，可空"
            }
          }
        },
        "visibility": "shared",
        "handler": "wardrobeOutfit"
      },
      {
        "id": "wardrobe-recommend",
        "name": "给用户搭一身",
        "description": "从用户的衣橱里挑几件衣服，给用户搭配一身并放进互动衣橱的「推荐」页，用户可以在那里接受或拒绝。调用前先用「查询衣橱」看用户有哪些可穿衣物；只能使用用户衣橱里真实存在的衣物名称。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "items": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "description": "推荐给用户的衣物名称（必须是用户衣橱里有的，先用「查询衣橱」确认）"
            },
            "name": {
              "type": "string",
              "description": "这一身的名字，可空"
            },
            "reason": {
              "type": "string",
              "description": "用你自己的口吻说明为什么这么搭，可空"
            },
            "desc": {
              "type": "string",
              "description": "搭配说明或画面描述（颜色、版型、场合），可空"
            },
            "scene": {
              "type": "string",
              "description": "适合的场合，可空"
            }
          },
          "required": [
            "items"
          ]
        },
        "visibility": "shared",
        "handler": "wardrobeRecommend"
      },
      {
        "id": "wardrobe-style",
        "name": "穿搭偏好",
        "description": "查看或修改你自己的穿搭偏好（审美倾向文字、要避开的标签）。当你的审美想法变了、或用户给了你穿搭上的建议时调用；会影响之后为你自动安排的一周穿搭与为你推荐衣服时的判断。",
        "parameterSchema": {
          "type": "object",
          "properties": {
            "prefs": {
              "type": "string",
              "description": "你的审美倾向/穿搭偏好文字（会覆盖原有内容，最多 300 字）；不传则不改"
            },
            "avoid": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "description": "要避开的标签（如 运动鞋、荧光色；整体替换原有避雷标签）；不传则不改"
            }
          }
        },
        "visibility": "shared",
        "handler": "wardrobeStyle"
      }
    ]
  }
} as InstalledCustomApp["manifest"];

/** 市场版 / zip 导入版的运行时 id 形如 app_<manifestId>_<随机后缀>。 */
const LEGACY_RUNTIME_ID_PREFIX = "app_" + INTERACTIVE_WARDROBE_APP_ID;

/**
 * 判断一条已安装记录是不是互动衣橱。
 * 按运行时 id、manifest.id、显示名三路匹配：zip 导入会生成随机后缀的运行时 id，
 * 只认其中一个会认不出老用户已经装好的那一版。
 */
export function isInteractiveWardrobeAppRecord(app: Pick<InstalledCustomApp, "id" | "manifest">): boolean {
  const manifestId = String(app.manifest?.id ?? "").trim();
  return app.id === INTERACTIVE_WARDROBE_APP_ID
    || manifestId === INTERACTIVE_WARDROBE_APP_ID
    || app.id.startsWith(LEGACY_RUNTIME_ID_PREFIX)
    || String(app.manifest?.name ?? "").trim() === INTERACTIVE_WARDROBE_APP_NAME;
}

/** zip 包里声明了 icon.png 但没随包提供，桌面图标走普通自定义应用的默认样式。 */
export function buildInteractiveWardrobeApp(
  entryHtml: string,
  presetsAsset?: Pick<CustomAppAsset, "path" | "mime" | "dataUrl">,
): InstalledCustomApp {
  return {
    id: INTERACTIVE_WARDROBE_APP_ID,
    name: INTERACTIVE_WARDROBE_APP_NAME,
    version: INTERACTIVE_WARDROBE_APP_VERSION,
    author: "doris",
    description: INTERACTIVE_WARDROBE_APP_DESCRIPTION,
    entryHtml,
    permissions: (INTERACTIVE_WARDROBE_MANIFEST.permissions ?? []) as InstalledCustomApp["permissions"],
    manifest: INTERACTIVE_WARDROBE_MANIFEST,
    assets: presetsAsset
      ? { [presetsAsset.path]: { path: presetsAsset.path, mime: presetsAsset.mime, dataUrl: presetsAsset.dataUrl } }
      : {},
    installedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
