const FALSE_VALUES = new Set(["0", "false", "no", "off"]);

/**
 * 单机（自部署）模式默认开启：不配置 NEXT_PUBLIC_SELF_HOSTED_MODE 也按 true 算，
 * 自己构建时不必再手动设这个环境变量。
 * 只有显式写成 false / 0 / no / off 才关闭，回到需要登录与激活码的账号门禁。
 */
export function isSelfHostedModeEnabled(): boolean {
  const raw = (process.env.NEXT_PUBLIC_SELF_HOSTED_MODE || "").trim().toLowerCase();
  return !FALSE_VALUES.has(raw);
}
