# 会话小票 · dsh-receipt

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）加一张「会话小票」：追踪当前会话里主代理、子代理和模型调用的 Token 用量，并按本机单价估算费用。

> 社区插件，不是 DeepSeek 官方产品。顶部金额是**按本机单价估算**，不是官方账单或扣款凭证。
>
> 名称说明：本项目作者为 [camik86](https://github.com/camik86)，与同名项目`Sevyn-Star/dsh-receipt`（重复请求/重试浪费检测）不是同一个项目。

## 功能

- 从会话顶部或回复末尾打开小票，查看本会话或同目录相关会话的用量与估算费用。
- 汇总主代理、子代理及各模型的 Token、调用次数和费用明细。
- 在「单价」里维护本机价目；按当前价格重算历史记录，不修改原始会话。
- 默认只读本地会话用量与公开价目快照，不上传会话内容，也不会中断任务。
- 对缺失、零值、剩余额度不完整或互相矛盾的用量分别处理，避免把估算差额显示成精确账单。

## 安装

```text
plugin_manager install_bundle github:camik86/dsh-receipt
```

或：

```bash
dsh plugin --profile desktop add github:camik86/dsh-receipt
```

安装后，在会话界面从顶部或回复末尾打开小票即可查看。实际可估算的模型取决于本机价目表；未定价模型会单独提示。

## 开发

`client.js` 由 `view.js`、`pricing.mjs`、`feed-cache.mjs` 生成：

```bash
node build.mjs
node --test account.test.mjs feed-cache.test.mjs fold.test.mjs
```

`integration.mjs` 是面向 DSH 本机环境的集成检查，不是纯单元测试。

## 许可

[MIT](LICENSE)
