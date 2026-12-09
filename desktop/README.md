# 孵化基地 桌面客户端

把 [PoseWear](https://github.com/atuizz/posewear) 仓库源码打成独立 Windows 桌面应用（客户端名：孵化基地），带窗口状态记忆、下载另存、外链拦截和**官方源码更新**。

客户端不是套官网 iframe：`npm run prepare:site` 会把仓库 `src/` 全部复制进安装包，启动时在 `127.0.0.1` 随机端口跑仓库自带的预览服务器，窗口加载本地页面。12 个目录 JSON 在构建时打进安装包（约 3MB），断网也能进库；图片仍按仓库原架构走 `https://pwimg.0vo.pro/` CDN。

构建和源码更新都会调用 `src/customize-site.js` 做界面定制：去掉底部版权/隐私/GitHub 页脚，把品牌换成“孵化基地”。上游改版导致某段匹配不到时会跳过，不中断构建。

## 30 秒上手

```powershell
cd desktop
npm install
npm start
```

首次启动会打开独立窗口；`npm install` 只需执行一次。

## 构建安装包

```powershell
cd desktop
npm install
npm run dist
```

构建前会自动执行 `prepare-site`：复制 `../src`、拉取 12 个目录 JSON 到 `.cache/catalog` 并打进 `vendor/catalog`。目录拉取失败时沿用构建机缓存，不会中断打包。

产物在 `desktop/release/`：

| 文件 | 用途 |
|---|---|
| `孵化基地-Setup-1.1.17.exe` | Windows 安装包（NSIS，当前用户安装，可选目录） |

双击安装包即可安装；未签名程序首次运行可能被 SmartScreen 提示“更多信息 → 仍要运行”。

## 官方源码更新（不换安装包）

启动 8 秒后自动检查 [GitHub 最新 Release](https://github.com/jiuyou-7411/fuhua-jidi/releases)，也可以在设置窗口点「检查源码更新」：

1. 发现比当前更新的 tag → 下载该 Release 的源码 zip。
2. 解压其中的 `src/` 到 `%APPDATA%\孵化基地\sites\<tag>\`，套用界面定制后切换过去。
3. 提示重启，重启后直接跑新源码。旧目录自动清理，只保留当前版本。
4. 设置窗口里的「恢复内置版本」会删掉下载的源码并重启，回到安装包自带版本。

这条通道只更新界面源码，不需要重新打包或安装。若新 Release 改动了构建期资源（例如新增非 `src/` 的静态文件），才需要重新打包。

## 目录

| 路径 | 职责 |
|---|---|
| `src/main.js` | 主进程：窗口、权限、下载、外链、IPC（菜单已隐藏，`Ctrl + ,` 打开设置） |
| `src/customize-site.js` | 界面定制：去页脚、换品牌，构建与源码更新共用 |
| `src/site-update.js` | GitHub Release 源码下载、解压、切换、回滚 |
| `src/window-state.js` | 窗口位置大小记忆与多屏校正 |
| `src/settings.html` / `.js` | 源码更新设置窗口 |
| `src/offline.html` | 断网兜底页 |

## 测试

```powershell
npm test
npm run smoke
```

- `npm test` 跑离线目录回退、本地 404 兜底、源码更新和界面定制测试。
- `npm run smoke` 启动应用、等待本地首页加载完成并打印 `SMOKE_OK` 后退出。
- 打包版可执行 `孵化基地.exe --check-source`，检查 GitHub 最新源码版本并输出一行 JSON 后退出。

## 说明

- 界面代码来自本仓库 `src/`，随安装包分发；改界面后需要重新构建客户端。
- 目录 JSON 首次在线启动会刷新并缓存到 `%APPDATA%\PoseWear\catalog-cache`，之后离线优先用缓存。
- 图片是仓库原本的 CDN 架构（`pwimg.0vo.pro`），客户端不做二次分发。
- 用户 API Key、收藏、画布方案仍保存在站点 localStorage / IndexedDB 中，随 Electron 用户数据目录持久化，卸载默认不删除（`deleteAppDataOnUninstall: false`）。
- 目录数据随在线刷新完成，界面更新走 GitHub Release 源码通道。

