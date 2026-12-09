# Windows 本地测试与发布

1. 在 Windows 上运行 `npm test`，并针对本次修改运行必要的类型检查与构建；不得把已有失败写成通过。
2. 使用 `npm run package:win` 构建安装包。该命令配置为 `--publish never`，不会自动上传。
3. 运行 `Get-FileHash -Algorithm SHA256 -LiteralPath <安装包路径>`，记录安装包的 SHA-256 供接收者核对。
4. 对外发布前应使用有效的 Windows 代码签名证书和私钥签名，随后使用 `Get-AuthenticodeSignature -LiteralPath <安装包路径>` 验证签名状态。证书、私钥和密码不得放进仓库或安装包。
5. 没有证书时仅能交付明确标注的未签名测试版；不要声称已签名，也不要宣称签名能保证消除所有系统警告。
6. 先在可控测试电脑上验证安装、启动、扫描、回收站、恢复和卸载，测试仅使用可丢弃的副本；有重要数据的功能先验证备份及恢复流程。
