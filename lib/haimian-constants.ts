// lib/haimian-constants.ts
// 海绵音乐非官方接口的公共常量。服务端代理与网页共用，所以这里不能引入任何平台相关模块。

/** 海绵网页每个接口都带的一串公共 query。照抄自教程实测值，不要自行修改。 */
export const HAIMIAN_COMMON_QUERY =
    "app_name=goat&aid=588628&app_id=588628&app_version=1.0.0.1685&channel=online&device_platform=web&region=CN&language=zh";

/** 平台校验克隆音色用的固定朗读台词。汉字必须一字不差；标点不参与校验。 */
export const HAIMIAN_CLONE_SCRIPT =
    "今天天气很好，阳光从窗帘的缝隙里照进来，让整个房间都变得明亮。我准备收拾一下出门，沿着街边慢慢走到附近的咖啡馆，找一个靠窗的位置坐坐。想点一杯热拿铁，再选一块小蛋糕，一边看看路上的行人，一边整理最近的想法。";
