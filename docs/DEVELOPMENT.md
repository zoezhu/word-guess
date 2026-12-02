# 开发与题库维护

[返回使用说明](../README.md)

## 本地运行

需要 Node.js **22.12+**，推荐 Node.js 24。项目包含 `.nvmrc`。

```sh
nvm use
npm ci
npm start
```

首次安装 / 启动会下载 Electron 运行时。安装完成后的游戏完全离线运行。

仅查看浏览器界面：

```sh
npm run preview
# 默认 http://127.0.0.1:5173；端口占用时：PORT=5187 npm run preview
```

浏览器预览用 localStorage 保存进度，仅用于检查游戏界面；顶部菜单栏设置、原生窗口行为、拖动和托盘功能在 Electron 中生效。

## 检查与打包

项目使用固定版本的 [Prettier](https://prettier.io/docs/install) 统一 JavaScript、CSS、HTML 和题库文件格式；编辑器缩进、换行与编码由 `.editorconfig` 约定。修改后运行 `npm run format`，`npm run check` 会同时检查格式和 JavaScript 语法。

```sh
npm run format
npm test
npm run check
npm run test:desktop
npm run test:library
npm run test:explanations
npm run bank:build
npm run pack
npm run dist:mac
```

`dist:mac` 为当前 Apple Silicon 版本生成 `.app` 和 ZIP，输出到 `release/`。这是本地未公证的开发构建；正式对外分发需要开发者签名与公证。Windows / Linux 的打包命令已预留，应在对应系统验证后使用。

## 发布应用

更新 `package.json` 与 `package-lock.json` 中的版本号并提交后，推送同版本的标签（例如 `v0.2.2`）。GitHub Actions 会检查版本、运行测试、构建 Apple 芯片 Mac 安装包并发布到 Releases。发布成功后，将 README 的安装包直链更新为新版本。发布说明在 `.github/workflows/release.yml` 中维护。

## 题库与存档

内置 **1,200 题 / 9 类**：成语 **400 题**；歌曲名、城市 / 地名、人物名、影视剧名、食物 / 饮品、动物 / 植物、品牌名、日常词语 / 热梗各 **100 题**。每题标注 `easy`（简单）、`normal`（一般）或 `hard`（难），每个分类都覆盖三档。难度按直观识别、关系发现、典故或多条线索交叉推理进行编辑分级，不按困难题配额凑数。

先按所选类型和难度筛选，在所有符合条件的题中优先出从未见过的题，再均匀选择仍有候选题的分类。全部见过后，按轮次抽取：当前范围内的一轮没有玩完时不重复，存在替代题时也不会连续出现同一道题。导入的新题自动进入未见题池；切换筛选不会清空其他分类的已玩记录。

改写同一答案的线索时保留原 ID；换成不同答案或分类时必须使用新 ID。导入会检查历史 ID，防止把原题进度套到另一道题上。已移出题库的 ID 仍保留在历史中，恢复旧题库后可以继续使用记录。存档始终保留一份经过校验的当前题快照，更新或重启不会丢掉正在猜的题；换题时替换为新题快照。已经导入的题库会保持选中，不因升级应用而被内置版本悄悄替换。

在 `src/data/banks/` 下对应分类模块中维护题目，由 `src/data/questions.js` 汇总：

```js
{
  id: 'unique-id',
  categoryId: 'idioms',
  categoryLabel: '成语',
  difficulty: 'normal',
  emoji: ['😱', '👹'],
  arrangement: [{ x: 35, y: 13, size: 26 }, { x: 76, y: 13, size: 11 }],
  clueText: '一个很大的惊恐表情，旁边是一个很小的怪物',
  answer: '大惊小怪',
  mechanism: 'spatial',
  explanation: '惊恐表情大、怪物小，大小关系组成大惊小怪。',
  aliases: []
}
```

普通排列最多 4 个 Emoji；有 `arrangement` 的空间题最多 8 个。排布坐标使用 **108 × 26** 的画布，`x` / `y` 为中心位置，`size` 为 10–26px；还支持 `rotate`（角度）、`flipX`（镜像）和 `layer`（叠放次序）。旋转后仍须完全落在画布内，适配一行、两行和揭晓状态。`categoryLabel` 使用短标签。答案支持全半角、英文大小写、空白与标点归一化，以及显式定义的真别名。

每题维护 `mechanism` 和 `explanation` 供审校及答案揭晓使用，`clueText` 仅作读屏描述。机制可选直接组合 `literal`、场景 `scene`、空间 `spatial`、数量 `count`、谐音 `homophone`、特征交叉联想 `association`。题面禁止数字键帽和带字母／文字的符号；优先用重复和排布表达数量或关系。能有多个同样合理答案、靠无根据音变或额外解释才能成立的题应改写或替换。

macOS 数据默认在 `~/Library/Application Support/word-guess/`：`state.json` 保存窗口位置、设置、当前题目、草稿和提示状态；`history.json` 保存已玩记录及当前轮次；`question-library.json` 保存导入题库和已使用的题目 ID。旧版内嵌历史会自动迁移。测试时可通过 `WORD_GUESS_USER_DATA=/绝对路径` 使用独立目录。

桌面存档会合并短时间内的修改，停止输入 180ms 后写入；持续输入时，最长等待 1 秒便会写入一次。正常退出前会立即保存尚未写入的修改，写入采用临时文件和原子替换。

## 独立发布题库

题库包是完整 JSON 快照，不执行代码。包中包含 `format: "word-guess-bank"`、`schemaVersion: 1`、题库 `id`、`title`、三段数字 `version` 和 `questions` 数组；每道题的格式见上方示例。每个分类和难度组合至少保留一道题。文件最多 16 MiB、题量最多 10,000 道。

1. 在 `src/data/banks/` 中按分类维护题目；新增题使用永久 ID，不复用删除题的 ID。
2. 每批新增约 50–100 道候选，先检查纯 Emoji 可猜性、答案歧义和出题机制，再检查两种布局；同答案换排布按修改原题处理。
3. 提升 `src/data/questions.js` 中 `BUILTIN_BANK.version`，例如从 `2026.12.2` 到 `2026.12.3`，无需修改应用版本。
4. 运行 `npm test`、`npm run test:desktop` 和 `npm run bank:build`。完整题库包输出到 `release/question-banks/`，可以单独分发。
5. 接收者在菜单中选择“导入题库包…”，查看版本、各类题量并确认后启用。相同题库 ID 只接受更高版本；需要回到应用自带版本时用“恢复内置题库…”。

外部编辑的包可用 `npm run bank:check -- /路径/题库.json` 校验。导入失败会保留旧题库；启动时本地题库损坏则使用内置题库，可在“题库信息”查看提示。当前支持本地导入，不需要服务器或网络；远程“检查更新”可在确定发布地址后再接入。

## 代码结构

- `electron/`：窗口、托盘、磁盘存档和受限 IPC 桥接。
- `src/app.js`、`src/styles.css`：交互与已确认的紧凑界面。
- `src/game.js`：题库索引、未见题与轮次抽取、答案和存档校验。
- `src/question-bank.js`：题库包结构、纯 Emoji、去重和排布校验。
- `src/clue.js`：Emoji 排布与纯图形题面渲染。
- `src/data/banks/`、`src/data/questions.js`：分类题库及统一入口。
- `test/`：游戏逻辑、题库、原生设置、存档调度、窗口几何与预览路径测试。

桌面壳遵循 Electron 的 [进程隔离与安全建议](https://www.electronjs.org/docs/latest/tutorial/security)；拖动区域使用其 [原生窗口交互机制](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions)。运行时不访问网络、不加载远程页面。
