# NFC作业交收系统

面向 iPhone 的 NFC 作业交收与统计 PWA。项目是 Vite + React 静态前端，数据保存在浏览器本地 IndexedDB/localStorage，不需要后端服务器或数据库。

## 项目结构

```text
src/                  源码
public/               静态资源和模板文件
index.html            Vite 入口
package.json          依赖和脚本
vite.config.ts        Vite/PWA 配置
```

不要上传或提交：

```text
node_modules/
dist/
*.tsbuildinfo
.DS_Store
.claude/
```

## 本地运行

```bash
npm install
npm run dev
```

## 测试构建

```bash
npm run build
```

## Cloudflare Pages 部署

把本项目上传到 GitHub 后，在 Cloudflare Pages 中选择该仓库。

构建配置填写：

```text
Framework preset: React (Vite)
Build command: npm run build
Build output directory: dist
Root directory: 留空
```

如果界面里没有 `React (Vite)`，选择 `None` 也可以，只要 `Build command` 和 `Build output directory` 填对。

Cloudflare Pages 对没有顶层 `404.html` 的 React SPA 会默认回退到 `/`，本项目不需要 Netlify 风格的 `_redirects`。

本项目没有后端环境变量。不要配置数据库连接串、API Key 或任何密钥。

## 上传 GitHub 时应包含

```text
.gitignore
.nvmrc
README.md
index.html
package.json
package-lock.json
public/
src/
tsconfig.json
tsconfig.node.json
vite.config.ts
需求.md
```

不要拖入：

```text
node_modules/
dist/
*.tsbuildinfo
.DS_Store
.claude/
```
