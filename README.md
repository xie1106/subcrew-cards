# 加工设计制单

在线访问：<https://xie1106.github.io/subcrew-cards/>

GitHub Pages 从 `main` 分支的 `/docs` 发布网页。共享接口优先使用 <https://xie1106-subcrew-api.pages.dev>，备用地址为 <https://subcrew-cards.458914253.workers.dev>。两者通过 Cloudflare 服务绑定访问同一个数据库，不复制卡片或图片。网页会选择可连接的地址，并在连接失败时显示重试提示。`docs/index.html` 中的 `archive-api` 配置逗号分隔的接口地址，后台仅允许本站和 `https://xie1106.github.io` 访问。

`gateway/` 是备用共享连接的 Pages 项目，在该目录运行 `npx wrangler pages deploy public --project-name xie1106-subcrew-api --branch main --no-bundle` 即可更新。服务绑定 `BACKEND` 指向 `subcrew-cards` Worker；不会新建共享数据库。

公开访问的手机和电脑网页。所有访问者共用一套卡片、原图和资料，上传、编辑和删除通过 WebSocket 同步。

支持款号和版单号搜索、图片放大、新增卡片、批量上传、本机 OCR 识别款号与版单号、可修改识别结果，以及红色加粗的多选标签。新增卡片和批量上传入口位于搜索区，手机上显示完整按钮文字。

批量导入遇到已有款号时，会列出重复款号并要求确认。确认后以本批图片、版单号、分类和标签完整覆盖该卡片，未填信息也会清空；取消后保留原资料。一次导入中同款号的多张图片仍会合并。覆盖后不再被其他卡片引用的旧图片会同时删除。

图片查看支持旋转 90°、缩放、全屏和横屏布局。“横屏查看”会在支持的手机浏览器中请求全屏并锁定横屏；浏览器不支持方向锁定时，可手动横放手机或用旋转按钮调整图片。

## 运行与发布

需要 Node.js 22.12 或更新版本。安装依赖后运行：

```sh
npm install
npm run dev
```

登录 Cloudflare 后发布：

```sh
npx wrangler login
npm run deploy
```

也可以在 Cloudflare Workers 中连接此 GitHub 仓库，使用构建命令 `npm install` 和部署命令 `npx wrangler deploy`。后续推送会由 Cloudflare 重新部署。

`wrangler.jsonc` 创建 SQLite Durable Object 数据库，用于资料、图片分块与同步连接。原图保留原始字节，单张最多 40MB；共享数据库与代码发布相互独立，重新部署不会重置资料。

## 首次导入

新部署默认空库。可以在网页批量上传，也可以从本地导入已提取的资料：

```sh
node scripts/import-catalog.mjs https://你的网址 catalog.json 原图片根目录
```

导入程序只接受空库。原表和图片不写入 Git 仓库，也不作为不可删除的静态资源发布。

## 保存与删除

网站按卡片版本检查冲突。两人同时修改同一卡片时，后保存的一方需刷新资料后重新编辑，避免覆盖。不同卡片可以分别保存，批量保存使用一个数据库事务。

卡片删除后，数据库中的卡片、图片关联和无其他引用的图片分块会删除，没有回收站和应用级删除档案。取消上传后留下的未引用图片在后台定时清理。图片接口不设置持久缓存，已删除的图片不再返回。浏览器中已下载的离线副本与托管平台自身的恢复机制独立于本应用。

`POST /api/cleanup-images` 可立即检查并清理过期的无引用图片，同时返回卡片、被引用图片和等待保存的上传数量。卡片内所有图片都会保留，不只保留封面；一小时内的新上传暂时保留，防止清理期间影响其他人正在保存的卡片。

按照当前使用方式，任何能打开网址的人均可上传、修改、删除共享资料。收藏只保存在各自浏览器。

引擎和语言模型随站点发布，OCR 在访问者设备执行。单次识别可能有误，保存前可核对修改。

## 技术

- `docs/`：GitHub Pages 前端与 OCR 资源，同时作为 Worker 静态网页目录。
- `src/worker.js`：Cloudflare Worker、SQLite Durable Object、图片存储及 WebSocket。
- `scripts/import-catalog.mjs`：首次导入工具。
- `wrangler.jsonc`：部署配置和数据库迁移。

第三方 OCR 组件许可证保留在 `docs/vendor/`。

